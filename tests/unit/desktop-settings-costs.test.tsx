// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopUsage,
  ProfileCatalogEntry,
  RequigamiBridge,
  SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import type { UsageRecord } from "@/usage/record.js";
import { summarizeUsage } from "@/usage/summary.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/** Settings › Costs: a month of requests, what it cost, and a way to erase it all. */

const REQUEST: UsageRecord = {
  at: "2027-01-14T09:30:00+01:00",
  origin: "app",
  provider: "anthropic",
  model: "claude-haiku-4-5",
  profile: "clean",
  level: "standard",
  outcome: "done",
  durationMs: 1_840,
  inputTokens: 1_700,
  outputTokens: 300,
  costUsd: 0.0032,
};

const CLEAN: ProfileCatalogEntry = {
  id: "clean",
  name: "Clean",
  description: "",
  origin: "builtin",
};

const BUSY_MONTH: UsageRecord[] = [
  { ...REQUEST, at: "2027-01-13T09:30:00+01:00", costUsd: 0.42 },
  { ...REQUEST, model: "claude-sonnet-5", origin: "terminal", costUsd: 1.1 },
  {
    ...REQUEST,
    at: "2027-01-15T10:00:00+01:00",
    provider: "openai-compatible",
    model: "azure-4o",
    costUsd: undefined,
  },
];

function usageOf(records: readonly UsageRecord[], month = "2027-01"): DesktopUsage {
  return {
    month,
    months: ["2026-12", "2027-01"],
    summary: summarizeUsage(records),
    pricesUpdatedAt: "2027-01-01",
  };
}

function open(overrides: Partial<RequigamiBridge> = {}) {
  return openSettings("costs", {
    readUsage: () => Promise.resolve(usageOf(BUSY_MONTH)),
    profileCatalog: () =>
      Promise.resolve({ entries: [CLEAN], problems: [], defaultProfile: "auto" }),
    onProfilesChanged: () => () => undefined,
    ...overrides,
  });
}

const button = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>("button", { name });

