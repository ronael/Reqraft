import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";
import { formatMessage, type Translate } from "@/i18n/desktop/format.js";
import { platformWords } from "./platform-words.js";

/**
 * Les libellés de l'interface, disponibles partout sans les faire descendre.
 *
 * Le traducteur traversait l'arbre en props : cinq surfaces et une vingtaine
 * de sous-composants plus loin, chaque nouvel écran demandait de rebrancher la
 * chaîne entière, et un oubli n'apparaissait qu'à l'écran. Un contexte
 * supprime ce câblage.
 *
 * Les libellés viennent du processus principal, jamais des catalogues
 * embarqués : la résolution de langue est celle du CLI, et la dupliquer ferait
 * diverger les deux surfaces.
 */
export type { Translate };

export type UiLocale = "en" | "fr";

/** Rend la clé tant que les libellés ne sont pas là : visible, et inoffensif. */
const renderKey: Translate = (key, params) => formatMessage(key, params);

const TranslateContext = createContext<Translate>(renderKey);

/**
 * La langue affichée, et de quoi en montrer une autre.
 *
 * `previewLocale` ne change que cette fenêtre, pour voir ce qu'on choisit. Le
 * reste suit quand le choix est enregistré : à la fin de la configuration, le
 * processus principal change de langue et prévient chaque fenêtre
 * (`locale:changed`) ; dans les Réglages, l'application se relance.
 */
export interface LocaleControls {
  locale: UiLocale | null;
  previewLocale: (locale: UiLocale) => void;
}

const LocaleContext = createContext<LocaleControls>({
  locale: null,
  previewLocale: () => undefined,
});

interface TranslationProviderProps {
  /** Tells when to read the labels again: `onLocaleChanged` of the bridge. */
  onLocaleChanged?: RequigamiBridge["onLocaleChanged"];
  children: React.ReactNode;
}

export function TranslationProvider({
  onLocaleChanged,
  children,
}: Readonly<TranslationProviderProps>): React.JSX.Element {
  const [messages, setMessages] = useState<Record<string, string> | null>(null);
  const [locale, setLocale] = useState<UiLocale | null>(null);

  const readLabels = useCallback(() => {
    window.requigami
      .readLocale()
      .then((response) => {
        setLocale(response.locale);
        setMessages(response.messages);
        // Le document annonce sa langue : la césure, la sélection vocale et la
        // ponctuation du navigateur en dépendent, et le gabarit est figé à
        // l'anglais.
        document.documentElement.lang = response.locale;
      })
      .catch(() => {
        // Des libellés déjà là valent mieux que des clés.
        setMessages((current) => current ?? {});
      });
  }, []);

  useEffect(() => {
    readLabels();
    return onLocaleChanged?.(readLabels);
  }, [onLocaleChanged, readLabels]);

  const previewLocale = useCallback((next: UiLocale) => {
    // La langue choisie est affichée tout de suite, mais les libellés
    // continuent de venir du processus principal : un catalogue embarqué ici
    // finirait par diverger de celui que le reste de l'application utilise.
    setLocale(next);
    window.requigami
      .readLocale(next)
      .then((response) => {
        setMessages(response.messages);
        document.documentElement.lang = next;
      })
      .catch(() => undefined);
  }, []);

  const platform = window.requigami.platform;
  const translate = useMemo<Translate>(() => {
    const words = platformWords(platform, messages);
    return (key, params) => formatMessage(messages?.[key] ?? key, { ...words, ...params });
  }, [messages, platform]);

  const controls = useMemo<LocaleControls>(
    () => ({ locale, previewLocale }),
    [locale, previewLocale],
  );

  return (
    <LocaleContext.Provider value={controls}>
      <TranslateContext.Provider value={translate}>{children}</TranslateContext.Provider>
    </LocaleContext.Provider>
  );
}

export function useT(): Translate {
  return useContext(TranslateContext);
}

export function useLocale(): LocaleControls {
  return useContext(LocaleContext);
}

/**
 * The title of this window, in the taskbar and Alt+Tab.
 *
 * Electron gives a window the title of its page, and they all load the same one:
 * the title set at its creation is replaced. The page gives it back, in the
 * language it shows. Without labels it keeps its own, rather than a key.
 */
export function useWindowTitle(key: string): void {
  const t = useT();
  const { locale } = useLocale();
  useEffect(() => {
    if (locale !== null) document.title = t(key);
  }, [key, locale, t]);
}
