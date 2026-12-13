import { Moon, Sun } from "lucide-react";
import { usePreferences } from "../context/PreferencesContext";

export function PreferencesToggle() {
  const { theme, toggleTheme, lang, setLang, t } = usePreferences();

  return (
    <div className="inline-flex items-center gap-1.5">
      {/* Segmented ID | EN with sliding pill */}
      <div
        role="group"
        aria-label="Language switcher"
        className="relative inline-grid h-8 grid-cols-2 items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] p-0.5"
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-amber-500 transition-transform duration-200 ease-out motion-reduce:transition-none ${
            lang === "en" ? "translate-x-full" : "translate-x-0"
          }`}
        />
        <button
          type="button"
          onClick={() => setLang("id")}
          aria-pressed={lang === "id"}
          className={`relative z-10 px-2 py-1 text-[11px] font-bold transition-colors duration-150 ${
            lang === "id"
              ? "text-slate-950"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          ID
        </button>
        <button
          type="button"
          onClick={() => setLang("en")}
          aria-pressed={lang === "en"}
          className={`relative z-10 px-2 py-1 text-[11px] font-bold transition-colors duration-150 ${
            lang === "en"
              ? "text-slate-950"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          }`}
        >
          EN
        </button>
      </div>

      {/* Sun <-> Moon animated toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        title={theme === "dark" ? t("common.themeLight") : t("common.themeDark")}
        aria-label={theme === "dark" ? t("common.themeLight") : t("common.themeDark")}
        className="relative inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <Sun
          className={`absolute h-4 w-4 text-amber-400 transition-all duration-300 ease-out motion-reduce:transition-none ${
            theme === "dark"
              ? "rotate-0 scale-100 opacity-100"
              : "-rotate-90 scale-0 opacity-0"
          }`}
        />
        <Moon
          className={`absolute h-4 w-4 text-slate-700 transition-all duration-300 ease-out motion-reduce:transition-none ${
            theme === "light"
              ? "rotate-0 scale-100 opacity-100"
              : "rotate-90 scale-0 opacity-0"
          }`}
        />
      </button>
    </div>
  );
}
