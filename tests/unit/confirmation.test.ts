import { describe, expect, it } from "vitest";
import { readYesOrNo } from "@/apps/cli/commands/confirmation.js";
import { createTranslator } from "@/i18n/translate.js";

describe("answering a question of the terminal", () => {
  it.each(["y", "yes", "o", "oui", " Oui ", "YES"])("takes %j for a yes", (answer) => {
    expect(readYesOrNo(answer)).toBe(true);
  });

  it.each(["n", "no", "non", " NON"])("takes %j for a no", (answer) => {
    expect(readYesOrNo(answer)).toBe(false);
  });

  it.each(["", "  ", "ok", "yess", "0"])("decides nothing from %j", (answer) => {
    expect(readYesOrNo(answer)).toBeUndefined();
  });

  it.each(["fr", "en"] as const)("only shows answers that count, in %s", (locale) => {
    const t = createTranslator(locale);
    const [yes, no] = t("init.yesByDefault").split("/");

    expect(readYesOrNo(yes ?? "")).toBe(true);
    expect(readYesOrNo(no ?? "")).toBe(false);
    expect(t("init.noByDefault").toLowerCase()).toBe(t("init.yesByDefault").toLowerCase());
    expect(t("alias.confirmApply")).toContain(`(${t("init.noByDefault")})`);
    expect(t("alias.confirmRemove")).toContain(`(${t("init.noByDefault")})`);
    expect(t("profiles.remove.confirm", { id: "mien" })).toContain(`(${t("init.noByDefault")})`);
  });
});
