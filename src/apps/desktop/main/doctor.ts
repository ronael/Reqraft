import process from "node:process";
import { loadConfig, configPath as defaultConfigPath } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import type { ProviderAdapter, ProviderHealth } from "@/core/types.js";
import { hydrateCredentials, isCredentialStored, type StoredKeyCheck } from "@/auth/credentials.js";
import { trackLaunchKeys, type LaunchKeys } from "@/auth/launch-keys.js";
import { createProvider } from "@/providers/registry.js";
import { isCredentialProvider, type BuiltinProvider } from "@/providers/catalog.js";
import type {
  DoctorCheck,
  DoctorReport,
  DoctorRemedy,
  ProviderCredentialSource,
  ShortcutIntent,
  ShortcutStateInfo,
} from "@/apps/desktop/shared/ipc-contract.js";
import { readKeySource } from "./credential-environment.js";
import type { PermissionsReport } from "./permissions.js";
import { platformWords, t } from "./i18n.js";

/**
 * Structured doctor report for the settings Diagnostic tab (DESKTOP.md
 * lot 5). Same primitives as `commands/doctor.ts`, but the desktop contract
 * needs data, not printed lines — so the report is built here, not parsed.
 *
 * Every dependency is injectable: the report is testable without touching
 * providers, the keychain or the filesystem.
 */
export interface DoctorDependencies {
  loadConfig?: () => Promise<Config>;
  configPath?: () => string;
  hydrateCredentials?: (env: NodeJS.ProcessEnv) => Promise<void>;
  isCredentialStored?: StoredKeyCheck;
  createProvider?: (
    id: BuiltinProvider,
    env: NodeJS.ProcessEnv,
    config?: Config,
  ) => ProviderAdapter;
  env?: NodeJS.ProcessEnv;
  /** In place of `env` in the app, where secure storage has already filled it. */
  launchKeys?: LaunchKeys;
  providerIds?: readonly BuiltinProvider[];
  permissions?: PermissionsReport;
  shortcuts?: ShortcutStateInfo;
  /** Injecté pour les tests ; `process.platform` sinon. */
  platform?: NodeJS.Platform;
}

export async function buildDoctorReport(
  dependencies: DoctorDependencies = {},
): Promise<DoctorReport> {
  const launchKeys = dependencies.launchKeys ?? trackLaunchKeys(dependencies.env ?? process.env);
  const { env } = launchKeys;
  const load = dependencies.loadConfig ?? loadConfig;
  const hydrate = dependencies.hydrateCredentials ?? hydrateCredentials;
  const create = dependencies.createProvider ?? createProvider;

  const checks: DoctorCheck[] = [];

  const config = await load();
  checks.push({
    id: "config:file",
    ok: true,
    detail: (dependencies.configPath ?? defaultConfigPath)(),
  });
  checks.push({
    id: "config:defaults",
    ok: true,
    detail: `${config.defaultProvider} · ${config.defaultModel} · ${config.defaultProfile}`,
  });

  // Le Diagnostic desktop répond à une question opérationnelle : la
  // configuration utilisée maintenant peut-elle générer ? Les fournisseurs
  // optionnels ont leur état dans l'onglet Providers ; les traiter comme des
  // pannes rendrait une installation saine impossible sans toutes les clés.
  const ids = dependencies.providerIds ?? [config.defaultProvider];
  const isStored = dependencies.isCredentialStored ?? isCredentialStored;
  const keySourceOf: KeySourceOf = async (id) =>
    isCredentialProvider(id) ? await readKeySource(launchKeys, id, isStored) : undefined;
  /**
   * Secure storage is only read for something that is missing. A locked keychain
   * answers with a question, and the diagnostic runs again at each return to its
   * window: it would ask for keys that this check does not need.
   */
  const healthOf: HealthOf = async (id) => {
    const health = await create(id, env, config).validateConfiguration();
    if (health.code !== "missing_configuration") return health;
    await hydrate(env);
    return await create(id, env, config).validateConfiguration();
  };
  for (const id of ids) {
    checks.push(await checkProvider(id, healthOf, keySourceOf));
  }

  const platform = dependencies.platform ?? process.platform;

  if (dependencies.permissions) {
    checks.push(...checkPermissions(dependencies.permissions, platform));
  }

  if (dependencies.shortcuts) {
    checks.push(...checkShortcuts(dependencies.shortcuts, platform));
  }

  return { checks };
}

/** What a provider says of its configuration, stored keys included. */
type HealthOf = (id: BuiltinProvider) => Promise<ProviderHealth>;

/** D'où vient la clé d'un fournisseur ; rien pour ceux qui n'en ont pas. */
type KeySourceOf = (id: BuiltinProvider) => Promise<ProviderCredentialSource | undefined>;

