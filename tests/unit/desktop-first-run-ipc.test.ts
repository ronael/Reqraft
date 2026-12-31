import { describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { getProviderDefinition, CREDENTIAL_PROVIDER_IDS } from "@/providers/catalog.js";
import { joindreProcessusPrincipal } from "./desktop-main-process.js";

/**
 * Les canaux de la première utilisation : la page de clés d'un fournisseur,
 * l'ouverture de session, et « Essayer ». Chacun reçoit un nom ou un booléen,
 * jamais une adresse.
 */

function principal(dependances: Record<string, unknown> = {}) {
  return joindreProcessusPrincipal({
    env: {},
    loadConfig: () => Promise.resolve(DEFAULT_CONFIG),
    saveConfig: () => Promise.resolve(),
    hydrateCredentials: () => Promise.resolve(),
    isCredentialStored: () => Promise.resolve(false),
    configFileExists: () => true,
    ...dependances,
  });
}

describe("provider:open-key-page", () => {
  it("ouvre la page de clés du catalogue pour le fournisseur nommé", async () => {
    const openKeyPage = vi.fn(() => Promise.resolve());
    await principal({ openKeyPage })(IPC_CHANNELS.providerOpenKeyPage, { provider: "openai" });
    expect(openKeyPage).toHaveBeenCalledWith("https://platform.openai.com/api-keys");
  });

  it("refuse une adresse ou un fournisseur hors catalogue", async () => {
    const openKeyPage = vi.fn(() => Promise.resolve());
    const canal = principal({ openKeyPage });
    await expect(
      canal(IPC_CHANNELS.providerOpenKeyPage, { provider: "https://evil.example" }),
    ).rejects.toThrow();
    await expect(
      canal(IPC_CHANNELS.providerOpenKeyPage, { provider: "openai", url: "https://x" }),
    ).rejects.toThrow();
    expect(openKeyPage).not.toHaveBeenCalled();
  });

  it("connaît une page pour chaque fournisseur qui demande une clé", () => {
    for (const id of CREDENTIAL_PROVIDER_IDS) {
      expect(getProviderDefinition(id).keyPageUrl, id).toMatch(/^https:\/\//);
    }
  });
});

describe("login-item:*", () => {
  it("n'offre rien quand aucune gestion n'est branchée", async () => {
    expect(await principal()(IPC_CHANNELS.loginItemState, undefined)).toEqual({
      available: false,
    });
  });

  it("relaie le choix et rend l'état relu", async () => {
    const write = vi.fn((enabled: boolean) => ({
      available: true,
      managedBy: "app",
      enabled,
      needsApproval: false,
    }));
    const loginItem = { read: vi.fn(), write, openSystemSettings: vi.fn() };
    const canal = principal({ loginItem });

    expect(await canal(IPC_CHANNELS.loginItemSet, { enabled: true })).toMatchObject({
      enabled: true,
    });
    expect(write).toHaveBeenCalledWith(true);
    await expect(canal(IPC_CHANNELS.loginItemSet, { enabled: "yes" })).rejects.toThrow();
  });
});

describe("capsule:open-input", () => {
  it("ouvre la saisie libre, comme son raccourci", async () => {
    const openInputCapsule = vi.fn();
    await principal({ openInputCapsule })(IPC_CHANNELS.capsuleOpenInput, undefined);
    expect(openInputCapsule).toHaveBeenCalledOnce();
  });
});
