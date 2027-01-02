import { describe, expect, it } from "vitest";
import { readMacSigning } from "../../scripts/mac-release.js";
import { release, releaseTag, type ReleaseDependencies } from "../../scripts/release.js";

const COMMIT = "4f1c2b9e8d7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e";
const RUN_URL = "https://github.com/ronael/Requigami/actions/runs/42";
const RUN_FIELDS = "--json databaseId,status,conclusion,url";
const LIST_RUNS = `gh run list --workflow ci.yml --commit ${COMMIT} --event push --limit 1 ${RUN_FIELDS}`;
const VIEW_RUN = `gh run view 42 ${RUN_FIELDS}`;
const IDENTITY = "Developer ID Application: Jane Doe (ABCDE12345)";
const SIGNING = { identity: IDENTITY, notaryProfile: "jane" };
const FIND_IDENTITY = "security find-identity -v -p codesigning";
/** What the keychain answers: two certificates of the same person, one of them for a release. */
const IDENTITIES = `  1) 0123 "Apple Development: Jane Doe (ZYXWV98765)"
  2) 4567 "${IDENTITY}"
     2 valid identities found`;
/** A refused release must leave neither a tag nor a GitHub Release behind. */
const TAG_OR_RELEASE = /^(?:git tag|gh release)/m;
const FIND_TAG = "git ls-remote origin refs/tags/v1.2.3";

function ciRun(status: string, conclusion = ""): string {
  return JSON.stringify({ databaseId: 42, status, conclusion, url: RUN_URL });
}

/**
 * Plays git and gh for a release started from a clean `main`. Each command
 * answers with its scripted outputs in turn, the last one repeating; any other
 * command answers "". Time only passes when the release sleeps.
 */
function fakeDependencies(answers: Record<string, string[]>) {
  const script: Record<string, string[]> = {
    "git branch --show-current": ["main"],
    "git rev-parse HEAD": [COMMIT],
    ...answers,
  };
  const commands: string[] = [];
  const added: string[] = [];
  let clock = 0;
  const dependencies: ReleaseDependencies = {
    run: (command, args) => {
      const line = [command, ...args].join(" ");
      commands.push(line);
      const outputs = script[line] ?? [];
      return (outputs.length > 1 ? outputs.shift() : outputs[0]) ?? "";
    },
    append: (file, line) => {
      added.push(`${file} + ${line}`);
    },
    sleep: (milliseconds) => {
      clock += milliseconds;
      return Promise.resolve();
    },
    now: () => clock,
    log: () => undefined,
  };
  return { dependencies, commands, added, elapsed: () => clock };
}