async function checkProvider(
  id: BuiltinProvider,
  healthOf: HealthOf,
  keySourceOf: KeySourceOf,
): Promise<DoctorCheck> {
  try {
    const health = await healthOf(id);
    if (health.ok) {
      // Il répond encore, mais plus après la prochaine fermeture.
      return (await keySourceOf(id)) === "memory"
        ? {
            id: `provider:${id}`,
            ok: false,
            detail: t("main.doctorKeyInMemory"),
            remedy: "save-key-again",
          }
        : { id: `provider:${id}`, ok: true };
    }
    // Elle manque alors qu'elle est enregistrée : le trousseau l'a gardée.
    if (health.code === "missing_configuration" && (await keySourceOf(id)) === "keychain") {
      return {
        id: `provider:${id}`,
        ok: false,
        detail: t("main.doctorKeyLocked"),
        remedy: "unlock-keychain",
      };
    }
    return {
      id: `provider:${id}`,
      ok: false,
      detail:
        health.code === "invalid_configuration"
          ? t("settings.baseUrlScheme")
          : (health.missingConfiguration?.join(", ") ?? t("main.doctorConfigIncomplete")),
      remedy: "configure-provider",
    };
  } catch {
    return {
      id: `provider:${id}`,
      ok: false,
      detail: t("main.doctorValidationError"),
      remedy: "configure-provider",
    };
  }
}

/**
 * Les trois lignes de permission, et ce qui les débloque.
 *
 * Le remède se décide ici parce que c'est ici qu'on sait sur quoi on tourne.
 * Sous Wayland l'injection est refusée par conception (§5.4) : proposer
 * d'ouvrir un volet de Réglages système y serait une fausse piste, et le mode
 * plancher est le comportement, pas une panne. Sur macOS, l'Accessibilité a
 * encore une invite, l'Automatisation n'en a aucune — d'où deux remèdes
 * distincts pour deux lignes qui se ressemblent.
 */
function checkPermissions(report: PermissionsReport, platform: NodeJS.Platform): DoctorCheck[] {
  const checks: DoctorCheck[] = [
    {
      id: "permissions:accessibility",
      ok: report.accessibility,
      detail: report.accessibility ? t("main.doctorPermissionGranted") : report.message,
      ...remedyWhenFailing(report.accessibility, "grant-accessibility"),
    },
    {
      id: "permissions:automation",
      ok: report.automation,
      detail: report.automation ? t("main.doctorPermissionGranted") : report.message,
      ...remedyWhenFailing(report.automation, "grant-automation"),
    },
    {
      id: "permissions:replace",
      ok: report.canReplace,
      detail: report.message,
      ...replaceRemedy(report),
    },
  ];
  // Accessibilité et Automatisation sont des autorisations de macOS. Ailleurs
  // elles n'existent pas, et deux lignes « accordées » laissaient croire
  // qu'on les avait demandées. Le remplacement, lui, vaut partout.
  return platform === "darwin"
    ? checks
    : checks.filter((check) => check.id === "permissions:replace");
}

/**
 * Ce qui débloque le remplacement, sans bouton : il est la conséquence des deux
 * lignes au-dessus. Quand la lecture échoue alors que tout est accordé, y
 * renvoyer enverrait chercher une case déjà cochée.
 */
function replaceRemedy(report: PermissionsReport): { remedy?: DoctorRemedy } {
  switch (report.gap) {
    case "none":
    case "linux":
      return {};
    case "wayland":
      return { remedy: "wayland-floor" };
    case "reading":
      return { remedy: "restart-or-report" };
    default:
      return { remedy: "grant-permissions" };
  }
}

/** Le remède, uniquement quand le contrôle échoue. */
function remedyWhenFailing(ok: boolean, remedy: DoctorRemedy): { remedy?: DoctorRemedy } {
  return ok ? {} : { remedy };
}

function checkShortcuts(state: ShortcutStateInfo, platform: NodeJS.Platform): DoctorCheck[] {
  const checks: DoctorCheck[] = [
    checkShortcutIntent(state, "capture"),
    checkShortcutIntent(state, "input"),
    checkShortcutIntent(state, "popover"),
    checkShortcutIntent(state, "replace"),
    checkShortcutIntent(state, "choose"),
  ];

  checks.push({
    id: "shortcuts:rejected",
    ok: state.rejected.length === 0,
    detail:
      state.rejected.length === 0
        ? t("main.doctorNoRejection")
        : t("main.doctorRejectedBySystem", { list: state.rejected.join(", ") }),
    ...remedyWhenFailing(state.rejected.length === 0, "free-shortcut"),
  });

  // Séparé du refus système : ici personne d'autre ne tient la combinaison,
  // c'est Requigami qui l'a demandée deux fois. Envoyer vers les Réglages système
  // pour la libérer ne mènerait nulle part.
  checks.push({
    id: "shortcuts:conflicts",
    ok: state.conflicts.length === 0,
    detail:
      state.conflicts.length === 0
        ? t("main.doctorNoConflict")
        : t("main.doctorConflictingShortcuts", { list: state.conflicts.join(", ") }),
    ...remedyWhenFailing(state.conflicts.length === 0, "resolve-shortcut-conflict"),
  });

  checks.push({
    id: "shortcuts:suspended",
    ok: !state.suspended,
    detail: state.suspended
      ? t("main.doctorShortcutsSuspended", platformWords(platform))
      : t("main.doctorShortcutsActive"),
    ...remedyWhenFailing(!state.suspended, "resume-shortcuts"),
  });

  return checks;
}

