// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RequigamiBridge, SafeConfig } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { createDesktopTranslator } from "@/i18n/desktop/index.js";
import { openSettings } from "./desktop-settings-harness.js";
import { JOINED_NAMES } from "./key-variable-names.js";

/** The variable of an endpoint, in the form where it is typed and read back. */

const t = createDesktopTranslator("en");
const BASE_URL = "https://gateway.example.test/v1";

function withGateway(apiKeyEnv?: string): SafeConfig {
  const gateway = { type: "openai-compatible" as const, baseUrl: BASE_URL, apiKeyEnv };
  return { ...DEFAULT_CONFIG, providers: { gateway } };
}

/** Settings on that endpoint, its form open. */
async function editGateway(apiKeyEnv?: string): Promise<{
  user: UserEvent;
  save: ReturnType<typeof vi.fn<RequigamiBridge["saveProvider"]>>;
}> {
  const save = vi.fn<RequigamiBridge["saveProvider"]>((request) =>
    Promise.resolve({ config: withGateway(request.apiKeyEnv), providers: [] }),
  );
  const user = openSettings("providers", {
    readConfig: () => Promise.resolve(withGateway(apiKeyEnv)),
    saveProvider: save,
  });
  await user.click(await screen.findByRole("button", { name: t("settings.edit") }));
  return { user, save };
}

const field = (title: string): HTMLInputElement =>
  screen.getByRole("textbox", { name: new RegExp(`^${title}`) });
const saveButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: t("settings.save") });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the variable of a compatible endpoint, in Settings", () => {
  it.each(JOINED_NAMES)("takes %s, then names it on its row", async (name) => {
    const { user, save } = await editGateway();

    await user.type(field(t("settings.endpointKeyEnvLabel")), name);
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({ id: "gateway", baseUrl: BASE_URL, apiKeyEnv: name });
    await waitFor(() => {
      expect(screen.getByText(t("settings.keyFromEnv", { envName: name }))).toBeTruthy();
    });
  });

  it("sends a hidden name back as it came when only the address changes", async () => {
    const { user, save } = await editGateway("***");

    await user.type(field(t("settings.endpointBaseUrlLabel")), "/eu");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(saveButton());

    expect(save).toHaveBeenCalledWith({
      id: "gateway",
      baseUrl: `${BASE_URL}/eu`,
      apiKeyEnv: "***",
    });
  });

  it("still asks for the name when a key is pasted", async () => {
    const { user, save } = await editGateway();

    // Shaped like a key, and worth nothing.
    await user.type(field(t("settings.endpointKeyEnvLabel")), `gsk_${"a1B2".repeat(13)}`);

    expect(screen.getByRole("alert").textContent).toBe(t("settings.keyVariableFormat"));
    expect(saveButton().disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});
