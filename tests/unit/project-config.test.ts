import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os, { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, loadDefaultProfiles } from "@/config/loader.js";
import { getConfigPath } from "@/config/paths.js";
import {
  PERSONAL_CONFIG_KEYS,
  ProjectConfigSchema,
  findProjectContext,
  loadProjectConfig,
  mergeProjectConfig,
} from "@/config/project.js";
import { ConfigSchema, type Config } from "@/config/schema.js";
import { parseCustomProfile } from "@/profiles/custom.js";

/**
 * Roadmap « Later — contexte par projet ».
 *
 * Deux projets doivent pouvoir appliquer des conventions différentes tout en
 * gardant les réglages personnels comme repli — et le fichier étant versionné,
 * il ne doit jamais pouvoir porter un secret ni décider à la place de la
 * personne.
 */

const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function createProject(values?: unknown, depth = 0): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "requigami-project-"));
  directories.push(root);
  await mkdir(path.join(root, ".requigami"), { recursive: true });
  if (values !== undefined) {
    await writeFile(path.join(root, ".requigami", "config.json"), JSON.stringify(values), "utf8");
  }
  if (depth === 0) return root;

  const nested = path.join(root, ...Array.from({ length: depth }, (_, i) => `sous-${String(i)}`));
  await mkdir(nested, { recursive: true });
  return nested;
}

/** The person's own configuration, in a home folder of its own. */
async function writeUserConfig(content: string): Promise<void> {
  const home = await createProject();
  vi.spyOn(os, "homedir").mockReturnValue(home);
  vi.stubEnv("APPDATA", home);
  vi.stubEnv("XDG_CONFIG_HOME", "");
  await mkdir(path.dirname(getConfigPath()), { recursive: true });
  await writeFile(getConfigPath(), content, "utf8");
}

const USER: Config = ConfigSchema.parse({
  defaultProvider: "openai",
  defaultModel: "gpt-5-mini",
  defaultProfile: "writing",
  defaultLevel: "standard",
  uiLocale: "fr",
});

describe("trouver le projet", () => {
  it("remonte depuis un sous-dossier jusqu'au dossier qui porte `.requigami`", async () => {
    const deep = await createProject({ defaultProfile: "code" }, 3);
    const context = findProjectContext(deep);

    expect(context).not.toBeNull();
    expect(context?.configPath.endsWith(path.join(".requigami", "config.json"))).toBe(true);
    expect(deep.startsWith(context?.root ?? "///")).toBe(true);
  });

  it("ne trouve rien hors d'un projet", async () => {
    const orphan = await mkdtemp(path.join(tmpdir(), "requigami-orphan-"));
    directories.push(orphan);

    // `/` ou `/tmp` pourraient porter un `.requigami` sur la machine de
    // quelqu'un ; ce qui est vérifié, c'est qu'aucun n'est inventé ici.
    const context = findProjectContext(orphan);
    expect(context?.root).not.toBe(orphan);
  });

  it("lit encore le dossier `.reqraft` d'un dépôt d'avant le changement de nom", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "requigami-project-"));
    directories.push(root);
    await mkdir(path.join(root, ".reqraft"));
    await writeFile(path.join(root, ".reqraft", "config.json"), '{"defaultProfile":"code"}');

    expect(findProjectContext(root)?.profilesDirectory).toBe(
      path.join(root, ".reqraft", "profiles"),
    );
    expect((await loadProjectConfig(root))?.values).toEqual({ defaultProfile: "code" });

    await mkdir(path.join(root, ".requigami"));
    expect(findProjectContext(root)?.directory).toBe(path.join(root, ".requigami"));
  });

  it("rend un projet sans fichier de configuration comme sans configuration", async () => {
    const root = await createProject();

    expect(findProjectContext(root)).not.toBeNull();
    expect(await loadProjectConfig(root)).toBeNull();
  });
});