function checkShortcutIntent(state: ShortcutStateInfo, intent: ShortcutIntent): DoctorCheck {
  const active = state.registered.find((entry) => entry.intent === intent);
  return {
    id: `shortcuts:${intent}`,
    ok: active !== undefined,
    detail: active ? `${active.label} (${active.accelerator})` : t("main.doctorNoShortcut"),
    ...remedyWhenFailing(active !== undefined, "pick-shortcut"),
  };
}

/**
 * Ce que le rapport copié peut dire de la machine, en plus des vérifications.
 *
 * Tout est optionnel et fourni par l'appelant : la fonction de formatage reste
 * pure, donc testable sans `process`, sans `os` et sans Electron.
 */
export interface DoctorReportContext {
  /** Version applicative, déjà disponible dans le main (`@/version.js`). */
  version?: string;
  /** `process.platform`, jamais l'identité de la machine. */
  platform?: string;
  /**
   * Le dossier personnel, uniquement pour le retirer du texte.
   *
   * Un rapport part dans une issue GitHub : `/Users/prenom.nom/...` y publie
   * un nom d'utilisateur que personne n'a l'intention de partager. Il est
   * remplacé par `~`, comme un shell l'écrit.
   */
  homeDir?: string;
}

/**
 * Au-delà, un détail est tronqué : un rapport reste lisible dans une issue.
 * L'erreur de macOS tient en entier, son code est à la fin.
 */
const MAX_DETAIL_LENGTH = 300;

/**
 * Le rapport en texte brut, pour le presse-papiers (roadmap Diagnostic).
 *
 * Pure et sans traduction : ce texte est destiné à une issue publique, où une
 * sortie stable en anglais se compare d'une machine à l'autre, alors qu'un
 * rapport localisé ne se compare plus du tout. La sanitization est acquise par
 * construction — `DoctorCheck.detail` ne porte que des libellés du catalogue,
 * des identifiants de configuration, des noms de variables manquantes et
 * l'erreur du système quand il ne dit pas quelle application est devant ; et
 * jamais une valeur d'environnement ni l'erreur d'un fournisseur (voir
 * `checkProvider`). Ce qui est fait ici est le dernier filet : le dossier
 * personnel disparaît, les caractères de contrôle aussi, et un détail
 * anormalement long est tronqué.
 */
export function formatDoctorReport(
  report: DoctorReport,
  context: DoctorReportContext = {},
): string {
  const lines = ["Requigami diagnostic"];
  if (context.version !== undefined && context.version !== "") {
    lines.push(`version: ${context.version}`);
  }
  if (context.platform !== undefined && context.platform !== "") {
    lines.push(`platform: ${context.platform}`);
  }
  lines.push("");

  for (const check of report.checks) {
    const status = check.ok ? "ok" : "fail";
    const detail = sanitizeDetail(check.detail, context.homeDir);
    lines.push(
      detail === "" ? `- [${status}] ${check.id}` : `- [${status}] ${check.id}: ${detail}`,
    );
  }

  // Fin de ligne unique et saut final : le texte reste identique quelle que
  // soit la plateforme, et se colle proprement à la suite d'un paragraphe.
  return `${lines.join("\n")}\n`;
}

function sanitizeDetail(detail: string | undefined, homeDir: string | undefined): string {
  if (detail === undefined) return "";
  // Les caractères de contrôle d'abord : ils casseraient la liste à puces, et
  // un détail sur deux lignes ne se relit plus dans une issue.
  let value = detail.replaceAll(/[\p{Cc}\p{Cf}]/gu, " ");
  if (homeDir !== undefined && homeDir.length > 1) {
    value = value.split(homeDir).join("~");
  }
  value = value.replaceAll(/\s+/g, " ").trim();
  return value.length > MAX_DETAIL_LENGTH ? `${value.slice(0, MAX_DETAIL_LENGTH)}…` : value;
}
