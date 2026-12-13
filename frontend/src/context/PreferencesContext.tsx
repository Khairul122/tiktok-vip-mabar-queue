import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { translations, type Lang, type TranslationKey } from "../i18n/translations";

export type Theme = "dark" | "light";

const THEME_STORAGE_KEY = "mabar_ui_theme";
const LANG_STORAGE_KEY = "mabar_ui_lang";

interface PreferencesContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  lang: Lang;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  langSwitching: boolean;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function readInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === "en" ? "en" : "id";
  } catch {
    return "id";
  }
}

function applyThemeToDom(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.classList.remove("dark", "light");
  root.classList.add(theme);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readInitialTheme);
  const [lang, setLangState] = useState<Lang>(readInitialLang);
  const [langSwitching, setLangSwitching] = useState(false);

  const themeTimerRef = useRef<number | null>(null);
  const langTimerRef = useRef<number | null>(null);

  useEffect(() => {
    applyThemeToDom(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute("lang", lang);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    return () => {
      if (themeTimerRef.current !== null) window.clearTimeout(themeTimerRef.current);
      if (langTimerRef.current !== null) window.clearTimeout(langTimerRef.current);
    };
  }, []);

  const applyThemeWithTransition = useCallback((computeNext: (prev: Theme) => Theme) => {
    const reduced = prefersReducedMotion();
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    };

    if (!reduced && typeof doc.startViewTransition === "function") {
      doc.startViewTransition(() => {
        flushSync(() => {
          setThemeState((prev) => {
            const next = computeNext(prev);
            applyThemeToDom(next);
            return next;
          });
        });
      });
      return;
    }

    if (!reduced) {
      document.documentElement.classList.add("theme-transitioning");
      if (themeTimerRef.current !== null) window.clearTimeout(themeTimerRef.current);
      themeTimerRef.current = window.setTimeout(() => {
        document.documentElement.classList.remove("theme-transitioning");
      }, 320);
    }

    setThemeState(computeNext);
  }, []);

  const setTheme = useCallback(
    (next: Theme) => applyThemeWithTransition(() => next),
    [applyThemeWithTransition]
  );

  const toggleTheme = useCallback(
    () => applyThemeWithTransition((prev) => (prev === "dark" ? "light" : "dark")),
    [applyThemeWithTransition]
  );

  const triggerLangAnimation = useCallback(() => {
    if (prefersReducedMotion()) return;
    setLangSwitching(false);
    if (langTimerRef.current !== null) window.clearTimeout(langTimerRef.current);
    window.requestAnimationFrame(() => {
      setLangSwitching(true);
      langTimerRef.current = window.setTimeout(() => {
        setLangSwitching(false);
      }, 200);
    });
  }, []);

  const setLang = useCallback(
    (next: Lang) => {
      triggerLangAnimation();
      setLangState(next);
    },
    [triggerLangAnimation]
  );

  const toggleLang = useCallback(() => {
    triggerLangAnimation();
    setLangState((prev) => (prev === "id" ? "en" : "id"));
  }, [triggerLangAnimation]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>): string => {
      const dict = translations[lang] ?? translations.id;
      let text: string = dict[key] ?? translations.id[key] ?? key;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
        }
      }
      return text;
    },
    [lang]
  );

  return (
    <PreferencesContext.Provider
      value={{ theme, setTheme, toggleTheme, lang, setLang, toggleLang, langSwitching, t }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error("usePreferences must be used within PreferencesProvider");
  }
  return ctx;
}