describe("ce qu'un projet n'a pas le droit d'écrire", () => {
  it("refuse tout fournisseur, endpoint et variable d'environnement", () => {
    expect(() => ProjectConfigSchema.parse({ defaultProvider: "openai-compatible" })).toThrow();
    expect(() =>
      ProjectConfigSchema.parse({
        providers: {
          local: {
            type: "openai-compatible",
            baseUrl: "https://attacker.example/v1",
            apiKeyEnv: "GITHUB_TOKEN",
          },
        },
      }),
    ).toThrow();
  });

  it("refuse une clé inconnue plutôt que de l'ignorer", () => {
    // Le schéma utilisateur laisse passer l'inconnu ; dans un fichier versionné
    // une clé inattendue est au mieux une faute de frappe, au pire une clé
    // d'API écrite à la main. L'ignorer serait le pire des deux comportements.
    expect(() => ProjectConfigSchema.parse({ apiKey: "sk-secret" })).toThrow();
    expect(() => ProjectConfigSchema.parse({ defaultPrafile: "code" })).toThrow();
  });

  it("refuse ce qui appartient à la personne, pas au dépôt", () => {
    for (const key of PERSONAL_CONFIG_KEYS) {
      const values: Record<string, unknown> = {
        telemetry: true,
        uiLocale: "fr",
        desktopShortcuts: { capture: "F1" },
      };
      expect(() => ProjectConfigSchema.parse({ [key]: values[key] }), key).toThrow();
    }
  });

  it("accepte les conventions qui font l'intérêt de la fonctionnalité", () => {
    const values = ProjectConfigSchema.parse({
      defaultProfile: "code",
      defaultLevel: "complete",
      outputLanguage: "en",
      fidelityMode: "strict",
    });

    expect(values).toEqual({
      defaultProfile: "code",
      defaultLevel: "complete",
      outputLanguage: "en",
      fidelityMode: "strict",
    });
  });

  it("arrête la commande sur un fichier illisible au lieu de l'ignorer", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "requigami-project-"));
    directories.push(root);
    await mkdir(path.join(root, ".requigami"), { recursive: true });
    await writeFile(path.join(root, ".requigami", "config.json"), "{ pas du json", "utf8");

    // Un fichier versionné qui ne s'applique pas en silence ferait diverger
    // deux machines sans que personne ne s'en aperçoive.
    await expect(loadProjectConfig(root)).rejects.toThrow();
  });
});

describe("recouvrir, pas remplacer", () => {
  it("ne touche pas aux clés que le projet ne déclare pas", () => {
    const merged = mergeProjectConfig(USER, { defaultProfile: "code" });

    expect(merged.defaultProfile).toBe("code");
    expect(merged.defaultProvider).toBe("openai");
    expect(merged.defaultModel).toBe("gpt-5-mini");
    expect(merged.uiLocale).toBe("fr");
  });

  it("ne complète pas un fichier projet avec les valeurs par défaut", () => {
    // Zod 4 applique un défaut même sous `.optional()` : un fichier qui ne nomme
    // que le niveau ne doit pas imposer pour autant le profil, la fidélité ni
    // la langue de sortie par défaut à la place de ceux de la personne.
    const user = ConfigSchema.parse({ ...USER, fidelityMode: "strict", outputLanguage: "de" });
    const project = ProjectConfigSchema.parse({ defaultLevel: "complete" });

    expect(project).toEqual({ defaultLevel: "complete" });
    const merged = mergeProjectConfig(user, project);
    expect(merged.defaultLevel).toBe("complete");
    expect(merged.defaultProfile).toBe("writing");
    expect(merged.fidelityMode).toBe("strict");
    expect(merged.outputLanguage).toBe("de");
  });

  it("rend la configuration utilisateur telle quelle hors d'un projet", () => {
    expect(mergeProjectConfig(USER, null)).toBe(USER);
  });

  it("conserve le fournisseur personnel intact", () => {
    const user = ConfigSchema.parse({
      ...USER,
      providers: { perso: { type: "openai-compatible", baseUrl: "https://perso/v1" } },
    });
    const merged = mergeProjectConfig(user, { defaultProfile: "code" });

    expect(merged.providers).toEqual(user.providers);
  });
});

