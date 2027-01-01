import type { Config } from "@/config/schema.js";
import { getProviderDefinition, type CredentialProvider } from "@/providers/catalog.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  CURRENT_WELCOME_TOUR_VERSION,
  EmptyRequestSchema,
  LoginItemSetRequestSchema,
  ProviderKeyPageRequestSchema,
  type LoginItemState,
} from "@/apps/desktop/shared/ipc-contract.js";
import { withAnnouncementSeen } from "./agents.js";
import type { ChangeConfig } from "./config-changes.js";
import type { DesktopIpcDependencies } from "./ipc.js";

/** What the setup learns before its last button, and where that goes. */
export interface SetupMemory {
  /** The discovery has been read or skipped. */
  tourSeen(): Promise<void>;
  /** This provider's key now comes from the keychain, not from the launch environment. */
  preferStoredKey(provider: CredentialProvider): Promise<void>;
  /** The configuration to save at the end, with everything held until then. */
  complete(config: Config): Config;
}

/**
 * Holds what the setup learns until there is a configuration file.
 *
 * The file is what says the setup is done (`evaluateSetupState`). Written for
 * the end of the discovery or for a saved key, on a machine that already had a
 * usable key, it made the setup look finished: the window closed, or did not
 * open again at the next launch, on choices nobody had made.
 */
export function createSetupMemory(options: {
  configExists: () => boolean;
  change: ChangeConfig;
}): SetupMemory {
  type Held = Pick<
    Config,
    "desktopWelcomeTourVersion" | "desktopKeychainProviders" | "desktopAnnouncementsSeen"
  >;
  let held: Held = {};

  const keep = async (edit: <T extends Held>(current: T) => T): Promise<void> => {
    if (options.configExists()) await options.change(edit);
    else held = edit(held);
  };

  return {
    tourSeen: () => keep(withTourSeen),
    preferStoredKey: (provider) =>
      keep((current) => {
        const preferred = current.desktopKeychainProviders ?? [];
        if (preferred.includes(provider)) return current;
        return { ...current, desktopKeychainProviders: [...preferred, provider] };
      }),
    complete: (config) => {
      const preferred = new Set([
        ...(config.desktopKeychainProviders ?? []),
        ...(held.desktopKeychainProviders ?? []),
      ]);
      // The form only opens once the discovery is over.
      return withTourSeen({
        ...config,
        ...(preferred.size === 0 ? {} : { desktopKeychainProviders: [...preferred] }),
      });
    },
  };
}

/** One of its steps presents the agents: the panel has nothing left to announce. */
function withTourSeen<
  T extends Pick<Config, "desktopWelcomeTourVersion" | "desktopAnnouncementsSeen">,
>(config: T): T {
  return {
    ...withAnnouncementSeen(config, "agents"),
    desktopWelcomeTourVersion: CURRENT_WELCOME_TOUR_VERSION,
  };
}

/** Sans dépendance branchée (tests, Linux) : rien à proposer. */
const UNAVAILABLE_LOGIN_ITEM: LoginItemState = { available: false };

/**
 * Ce que la première utilisation demande au processus principal.
 *
 * Trouver une clé chez son fournisseur, ouvrir Requigami à l'ouverture de
 * session, essayer la capsule. Chaque canal reçoit un nom ou un booléen,
 * jamais une adresse : la page de clés vient du catalogue des fournisseurs,
 * le volet du système de `login-item.ts`.
 */
export function registerFirstRunHandlers(dependencies: DesktopIpcDependencies): void {
  const { ipcMain } = dependencies;

  ipcMain.handle(IPC_CHANNELS.providerOpenKeyPage, async (_event, payload) => {
    const { provider } = ProviderKeyPageRequestSchema.parse(payload);
    const url = getProviderDefinition(provider).keyPageUrl;
    if (url !== undefined) await dependencies.openKeyPage?.(url);
  });

  ipcMain.handle(IPC_CHANNELS.loginItemState, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return dependencies.loginItem?.read() ?? UNAVAILABLE_LOGIN_ITEM;
  });

  ipcMain.handle(IPC_CHANNELS.loginItemSet, (_event, payload) => {
    const { enabled } = LoginItemSetRequestSchema.parse(payload);
    return dependencies.loginItem?.write(enabled) ?? UNAVAILABLE_LOGIN_ITEM;
  });

  ipcMain.handle(IPC_CHANNELS.loginItemOpenSystemSettings, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    await dependencies.loginItem?.openSystemSettings();
  });

  ipcMain.handle(IPC_CHANNELS.capsuleOpenInput, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    dependencies.openInputCapsule?.();
  });
}