describe("release command", () => {
  it("derives the tag from a valid package version", () => {
    expect(releaseTag("0.1.6")).toBe("v0.1.6");
    expect(releaseTag("1.0.0-beta.1")).toBe("v1.0.0-beta.1");
  });

  it("rejects malformed versions", () => {
    expect(() => {
      releaseTag("release-1");
    }).toThrow("Version invalide");
  });

  it("tags the pushed commit once its CI run has succeeded", async () => {
    const { dependencies, commands } = fakeDependencies({
      [LIST_RUNS]: ["[]", `[${ciRun("queued")}]`],
      [VIEW_RUN]: [ciRun("in_progress"), ciRun("completed", "success")],
    });

    await release("1.2.3", null, dependencies);

    expect(commands).toEqual([
      "git branch --show-current",
      "git status --porcelain",
      FIND_TAG,
      "git rev-parse HEAD",
      "git push origin main",
      LIST_RUNS,
      LIST_RUNS,
      VIEW_RUN,
      VIEW_RUN,
      `gh release create v1.2.3 --target ${COMMIT} --title Requigami v1.2.3 --generate-notes --latest`,
    ]);
  });

  it.each([
    ["failure", "La CI a échoué"],
    ["cancelled", "La CI a été annulée"],
  ])("refuses to tag when the CI run ends in %s", async (conclusion, message) => {
    const { dependencies, commands } = fakeDependencies({
      [LIST_RUNS]: [`[${ciRun("in_progress")}]`],
      [VIEW_RUN]: [ciRun("in_progress"), ciRun("completed", conclusion)],
    });

    await expect(release("1.2.3", null, dependencies)).rejects.toThrow(
      `${message} sur 4f1c2b9 : ${RUN_URL}`,
    );
    expect(commands.join("\n")).not.toMatch(TAG_OR_RELEASE);
  });

  it("refuses to tag when the CI run is still going after 45 minutes", async () => {
    const { dependencies, commands, elapsed } = fakeDependencies({
      [LIST_RUNS]: [`[${ciRun("in_progress")}]`],
      [VIEW_RUN]: [ciRun("in_progress")],
    });

    await expect(release("1.2.3", null, dependencies)).rejects.toThrow(
      `La CI n'a pas fini en 45 minutes sur 4f1c2b9 : ${RUN_URL}`,
    );
    expect(elapsed()).toBe(45 * 60_000);
    expect(commands.join("\n")).not.toMatch(TAG_OR_RELEASE);
  });

  it("refuses to tag when no CI run appears for the pushed commit", async () => {
    const { dependencies, commands, elapsed } = fakeDependencies({ [LIST_RUNS]: ["[]"] });

    await expect(release("1.2.3", null, dependencies)).rejects.toThrow(
      "Aucune exécution du workflow ci.yml n'est apparue pour 4f1c2b9 en 2 minutes.",
    );
    expect(elapsed()).toBe(2 * 60_000);
    expect(commands.join("\n")).not.toMatch(TAG_OR_RELEASE);
  });

  it("signs the macOS files between CI and the tag, and publishes them with the release", async () => {
    const files = "release/desktop/package";
    const image = `${files}/Requigami-1.2.3-mac-arm64.dmg`;
    const unpacked = `${files}/from-archive`;
    const readOldestMacos = `plutil -extract LSMinimumSystemVersion raw ${unpacked}/Requigami.app/Contents/Info.plist`;
    const { dependencies, commands, added } = fakeDependencies({
      [FIND_IDENTITY]: [IDENTITIES],
      [LIST_RUNS]: [`[${ciRun("queued")}]`],
      [VIEW_RUN]: [ciRun("completed", "success")],
      [readOldestMacos]: ["12.0"],
    });

    await release("1.2.3", SIGNING, dependencies);

    expect(commands).toEqual([
      "git branch --show-current",
      "git status --porcelain",
      FIND_TAG,
      FIND_IDENTITY,
      "xcrun notarytool history --keychain-profile jane",
      "git rev-parse HEAD",
      "git push origin main",
      LIST_RUNS,
      VIEW_RUN,
      "git branch --show-current",
      "git status --porcelain",
      "git rev-parse HEAD",
      "pnpm install --frozen-lockfile",
      expect.stringMatching(
        /^env -u CSC_LINK .* CSC_NAME=Jane Doe \(ABCDE12345\) .* pnpm dist:desktop:mac:signed$/,
      ),
      `codesign --sign ${IDENTITY} --timestamp ${image}`,
      `xcrun notarytool submit ${image} --keychain-profile jane --wait`,
      `xcrun stapler staple ${image}`,
      `spctl --assess --type open --context context:primary-signature --verbose=2 ${image}`,
      `rm -rf ${unpacked}`,
      `ditto -x -k ${files}/Requigami-1.2.3-mac-arm64.zip ${unpacked}`,
      `xcrun stapler validate ${unpacked}/Requigami.app`,
      `spctl --assess --type execute --verbose=2 ${unpacked}/Requigami.app`,
      readOldestMacos,
      `rm -rf ${unpacked}`,
      // gh sends the files to a draft first: the tag, which npm follows, only exists once it is public.
      `gh release create v1.2.3 ${image} ${files}/Requigami-1.2.3-mac-arm64.zip ${files}/latest-mac.yml --target ${COMMIT} --title Requigami v1.2.3 --generate-notes --latest`,
    ]);
    // macOS 12, as its kernel says it: an older Mac is not offered a version it cannot open.
    expect(added).toEqual([`${files}/latest-mac.yml + minimumSystemVersion: 21.0.0`]);
  });

  it("stops at once when the version is already out", async () => {
    const { dependencies, commands } = fakeDependencies({
      [FIND_TAG]: [`${COMMIT}\trefs/tags/v1.2.3`],
    });

    await expect(release("1.2.3", null, dependencies)).rejects.toThrow("v1.2.3 existe déjà");
    expect(commands.join("\n")).not.toContain("git push");
  });

  it.each([
    ["lacks the identity", "     0 valid identities found", "0 fois"],
    ["holds it twice", `${IDENTITIES}\n  3) 89AB "${IDENTITY}"`, "2 fois"],
  ])("pushes nothing when the keychain %s", async (_case, identities, message) => {
    const { dependencies, commands } = fakeDependencies({ [FIND_IDENTITY]: [identities] });

    await expect(release("1.2.3", SIGNING, dependencies)).rejects.toThrow(message);
    expect(commands.join("\n")).not.toContain("git push");
  });

  // The files are built from the folder: they would not be those of the tag.
  it("refuses to sign when main moved on during the wait", async () => {
    const { dependencies, commands } = fakeDependencies({
      [FIND_IDENTITY]: [IDENTITIES],
      "git rev-parse HEAD": [COMMIT, "another commit"],
      [LIST_RUNS]: [`[${ciRun("queued")}]`],
      [VIEW_RUN]: [ciRun("completed", "success")],
    });

    await expect(release("1.2.3", SIGNING, dependencies)).rejects.toThrow("main a avancé");
    expect(commands.join("\n")).not.toMatch(TAG_OR_RELEASE);
  });
});

describe("who signs the macOS files", () => {
  it("is named by the environment", () => {
    expect(
      readMacSigning({ REQUIGAMI_MAC_IDENTITY: IDENTITY, APPLE_KEYCHAIN_PROFILE: "jane" }),
    ).toEqual(SIGNING);
  });

  it.each([
    ["nothing is set", {}],
    ["nobody can notarise", { REQUIGAMI_MAC_IDENTITY: IDENTITY }],
    [
      "the certificate is not one for releases",
      {
        REQUIGAMI_MAC_IDENTITY: "Apple Development: Jane Doe (ZYXWV98765)",
        APPLE_KEYCHAIN_PROFILE: "jane",
      },
    ],
  ])("is refused when %s, rather than releasing unsigned files unseen", (_case, env) => {
    expect(() => readMacSigning(env)).toThrow("--unsigned");
  });
});
