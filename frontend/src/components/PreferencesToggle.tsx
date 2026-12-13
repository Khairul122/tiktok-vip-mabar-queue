import { useId } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Moon, Sun } from "lucide-react";
import { usePreferences } from "../context/PreferencesContext";

export function PreferencesToggle() {
  const { theme, toggleTheme, lang, setLang, t } = usePreferences();
  const groupId = useId();

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      {/* Segmented ID | EN with framer-motion spring layoutId */}
      <LayoutGroup id={groupId}>
        <div
          role="group"
          aria-label="Language switcher"
          className="relative inline-grid h-8 grid-cols-2 items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] p-0.5"
        >
          {(["id", "en"] as const).map((code) => {
            const active = lang === code;
            return (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-pressed={active}
                className={`relative z-10 min-w-[30px] px-2 py-1 text-[11px] font-bold uppercase transition-colors duration-150 ${
                  active
                    ? "text-slate-950"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="lang-pill"
                    transition={{ type: "spring", stiffness: 520, damping: 36 }}
                    className="absolute inset-0 -z-10 rounded-md bg-amber-500"
                  />
                )}
                {code}
              </button>
            );
          })}
        </div>
      </LayoutGroup>

      {/* Sun <-> Moon animated toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        title={theme === "dark" ? t("common.themeLight") : t("common.themeDark")}
        aria-label={theme === "dark" ? t("common.themeLight") : t("common.themeDark")}
        className="relative inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <AnimatePresence mode="wait" initial={false}>
          {theme === "dark" ? (
            <motion.span
              key="sun"
              initial={{ opacity: 0, rotate: -45, scale: 0.75 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 45, scale: 0.75 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="inline-flex items-center justify-center"
            >
              <Sun className="h-4 w-4 text-amber-400" />
            </motion.span>
          ) : (
            <motion.span
              key="moon"
              initial={{ opacity: 0, rotate: 45, scale: 0.75 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: -45, scale: 0.75 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="inline-flex items-center justify-center"
            >
              <Moon className="h-4 w-4 text-slate-700" />
            </motion.span>
          )}
        </AnimatePresence>
      </button>
    </div>
  );
}
