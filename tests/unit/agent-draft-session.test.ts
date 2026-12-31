import { describe, expect, it } from "vitest";
import { availableCommands, type CommandContext } from "@/apps/cli/tui/model/commands.js";
import { routeKey } from "@/apps/cli/tui/model/keymap.js";
import { openSession } from "@/apps/cli/tui/app/session.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { getProfile } from "@/profiles/registry.js";

/**
 * `rp edit` opening the full interface on an agent's draft: where it starts,
 * and the command that sends the result back.
 */

const WITH_RESULT: CommandContext = {
  hasOverlay: false,
  hasResult: true,
  isGenerating: false,
  inputLength: 12,
};

describe("le profil sur lequel l'interface s'ouvre", () => {
  it("est celui qu'un alias désigne, comme dans les sélecteurs", () => {
    const { start } = openSession(DEFAULT_CONFIG, { profile: "web-designer" });
    expect(start.profile).toBe(getProfile("web-designer")?.id);
    expect(start.profile).not.toBe("web-designer");
  });

  it("reste « auto » quand rien n'est demandé", () => {
    expect(openSession({ ...DEFAULT_CONFIG, defaultProfile: "auto" }, {}).start.profile).toBe(
      "auto",
    );
  });
});

describe("la commande Utiliser", () => {
  it("prend ^Y à la place de Copier, seulement pour un brouillon d'agent", () => {
    const ids = (context: CommandContext) => availableCommands(context).map((c) => c.id);
    expect(ids({ ...WITH_RESULT, agentDraft: true })).toContain("use");
    expect(ids({ ...WITH_RESULT, agentDraft: true })).not.toContain("copy");
    expect(ids(WITH_RESULT)).toContain("copy");
    expect(ids(WITH_RESULT)).not.toContain("use");

    const route = (context: CommandContext) =>
      routeKey({ ctrl: true, name: "y" }, { ...context, editorFocused: true });
    expect(route({ ...WITH_RESULT, agentDraft: true })).toEqual({ kind: "command", id: "use" });
    expect(route(WITH_RESULT)).toEqual({ kind: "command", id: "copy" });
  });

  it("attend la fin d'une réécriture en cours", () => {
    const ids = availableCommands({ ...WITH_RESULT, agentDraft: true, isGenerating: true });
    expect(ids.map((c) => c.id)).not.toContain("use");
  });
});
