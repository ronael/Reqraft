const RELEASE_BASE = "https://github.com/ronael/Requigami/releases/download/v0.8.0";

export const DOWNLOAD_TARGETS = {
  macos: {
    label: "Download for macOS",
    detail: "Apple silicon \u00b7 Beta",
    href: `${RELEASE_BASE}/Requigami-0.8.0-mac-arm64.dmg`,
    ariaLabel: "Download Requigami desktop Beta for macOS on Apple silicon",
    releaseStatus: "Desktop Beta",
    installTitle: "Before installing on macOS",
    installDetail:
      "Signed with an Apple Developer ID and notarized by Apple, so it opens like any other app. On first launch, allow it under Accessibility in System Settings.",
  },
  windows: {
    label: "Download for Windows",
    detail: "Windows x64 \u00b7 Alpha",
    href: `${RELEASE_BASE}/Requigami-0.8.0-win-x64-experimental.exe`,
    ariaLabel: "Download Requigami desktop Alpha for Windows x64",
    releaseStatus: "Desktop Alpha",
    installTitle: "Before installing on Windows",
    installDetail:
      "The installer is not signed yet, so Windows SmartScreen may stop it: choose More info, then Run anyway. The release notes have the full steps.",
  },
  linux: {
    label: "Download for Linux",
    detail: "Linux x86_64 \u00b7 Alpha",
    href: `${RELEASE_BASE}/Requigami-0.8.0-linux-x86_64-experimental.AppImage`,
    ariaLabel: "Download Requigami desktop Alpha for Linux x86_64",
    releaseStatus: "Desktop Alpha",
    installTitle: "Before installing on Linux",
    installDetail:
      "The AppImage is unsigned. You may need to mark it as executable before opening it. Check the release notes for compatibility details.",
  },
  other: {
    label: "Choose a desktop build",
    detail: "macOS Beta \u00b7 Windows and Linux Alpha",
    href: "#download",
    ariaLabel: "View Requigami desktop downloads",
    releaseStatus: "Desktop preview",
    installTitle: "Before you install",
    installDetail:
      "The Windows and Linux builds are unsigned, so your system may show a security warning on first launch.",
  },
};

export function detectDesktopPlatform(navigatorLike = navigator) {
  const userAgent = String(navigatorLike.userAgent ?? "").toLowerCase();
  const uaDataPlatform = String(navigatorLike.userAgentData?.platform ?? "").toLowerCase();
  const legacyPlatform = String(navigatorLike.platform ?? "").toLowerCase();
  const platform = `${uaDataPlatform} ${legacyPlatform} ${userAgent}`;

  const isTouchMac = platform.includes("mac") && Number(navigatorLike.maxTouchPoints ?? 0) > 1;
  if (/android|iphone|ipad|ipod|cros/.test(userAgent) || isTouchMac) return "other";
  if (platform.includes("mac")) return "macos";
  if (platform.includes("win")) return "windows";
  if (platform.includes("linux")) return "linux";
  return "other";
}

export function applyPlatformDownloads(root = document, navigatorLike = navigator) {
  const platform = detectDesktopPlatform(navigatorLike);
  const target = DOWNLOAD_TARGETS[platform];
  root.documentElement.dataset.downloadPlatform = platform;

  root.querySelectorAll("[data-platform-download]").forEach((link) => {
    link.href = target.href;
    link.setAttribute("aria-label", target.ariaLabel);
    link.querySelector("strong").textContent = target.label;
    link.querySelector("small").textContent = target.detail;
    link.classList.add("platform-ready");
  });

  root.querySelectorAll("[data-release-status]").forEach((node) => {
    node.textContent = target.releaseStatus;
  });

  root.querySelectorAll("[data-install-title]").forEach((node) => {
    node.textContent = target.installTitle;
  });
  root.querySelectorAll("[data-install-detail]").forEach((node) => {
    node.textContent = target.installDetail;
  });

  root.querySelectorAll("[data-platform-row]").forEach((row) => {
    const matches = row.dataset.platformRow === platform;
    row.classList.toggle("is-platform-match", matches);
    if (matches) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");

    row.querySelectorAll("[data-platform-link]").forEach((link, index) => {
      link.classList.toggle("primary", matches && index === 0);
    });
  });

  return platform;
}

if (typeof document !== "undefined" && typeof navigator !== "undefined") {
  applyPlatformDownloads(document, navigator);
}
