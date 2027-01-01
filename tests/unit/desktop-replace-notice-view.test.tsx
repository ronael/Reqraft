// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReplaceNoticeApp } from "@/apps/desktop/renderer/replace-notice/ReplaceNoticeApp.js";
import { TranslationProvider } from "@/apps/desktop/renderer/shared/i18n.js";
import type {
  DesktopPlatform,
  ReplaceNoticePayload,
  RequigamiBridge,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_FR as FR } from "@/i18n/desktop/fr.js";

/**
 * Le bandeau du remplacement, rendu pour de vrai avec les phrases françaises.
 *
 * Le processus principal pousse les phases ; ce qui est vérifié ici est ce que
 * la pastille montre à chacune, et qu'elle garde son contenu pendant le fondu
 * de sortie au lieu de se vider en s'effaçant.
 */

afterEach(cleanup);

async function mount(platform: DesktopPlatform = "darwin"): Promise<{
  push(payload: ReplaceNoticePayload): void;
  pill(): HTMLElement;
}> {
  let listener: ((payload: ReplaceNoticePayload) => void) | null = null;
  const bridge: Pick<RequigamiBridge, "platform" | "readLocale" | "onReplaceNotice"> = {
    platform,
    readLocale: () => Promise.resolve({ locale: "fr", messages: FR }),
    onReplaceNotice: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  window.requigami = bridge as RequigamiBridge;
  render(
    <TranslationProvider>
      <ReplaceNoticeApp />
    </TranslationProvider>,
  );
  // Les libellés arrivent par le pont, comme dans l'application.
  await act(async () => {
    await Promise.resolve();
  });
  return {
    push: (payload) => {
      act(() => {
        listener?.(payload);
      });
    },
    pill: () => screen.getByRole("status"),
  };
}

describe("le bandeau du remplacement", () => {
  it("annonce le collage, puis confirme avec le nom de l'application et l'annulation", async () => {
    const notice = await mount();
    expect(notice.pill().dataset.visible).toBe("false");

    notice.push({ phase: "pending" });
    expect(notice.pill().dataset.visible).toBe("true");
    expect(notice.pill().textContent).toBe("Remplacement…");

    notice.push({ phase: "done", app: "Notes", confirmed: true, terminal: false });
    expect(notice.pill().dataset.tone).toBe("success");
    expect(notice.pill().textContent).toBe("Remplacé dans Notes·⌘Z pour annuler");
  });

  it("dit « Collé » quand l'application ne laisse pas voir que le texte a changé", async () => {
    // Claude ou Discord : « Remplacé » s'affichait même quand rien n'avait bougé.
    const notice = await mount();

    notice.push({ phase: "pending" });
    notice.push({ phase: "done", app: "Claude", confirmed: false, terminal: false });

    expect(notice.pill().textContent).toBe("Collé dans Claude·⌘Z pour annuler");
  });

  it("ne propose pas d'annuler dans un terminal, où Ctrl+Z suspend le programme", async () => {
    const notice = await mount("win32");

    notice.push({ phase: "pending" });
    notice.push({ phase: "done", app: "WindowsTerminal", confirmed: false, terminal: true });

    expect(notice.pill().textContent).toBe("Collé dans WindowsTerminal");
  });

  it("garde son texte pendant le fondu de sortie", async () => {
    const notice = await mount();
    notice.push({ phase: "pending" });
    notice.push({ phase: "done", app: null, confirmed: true, terminal: false });

    notice.push({ phase: "leaving" });

    expect(notice.pill().dataset.visible).toBe("false");
    expect(notice.pill().textContent).toBe("Texte remplacé·⌘Z pour annuler");
  });

  it("donne le raccourci d'annulation de Windows", async () => {
    const notice = await mount("win32");
    notice.push({ phase: "pending" });
    notice.push({ phase: "done", app: "Code", confirmed: false, terminal: false });

    expect(notice.pill().textContent).toContain("Ctrl+Z pour annuler");
  });

  it("n'anime la largeur que d'une phase visible à la suivante", async () => {
    const notice = await mount();

    notice.push({ phase: "pending" });
    expect(notice.pill().dataset.morph).toBe("false");

    notice.push({ phase: "done", app: "Notes", confirmed: true, terminal: false });
    expect(notice.pill().dataset.morph).toBe("true");
  });
});
