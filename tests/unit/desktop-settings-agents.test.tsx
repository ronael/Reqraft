// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopAgentsState,
  DesktopAgentStatus,
  RequigamiBridge,
  SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/**
 * Settings › AI agents: what the start-up file says, read again whenever the
 * person comes back from the terminal, and every action that says how it ended.
 */

const CODEX: DesktopAgentStatus = {
  id: "codex",
  label: "Codex",
  command: "codex",
  path: "/opt/homebrew/bin/codex",
  enabled: false,
  supported: true,
  reason: null,
  featured: true,
  shortcut: "Ctrl+G",
  line: 'function codex { VISUAL="rp edit" command codex "$@"; }',
};

const INSTALL = "npm install -g requigami";
const REPLACE = "npm uninstall -g @reqraft/cli; npm install -g requigami";

/** The `rp` command: one that knows Ctrl+G, one that came before it, or none. */
const CLI = {
  ready: { installed: true, version: "0.7.0", path: "~/bin/rp", updateCommand: null },
  outdated: { installed: true, version: "0.6.5", path: "~/bin/rp", updateCommand: REPLACE },
  missing: { installed: false, installCommand: INSTALL },
} satisfies Record<string, DesktopAgentsState["cli"]>;

function agentsState(
  codex: Partial<DesktopAgentStatus> = {},
  cli: DesktopAgentsState["cli"] = CLI.ready,
): DesktopAgentsState {
  return {
    cli,
    shell: { name: "zsh", file: "~/.zshrc" },
    agentPrompt: "Set Requigami up.",
    agents: [{ ...CODEX, ...codex }],
    alsoSupported: [],
  };
}

function open(overrides: Partial<RequigamiBridge> = {}) {
  return openSettings("agents", {
    agentsState: () => Promise.resolve(agentsState()),
    ...overrides,
  });
}

