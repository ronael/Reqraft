import { getProviderDefinition } from "@/providers/catalog.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  EmptyRequestSchema,
  LoginItemSetRequestSchema,
  ProviderKeyPageRequestSchema,
  type LoginItemState,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { DesktopIpcDependencies } from "./ipc.js";

/** Sans dépendance branchée (tests, Linux) : rien à proposer. */
const UNAVAILABLE_LOGIN_ITEM: LoginItemState = { available: false };

/**
 * Ce que la première utilisation demande au processus principal.
 *
 * Trouver une clé chez son fournisseur, ouvrir Reqraft à l'ouverture de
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
