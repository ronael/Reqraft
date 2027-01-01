import { describe, expect, it, vi } from "vitest";
import { RequigamiError } from "@/core/errors.js";
import { createTranslator } from "@/i18n/translate.js";
import {
  launchDetached,
  openInEditor,
  systemOpenCommand,
  type OpenCommand,
} from "@/profiles/editor.js";
import { describeUiError } from "@/shared/errors.js";

/**
 * The launcher is injected throughout: a test that really spawned `open` would
 * put a window on the screen of whoever ran the suite. `launchDetached` itself
 * only ever runs `node` here.
 */

const PROFILE = "/home/someone/.config/rp/profiles/support.requigami-profile.json";

describe("systemOpenCommand", () => {
  it("uses each platform's own opener", () => {
    expect(systemOpenCommand(PROFILE, "darwin")).toEqual({ command: "open", args: [PROFILE] });
    expect(systemOpenCommand(PROFILE, "linux")).toEqual({ command: "xdg-open", args: [PROFILE] });
  });

  it("falls back to the freedesktop opener for anything else", () => {
    expect(systemOpenCommand(PROFILE, "freebsd").command).toBe("xdg-open");
  });

  it("quotes the path on Windows, after an empty title that start would take it for", () => {
    // `start "C:\\...json"` treats its first quoted argument as the window
    // title and opens nothing. Without quotes, `cmd` cuts the path at the `&`.
    expect(systemOpenCommand("C:\\R&D\\support.requigami-profile.json", "win32")).toEqual({
      command: "cmd",
      args: ["/d", "/s", "/c", '"start "" "C:\\R&D\\support.requigami-profile.json""'],
      verbatim: true,
    });
  });
});

describe("openInEditor", () => {
  it("hands the file to the system opener, a path with spaces in one piece", async () => {
    // The real profiles directory on macOS is under "Application Support";
    // splitting it would open two things, neither of them the profile.
    const file = "/Users/someone/Library/Application Support/rp/profiles/a.requigami-profile.json";
    const launch = vi.fn<(command: OpenCommand) => Promise<void>>().mockResolvedValue(undefined);

    await openInEditor(file, { platform: "darwin", launch });

    expect(launch.mock.calls).toEqual([[{ command: "open", args: [file] }]]);
  });

  it("says that nothing opened, and where the file is", async () => {
    const refused = openInEditor(PROFILE, {
      platform: "linux",
      launch: () => Promise.reject(new Error("spawn xdg-open ENOENT")),
    });

    const error = await refused.catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(RequigamiError);
    for (const locale of ["fr", "en"] as const) {
      expect(describeUiError(error, "", createTranslator(locale)).message).toContain(PROFILE);
    }
  });
});

describe("launchDetached", () => {
  const node = (script: string): OpenCommand => ({
    command: process.execPath,
    args: ["-e", script],
  });

  it("fails when the opener is missing, as on a server", async () => {
    await expect(launchDetached({ command: "no-such-opener", args: [] })).rejects.toThrow("ENOENT");
  });

  it("fails when the opener found nothing to open the file with", async () => {
    await expect(launchDetached(node("process.exit(3)"))).rejects.toThrow("code 3");
  });

  it("succeeds when the opener ends well", async () => {
    await expect(launchDetached(node(""))).resolves.toBeUndefined();
  });

  it("does not wait for an opener that runs the editor itself", async () => {
    await expect(launchDetached(node("setTimeout(() => {}, 1_500)"), 100)).resolves.toBeUndefined();
  });
});