const button = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>("button", { name });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Settings › AI agents", () => {
  it("turns an agent on, and says what to do next", async () => {
    const setAgentEnabled = vi.fn(() => Promise.resolve(agentsState({ enabled: true })));
    const user = open({ setAgentEnabled });
    await user.click(await screen.findByRole("button", { name: EN["settings.agents.enable"] }));

    expect(setAgentEnabled).toHaveBeenCalledWith("codex", true);
    expect(await screen.findByText(EN["settings.agents.enabledBadge"])).toBeDefined();
    expect(button(EN["settings.agents.disable"])).toBeDefined();
  });

  it.each([
    {
      rp: "a missing rp",
      cli: CLI.missing,
      command: INSTALL,
      said: EN["settings.agents.cliMissing"],
      needed: EN["settings.agents.needsCli"],
    },
    {
      rp: "an rp older than Ctrl+G",
      cli: CLI.outdated,
      command: REPLACE,
      said: EN["settings.agents.cliOutdated"],
      needed: EN["settings.agents.needsNewerCli"],
    },
  ])("writes nothing for $rp, and gives the command to run", async (example) => {
    const { cli, command, said, needed } = example;
    const copyAgentText = vi.fn(() => Promise.resolve());
    const user = open({ agentsState: () => Promise.resolve(agentsState({}, cli)), copyAgentText });

    expect(await screen.findByText(said)).toBeDefined();
    expect(screen.queryByText(EN["settings.agents.installedBadge"])).toBeNull();
    expect(button(EN["settings.agents.enable"]).disabled).toBe(true);
    expect(button(EN["settings.agents.enable"]).title).toBe(needed);
    expect(screen.getByText(command)).toBeDefined();
    await user.click(button(EN["settings.agents.copyCommand"]));
    expect(copyAgentText).toHaveBeenCalledWith({ what: "install" });
  });

  it("reads everything again when the person comes back from the terminal", async () => {
    const read = vi.fn(() => Promise.resolve(agentsState({}, CLI.missing)));
    open({ agentsState: read });
    await screen.findByText(INSTALL);
    expect(button(EN["settings.agents.enable"]).disabled).toBe(true);

    // `npm install` and the pasted line, both done in the terminal.
    read.mockResolvedValue(agentsState({ enabled: true }));
    await comeBack();

    expect(await screen.findByText(EN["settings.agents.enabledBadge"])).toBeDefined();
    expect(screen.queryByText(INSTALL)).toBeNull();
  });

  it("keeps the list, and says so, when the file can no longer be read", async () => {
    const read = vi.fn(() => Promise.resolve(agentsState()));
    open({ agentsState: read });
    await screen.findByText("Codex");

    read.mockRejectedValue(
      new Error(
        "Error invoking remote method 'agents:state': Error: ~/.zshrc is not saved as UTF-8.",
      ),
    );
    await comeBack();

    expect((await screen.findByRole("alert")).textContent).toBe("~/.zshrc is not saved as UTF-8.");
    expect(screen.getByText("Codex")).toBeDefined();
  });

  it("explains a command the person defined, with nothing to press", async () => {
    const reason = "“codex” is already defined on line 2 of ~/.zshrc.";
    open({ agentsState: () => Promise.resolve(agentsState({ reason })) });

    expect(await screen.findByText(reason)).toBeDefined();
    expect(screen.queryByRole("button", { name: EN["settings.agents.enable"] })).toBeNull();
    expect(screen.queryByRole("button", { name: EN["settings.agents.copyLine"] })).toBeNull();
    // Requigami knows how to work with it: only this definition is in the way.
    expect(screen.queryByText(EN["settings.agents.unsupportedBadge"])).toBeNull();
  });

  it("says that the line is copied, and shows it", async () => {
    const copyAgentText = vi.fn(() => Promise.resolve());
    const user = open({ copyAgentText });
    await user.click(await screen.findByRole("button", { name: EN["settings.agents.copyLine"] }));

    expect(copyAgentText).toHaveBeenCalledWith({ what: "line", id: "codex" });
    expect(await screen.findByText(EN["settings.agents.copied"])).toBeDefined();
    expect(screen.getByText(CODEX.line ?? "")).toBeDefined();
  });

  it("puts the copied line away once the person defines the command", async () => {
    const read = vi.fn(() => Promise.resolve(agentsState()));
    const user = open({ agentsState: read, copyAgentText: () => Promise.resolve() });
    await user.click(await screen.findByRole("button", { name: EN["settings.agents.copyLine"] }));
    expect(await screen.findByText(CODEX.line ?? "")).toBeDefined();

    // Pasted now, the line would replace that definition.
    const reason = "“codex” is already defined on line 2 of ~/.zshrc.";
    read.mockResolvedValue(agentsState({ reason }));
    await comeBack();

    expect(await screen.findByText(reason)).toBeDefined();
    expect(screen.queryByText(CODEX.line ?? "")).toBeNull();
  });

  it("says that a copy failed, and still shows the line to select", async () => {
    const user = open({
      copyAgentText: () =>
        Promise.reject(
          new Error("Error invoking remote method 'agents:copy': Error: Could not copy."),
        ),
    });
    await user.click(await screen.findByRole("button", { name: EN["settings.agents.copyLine"] }));

    await waitFor(() => {
      expect(within(screen.getByRole("alert")).getByText("Could not copy.")).toBeDefined();
    });
    expect(screen.queryByText(EN["settings.agents.copied"])).toBeNull();
    expect(screen.getByText(CODEX.line ?? "")).toBeDefined();
  });
});

describe("Settings › AI agents › Review", () => {
  const review = (): HTMLElement =>
    screen.getByRole("combobox", { name: EN["settings.agents.reviewTitle"] });

  it("shows the drafts in the app until the terminal is chosen, then remembers it", async () => {
    const writeConfig = vi.fn((patch: Partial<SafeConfig>) =>
      Promise.resolve({ ...DEFAULT_CONFIG, ...patch } as SafeConfig),
    );
    const user = open({ writeConfig });
    await screen.findByText(EN["settings.agents.reviewSection"]);
    expect(review().textContent).toContain(EN["settings.agents.reviewInApp"]);

    await user.click(review());
    await user.click(
      await screen.findByRole("option", { name: EN["settings.agents.reviewInTerminal"] }),
    );

    expect(writeConfig).toHaveBeenCalledExactlyOnceWith({ desktopReviewAgentDrafts: false });
    await waitFor(() => {
      expect(review().textContent).toContain(EN["settings.agents.reviewInTerminal"]);
    });
  });

  it("opens on what was chosen before", async () => {
    open({
      readConfig: () =>
        Promise.resolve({ ...DEFAULT_CONFIG, desktopReviewAgentDrafts: false } as SafeConfig),
    });
    await screen.findByText(EN["settings.agents.reviewSection"]);
    expect(review().textContent).toContain(EN["settings.agents.reviewInTerminal"]);
  });
});