async function section(title: string) {
  const heading = await screen.findByRole("heading", { name: title });
  const found = heading.closest("section");
  if (found === null) throw new Error(`no section around « ${title} »`);
  return within(found);
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Settings › Costs", () => {
  it("adds up a month, and says which requests are left out", async () => {
    open();
    const month = await section("January 2027");

    expect(month.getByText("$1.52")).toBeDefined();
    expect(month.getByText("3 requests, 1 of them of unknown cost, left out")).toBeDefined();
    expect(month.getByText(/public prices of January 1, 2027/)).toBeDefined();
    expect(
      month.getByRole("img", {
        name: "Cost per day. The highest: $1.10, on Thursday, January 14.",
      }),
    ).toBeDefined();
  });

  it("ranks the models, the one that cost the most first", async () => {
    open();
    const models = await section(EN["settings.costs.byModel"]);

    expect(models.getAllByText(/claude|azure/).map((name) => name.textContent)).toEqual([
      "claude-sonnet-5",
      "claude-haiku-4-5",
      "azure-4o",
    ]);
    expect(models.getByText("$1.10")).toBeDefined();
    expect(models.getByText(EN["settings.costs.unknown"])).toBeDefined();
  });

  it("opens the last day of requests, and the others when asked", async () => {
    const user = open();
    const requests = await section(EN["settings.costs.requestsSection"]);
    expect(requests.getByText(/azure-4o · level standard · 2,000 tokens · 1.8 s/)).toBeDefined();
    expect(requests.queryByText(/claude-sonnet-5/)).toBeNull();

    await user.click(requests.getByText("Thursday, January 14"));

    const sent = await requests.findByText(/claude-sonnet-5/);
    const row = within(sent.closest("li") ?? document.body);
    expect(row.getByText("Clean")).toBeDefined();
    expect(row.getByText(EN["settings.costs.terminal"])).toBeDefined();
    expect(row.getByText("$1.1000")).toBeDefined();
  });

  it("tells a refused request from one that was stopped and may be charged", async () => {
    const without = { ...REQUEST, inputTokens: undefined, outputTokens: undefined };
    open({
      readUsage: () =>
        Promise.resolve(
          usageOf([
            { ...without, outcome: "failed", costUsd: 0 },
            { ...without, outcome: "interrupted", costUsd: undefined },
          ]),
        ),
    });
    const requests = await section(EN["settings.costs.requestsSection"]);

    const [interrupted, failed] = requests.getAllByRole("listitem").map((row) => within(row));
    expect(interrupted?.getByText(EN["settings.costs.interrupted"])).toBeDefined();
    expect(interrupted?.getByText(EN["settings.costs.unknown"])).toBeDefined();
    expect(failed?.getByText(EN["settings.costs.failed"])).toBeDefined();
    expect(failed?.getByText("$0")).toBeDefined();

    // Nobody counted their tokens: it does not say « 0 tokens ».
    const models = await section(EN["settings.costs.byModel"]);
    expect(models.getByText(/· 2 requests, 1 of them of unknown cost, left out$/)).toBeDefined();
  });

  it("says of a day and of a model too that their amount leaves requests out", async () => {
    const unpriced = { ...REQUEST, outcome: "interrupted", costUsd: undefined } as const;
    open({ readUsage: () => Promise.resolve(usageOf([REQUEST, REQUEST, unpriced])) });
    const counted = "3 requests, 1 of them of unknown cost, left out";

    const requests = await section(EN["settings.costs.requestsSection"]);
    expect(requests.getByText(counted)).toBeDefined();
    const models = await section(EN["settings.costs.byModel"]);
    expect(models.getByText(new RegExp(`· ${counted} ·`))).toBeDefined();
  });

  it("goes from month to month, and reads again the one on screen", async () => {
    const readUsage = vi.fn((asked?: string) => {
      const month = asked ?? "2027-01";
      return Promise.resolve(usageOf([{ ...REQUEST, at: `${month}-02T08:00:00+01:00` }], month));
    });
    const user = open({ readUsage });
    await screen.findByRole("heading", { name: "January 2027" });
    expect(button(EN["settings.costs.nextMonth"]).disabled).toBe(true);

    await user.click(button(EN["settings.costs.previousMonth"]));
    await screen.findByRole("heading", { name: "December 2026" });
    expect(button(EN["settings.costs.previousMonth"]).disabled).toBe(true);

    await comeBack();
    expect(readUsage.mock.lastCall).toEqual(["2026-12"]);
  });

  it("reads a month again when it is asked again after a failure", async () => {
    const readUsage = vi.fn((asked?: string) =>
      Promise.resolve(usageOf(BUSY_MONTH, asked ?? "2027-01")),
    );
    const user = open({ readUsage });
    await screen.findByRole("heading", { name: "January 2027" });

    readUsage.mockRejectedValueOnce(new Error("EACCES: permission denied"));
    await user.click(button(EN["settings.costs.previousMonth"]));
    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { name: "January 2027" })).toBeDefined();

    await user.click(button(EN["settings.costs.previousMonth"]));
    await screen.findByRole("heading", { name: "December 2026" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can be turned off and erased even when nothing can be read", async () => {
    const clearUsage = vi.fn(() => Promise.resolve());
    const readUsage = vi.fn(() => Promise.resolve(usageOf([])));
    readUsage.mockRejectedValueOnce(new Error("EACCES: permission denied"));
    const user = open({ readUsage, clearUsage });

    await screen.findByRole("alert");
    expect(screen.getByRole("combobox", { name: EN["settings.costs.log"] })).toBeDefined();
    await user.click(button(EN["settings.costs.erase"]));
    await user.click(button(EN["settings.deleteForever"]));

    expect(clearUsage).toHaveBeenCalledOnce();
    expect(await screen.findByText("No request in January 2027.")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("has nothing to erase before the first request", async () => {
    open({ readUsage: () => Promise.resolve({ ...usageOf([]), months: ["2027-01"] }) });

    expect(await screen.findByText("No request in January 2027.")).toBeDefined();
    expect(screen.getByText(EN["settings.costs.first"])).toBeDefined();
    expect(screen.queryByRole("button", { name: EN["settings.costs.erase"] })).toBeNull();
    expect(screen.queryByRole("button", { name: EN["settings.costs.previousMonth"] })).toBeNull();
  });

  it("erases everything, once confirmed", async () => {
    const clearUsage = vi.fn(() => Promise.resolve());
    const user = open({ clearUsage });

    await user.click(await screen.findByRole("button", { name: EN["settings.costs.erase"] }));
    await user.click(button(EN["settings.cancel"]));
    await user.click(button(EN["settings.costs.erase"]));
    expect(screen.getByText(EN["settings.costs.confirmErase"])).toBeDefined();
    expect(clearUsage).not.toHaveBeenCalled();

    await user.click(button(EN["settings.deleteForever"]));
    expect(clearUsage).toHaveBeenCalledOnce();
    expect(button(EN["settings.costs.erase"])).toBeDefined();
  });

  it("says that the log is off, and still shows what it kept", async () => {
    open({
      readConfig: () => Promise.resolve({ ...DEFAULT_CONFIG, usageLog: false } as SafeConfig),
    });

    expect(await screen.findByText(EN["settings.costs.off"])).toBeDefined();
    expect(screen.getByText("$1.52")).toBeDefined();
  });

  it("says what went wrong, and keeps the month on screen", async () => {
    const readUsage = vi.fn(() => Promise.resolve(usageOf(BUSY_MONTH)));
    open({ readUsage });
    await screen.findByText("$1.52");

    readUsage.mockRejectedValueOnce(new Error("EACCES: permission denied"));
    await comeBack();
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("EACCES");
    });
    expect(screen.getByText("$1.52")).toBeDefined();
  });
});
