import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { JSDOM } from "jsdom";
import { beforeAll, describe, expect, it } from "vitest";
import { readSiteVersion } from "../../scripts/version-sync.js";

/** La release que le site propose, qui peut avoir une version de retard sur le paquet. */
const releaseVersion = readSiteVersion();

interface NavigatorFixture {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string };
}

interface DownloadPlatformModule {
  detectDesktopPlatform(navigatorLike: NavigatorFixture): string;
  applyPlatformDownloads(root: Document, navigatorLike: NavigatorFixture): string;
}

let platformModule: DownloadPlatformModule;

beforeAll(async () => {
  const moduleUrl = pathToFileURL(
    path.join(process.cwd(), "docs/assets/download-platform.js"),
  ).href;
  platformModule = (await import(moduleUrl)) as DownloadPlatformModule;
});

describe("website download platform", () => {
  it.each([
    ["macOS", { platform: "MacIntel", userAgent: "Mozilla/5.0 Macintosh" }, "macos"],
    ["Windows", { platform: "Win32", userAgent: "Mozilla/5.0 Windows NT 10.0" }, "windows"],
    ["Linux", { platform: "Linux x86_64", userAgent: "Mozilla/5.0 Linux" }, "linux"],
    ["Android", { platform: "Linux armv8l", userAgent: "Mozilla/5.0 Android" }, "other"],
    ["ChromeOS", { platform: "Linux x86_64", userAgent: "Mozilla/5.0 CrOS" }, "other"],
    [
      "iPad desktop mode",
      { platform: "MacIntel", userAgent: "Mozilla/5.0 Macintosh", maxTouchPoints: 5 },
      "other",
    ],
  ])("detects %s without offering an incompatible build", (_name, navigatorLike, expected) => {
    expect(platformModule.detectDesktopPlatform(navigatorLike)).toBe(expected);
  });

  it("updates every CTA and recommends the matching Windows build", () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
      <span data-release-status></span>
      <a data-platform-download href="#download"><strong></strong><small></small></a>
      <a data-platform-download href="#download"><strong></strong><small></small></a>
      <div data-platform-row="macos"><a data-platform-link></a></div>
      <div data-platform-row="windows"><a data-platform-link></a></div>
      <div data-platform-row="linux"><a data-platform-link></a></div>
    </body></html>`,
      { url: "https://requigami.com/" },
    );

    const platform = platformModule.applyPlatformDownloads(dom.window.document, {
      userAgentData: { platform: "Windows" },
    });

    expect(platform).toBe("windows");
    expect(dom.window.document.documentElement.dataset.downloadPlatform).toBe("windows");
    expect(dom.window.document.querySelector("[data-release-status]")?.textContent).toBe(
      "Desktop Alpha",
    );

    for (const link of dom.window.document.querySelectorAll<HTMLAnchorElement>(
      "[data-platform-download]",
    )) {
      expect(link.href).toContain(`Requigami-${releaseVersion}-win-x64-experimental.exe`);
      expect(link.querySelector("strong")?.textContent).toBe("Download for Windows");
      expect(link.querySelector("small")?.textContent).toBe("Windows x64 · Alpha");
      expect(link.classList).toContain("platform-ready");
    }

    const windowsRow = dom.window.document.querySelector('[data-platform-row="windows"]');
    expect(windowsRow?.getAttribute("aria-current")).toBe("true");
    expect(windowsRow?.querySelector("[data-platform-link]")?.classList).toContain("primary");
    expect(
      dom.window.document.querySelector('[data-platform-row="macos"] [data-platform-link]')
        ?.classList,
    ).not.toContain("primary");
  });
});

it.each([
  ["MacIntel", "macOS", "Apple"],
  ["Win32", "Windows", "SmartScreen"],
  ["Linux x86_64", "Linux", "executable"],
  ["", "Before you install", "unsigned"],
])("shows the installation notice for %s on the real page", (platform, title, detail) => {
  const dom = new JSDOM(readFileSync("index.html", "utf8"));
  platformModule.applyPlatformDownloads(dom.window.document, { platform });
  const notice = dom.window.document.querySelector("[data-install-notice]");
  expect(notice?.querySelector("[data-install-title]")?.textContent).toContain(title);
  expect(notice?.querySelector("[data-install-detail]")?.textContent).toContain(detail);
});

it("keeps a useful installation notice without JavaScript", () => {
  const dom = new JSDOM(readFileSync("index.html", "utf8"));
  expect(dom.window.document.querySelector("[data-install-detail]")?.textContent).toContain(
    "unsigned",
  );
});

it("gives one address on the page, its share card and the package", () => {
  const { homepage } = JSON.parse(readFileSync("package.json", "utf8")) as { homepage: string };
  const { document } = new JSDOM(readFileSync("index.html", "utf8")).window;
  const meta = (name: string) =>
    document
      .querySelector(`meta[property="${name}"], meta[name="${name}"]`)
      ?.getAttribute("content");
  const shareImage = `${homepage}docs/assets/requigami-social.png`;

  expect(document.querySelector("link[rel=canonical]")?.getAttribute("href")).toBe(homepage);
  expect(meta("og:url")).toBe(homepage);
  expect(meta("og:image")).toBe(shareImage);
  expect(meta("twitter:image")).toBe(shareImage);
});
