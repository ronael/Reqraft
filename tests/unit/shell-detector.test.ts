import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { accountHome, detectShell, getShellConfigPath } from "@/shell/detector.js";

/**
 * The detector reads the platform and the environment of the running process.
 * Both are stubbed in every case, so the suite answers the same on Linux, macOS
 * and Windows runners, whatever shell happened to launch it.
 */
function useProcess(platform: NodeJS.Platform, env: Record<string, string | undefined>): void {
  vi.spyOn(process, "platform", "get").mockReturnValue(platform);
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
}

/** Nothing in the environment says which shell is running. */
const NO_SHELL_HINT = { SHELL: undefined, PSModulePath: undefined, ComSpec: undefined };

/** No variable moves the folder where a shell looks for its configuration. */
const USUAL_FOLDERS = { ZDOTDIR: undefined, XDG_CONFIG_HOME: undefined };

/**
 * The detector joins paths with `/`, which Windows accepts too. Normalising
 * compares the location itself rather than the separator spelling.
 */
function normalized(filePath: string | null): string | null {
  return filePath === null ? null : path.normalize(filePath);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("detectShell", () => {
  it.each([
    { shellPath: "/bin/zsh", expected: "zsh" },
    { shellPath: "/usr/local/bin/bash", expected: "bash" },
    { shellPath: "/opt/homebrew/bin/fish", expected: "fish" },
    // PowerShell as the login shell, outside Windows.
    { shellPath: "/usr/local/bin/pwsh", expected: "powershell" },
    { shellPath: "/usr/bin/powershell", expected: "powershell" },
  ] as const)("recognises $expected from SHELL=$shellPath", ({ shellPath, expected }) => {
    useProcess("linux", { ...NO_SHELL_HINT, SHELL: shellPath });

    expect(detectShell()).toBe(expected);
  });

  it("prefers SHELL over the PowerShell markers on Windows, whatever its case (Git Bash)", () => {
    useProcess("win32", {
      SHELL: String.raw`C:\Program Files\Git\usr\bin\BASH.EXE`,
      PSModulePath: String.raw`C:\Program Files\PowerShell\7\Modules`,
      ComSpec: String.raw`C:\Windows\system32\cmd.exe`,
    });

    expect(detectShell()).toBe("bash");
  });

  it("recognises PowerShell on Windows from PSModulePath", () => {
    useProcess("win32", {
      ...NO_SHELL_HINT,
      PSModulePath: String.raw`C:\Users\dev\Documents\PowerShell\Modules`,
    });

    expect(detectShell()).toBe("powershell");
  });

  it("recognises PowerShell on Windows from ComSpec", () => {
    useProcess("win32", {
      ...NO_SHELL_HINT,
      ComSpec: String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\PowerShell.exe`,
    });

    expect(detectShell()).toBe("powershell");
  });

  it("does not take cmd.exe for a supported shell", () => {
    useProcess("win32", { ...NO_SHELL_HINT, ComSpec: String.raw`C:\Windows\system32\cmd.exe` });

    expect(detectShell()).toBe("unknown");
  });

  it("only trusts the PowerShell markers on Windows", () => {
    useProcess("darwin", {
      ...NO_SHELL_HINT,
      PSModulePath: "/usr/local/microsoft/powershell/7/Modules",
      ComSpec: "/usr/local/bin/powershell",
    });

    expect(detectShell()).toBe("unknown");
  });

  it.each(["linux", "darwin", "win32"] as const)(
    "answers unknown on %s when nothing identifies the shell",
    (platform) => {
      useProcess(platform, NO_SHELL_HINT);

      expect(detectShell()).toBe("unknown");
    },
  );
});

describe("getShellConfigPath", () => {
  const home = path.resolve(os.tmpdir(), "requigami-home");
  const userProfile = path.resolve(os.tmpdir(), "requigami-user-profile");
  const powerShellProfile = "Microsoft.PowerShell_profile.ps1";

  it.each([
    { shell: "bash", segments: [".bashrc"] },
    { shell: "zsh", segments: [".zshrc"] },
    { shell: "fish", segments: [".config", "fish", "config.fish"] },
  ] as const)("keeps the $shell configuration under HOME", ({ shell, segments }) => {
    useProcess("linux", { ...USUAL_FOLDERS, HOME: home });

    expect(normalized(getShellConfigPath(shell))).toBe(path.join(home, ...segments));
  });

  it.each([
    { shell: "zsh", variable: "ZDOTDIR", usual: [], segments: [".zshrc"] },
    {
      shell: "fish",
      variable: "XDG_CONFIG_HOME",
      usual: [".config"],
      segments: ["fish", "config.fish"],
    },
    {
      shell: "powershell",
      variable: "XDG_CONFIG_HOME",
      usual: [".config"],
      segments: ["powershell", powerShellProfile],
    },
  ] as const)("looks where $variable sends $shell", ({ shell, variable, usual, segments }) => {
    const folder = path.resolve(os.tmpdir(), "requigami-dotfiles");
    useProcess("linux", { ...USUAL_FOLDERS, HOME: home, [variable]: folder });
    expect(normalized(getShellConfigPath(shell))).toBe(path.join(folder, ...segments));

    // Left empty, it is not set.
    vi.stubEnv(variable, "");
    expect(normalized(getShellConfigPath(shell))).toBe(path.join(home, ...usual, ...segments));
  });

  const machineModules = [
    String.raw`C:\Program Files\PowerShell\Modules`,
    String.raw`C:\Program Files\WindowsPowerShell\Modules`,
    String.raw`C:\Windows\system32\WindowsPowerShell\v1.0\Modules`,
  ];

  it.each([
    {
      shell: "Windows PowerShell 5.1",
      folder: String.raw`C:\Users\dev\Documents\WindowsPowerShell`,
    },
    { shell: "PowerShell 7", folder: String.raw`C:\Users\dev\Documents\PowerShell` },
    {
      shell: "a Documents folder kept by OneDrive",
      folder: String.raw`C:\Users\dev\OneDrive\Documents\WindowsPowerShell`,
    },
  ])("finds the profile of the PowerShell that started Requigami: $shell", ({ folder }) => {
    useProcess("win32", {
      USERPROFILE: userProfile,
      PSModulePath: [`${folder}\\Modules`, ...machineModules].join(";"),
    });

    expect(getShellConfigPath("powershell")).toBe([folder, powerShellProfile].join("\\"));
  });

  it("takes the PowerShell every Windows has when only the machine's modules are known", () => {
    useProcess("win32", {
      HOME: home,
      USERPROFILE: userProfile,
      PSModulePath: machineModules.join(";"),
    });

    expect(normalized(getShellConfigPath("powershell"))).toBe(
      path.join(userProfile, "Documents", "WindowsPowerShell", powerShellProfile),
    );
  });

  it.each([undefined, ""])(
    "falls back to HOME for the PowerShell profile when Windows has no USERPROFILE (%j)",
    (unset) => {
      useProcess("win32", { HOME: home, USERPROFILE: unset, PSModulePath: undefined });

      expect(normalized(getShellConfigPath("powershell"))).toBe(
        path.join(home, "Documents", "WindowsPowerShell", powerShellProfile),
      );
    },
  );

  it("keeps the PowerShell profile under ~/.config outside Windows", () => {
    useProcess("darwin", { ...USUAL_FOLDERS, HOME: home, USERPROFILE: userProfile });

    expect(normalized(getShellConfigPath("powershell"))).toBe(
      path.join(home, ".config", "powershell", powerShellProfile),
    );
  });

  it("asks the system for the account's home when HOME is unset", () => {
    useProcess("linux", { HOME: undefined });
    vi.spyOn(os, "homedir").mockReturnValue(home);

    expect(normalized(getShellConfigPath("bash"))).toBe(path.join(home, ".bashrc"));
  });

  it("goes on when the system throws for an account without a home, as Windows does", () => {
    useProcess("win32", { ...NO_SHELL_HINT, HOME: home, USERPROFILE: "" });
    vi.spyOn(os, "homedir").mockImplementation(() => {
      throw new Error("uv_os_homedir returned ENOENT");
    });

    expect(accountHome()).toBeUndefined();
    expect(detectShell()).toBe("unknown");
    expect(normalized(getShellConfigPath("powershell"))).toBe(
      path.join(home, "Documents", "WindowsPowerShell", powerShellProfile),
    );
  });

  it.each(["bash", "zsh", "fish", "powershell"] as const)(
    "names no %s configuration file when no home is known, rather than one at the root",
    (shell) => {
      useProcess("linux", { ...USUAL_FOLDERS, HOME: "" });
      vi.spyOn(os, "homedir").mockReturnValue("");

      expect(getShellConfigPath(shell)).toBeNull();
    },
  );

  it.each<{ found: string; files: Record<string, string>; expected: string }>([
    { found: "nothing", files: {}, expected: ".bash_profile" },
    { found: ".bashrc alone", files: { ".bashrc": "" }, expected: ".bash_profile" },
    { found: ".profile", files: { ".profile": "" }, expected: ".profile" },
    {
      found: "all of them",
      files: { ".bash_profile": "", ".bash_login": "", ".profile": "" },
      expected: ".bash_profile",
    },
    {
      found: "a profile that reads .bashrc",
      files: { ".bash_profile": "[ -r ~/.bashrc ] && . ~/.bashrc\n" },
      expected: ".bashrc",
    },
    {
      found: "a profile that only speaks of .bashrc",
      files: { ".bash_profile": "export A=1\n  # see ~/.bashrc\n" },
      expected: ".bash_profile",
    },
  ])("takes the file that a new bash window reads on macOS: $found", ({ files, expected }) => {
    const account = mkdtempSync(path.join(os.tmpdir(), "requigami-bash-"));
    onTestFinished(() => {
      rmSync(account, { recursive: true, force: true });
    });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(path.join(account, name), content);
    }

    useProcess("darwin", { HOME: account });
    expect(normalized(getShellConfigPath("bash"))).toBe(path.join(account, expected));

    // Elsewhere, a new window reads .bashrc.
    useProcess("linux", { HOME: account });
    expect(normalized(getShellConfigPath("bash"))).toBe(path.join(account, ".bashrc"));
  });

  it("has no configuration file for an unknown shell", () => {
    expect(getShellConfigPath("unknown")).toBeNull();
  });
});