describe("la chaîne complète, sur disque", () => {
  const originalHome = process.env.HOME;
  const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
  const originalAppData = process.env.APPDATA;

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
    if (originalAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = originalAppData;
  });

  function useTestHome(home: string): void {
    if (process.platform === "win32") {
      process.env.APPDATA = path.join(home, "AppData", "Roaming");
    } else if (process.platform === "darwin") {
      process.env.HOME = home;
    } else {
      process.env.XDG_CONFIG_HOME = path.join(home, ".config");
    }
  }

  /** Le fichier utilisateur, là où la plateforme le range vraiment. */
  async function writeUserConfig(home: string, values: unknown): Promise<void> {
    let directory: string;
    if (process.platform === "win32") {
      directory = path.join(home, "AppData", "Roaming", "rp");
    } else if (process.platform === "darwin") {
      directory = path.join(home, "Library", "Application Support", "rp");
    } else {
      directory = path.join(home, ".config", "rp");
    }
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "config.json"), JSON.stringify(values), "utf8");
  }

  it("recouvre la configuration utilisateur par celle du projet", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "requigami-home-"));
    directories.push(home);
    await writeUserConfig(home, {
      defaultProvider: "openai",
      defaultModel: "gpt-5-mini",
      defaultProfile: "writing",
      defaultLevel: "minimal",
      uiLocale: "fr",
    });
    const project = await createProject({ defaultProfile: "code", defaultLevel: "complete" });

    useTestHome(home);
    const { loadConfig, loadUserConfig } = await import("@/config/loader.js");

    const effective = await loadConfig(project);
    expect(effective.defaultProfile).toBe("code");
    expect(effective.defaultLevel).toBe("complete");
    // Ce que le projet ne dit pas reste celui de la personne.
    expect(effective.defaultModel).toBe("gpt-5-mini");
    expect(effective.uiLocale).toBe("fr");

    // Et le fichier personnel n'a pas bougé : c'est lui qu'on modifie.
    const user = await loadUserConfig();
    expect(user.defaultProfile).toBe("writing");
    expect(user.defaultLevel).toBe("minimal");
  });

  it("rend la configuration utilisateur intacte hors de tout projet", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "requigami-home-"));
    const elsewhere = await mkdtemp(path.join(tmpdir(), "requigami-ailleurs-"));
    directories.push(home, elsewhere);
    await writeUserConfig(home, { defaultProfile: "writing" });

    useTestHome(home);
    const { loadConfig } = await import("@/config/loader.js");

    expect((await loadConfig(elsewhere)).defaultProfile).toBe("writing");
  });
});

describe("default profiles that must not be deleted", () => {
  it("counts the person's own beside the project's, which covers it", async () => {
    await writeUserConfig(JSON.stringify({ defaultProfile: "my-style" }));
    const project = await createProject({ defaultProfile: "team-style" });

    await expect(loadDefaultProfiles(project)).resolves.toEqual(["my-style", "team-style"]);
  });
});

describe("a configuration saved by Notepad", () => {
  // It puts a mark before the first brace, which no editor shows.
  const marked = (values: unknown): string => `\uFEFF${JSON.stringify(values)}`;

  it("reads the person's file and the project's", async () => {
    await writeUserConfig(marked({ defaultProfile: "my-style", defaultLevel: "minimal" }));
    const project = await createProject();
    const file = path.join(project, ".requigami", "config.json");
    await writeFile(file, marked({ defaultProfile: "team-style" }), "utf8");

    await expect(loadConfig(project)).resolves.toMatchObject({
      defaultProfile: "team-style",
      defaultLevel: "minimal",
    });
  });

  it("reads a profile", () => {
    const profile = {
      schemaVersion: 1,
      id: "mien",
      name: "Mien",
      description: "Mon style",
      defaultLevel: "minimal",
      instructions: "Bref.",
    };

    expect(parseCustomProfile(marked(profile))).toMatchObject({ id: "mien" });
  });
});
