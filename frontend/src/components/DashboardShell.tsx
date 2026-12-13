import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { NavLink, useLocation } from "react-router-dom";
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  ExternalLink,
  Layers,
  LogOut,
  Menu,
  Power,
  Radio,
  Sliders,
  Swords,
  User,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { AssetImage } from "./AssetImage";
import { CRISP_EASE, TACTILE_SPRING, TactileButton } from "./MotionPrimitives";
import { PreferencesToggle } from "./PreferencesToggle";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";

interface DashboardShellProps {
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function DashboardShell({
  title,
  subtitle,
  headerActions,
  children,
}: DashboardShellProps) {
  const {
    token,
    profile,
    isStreamer,
    sessions,
    sessionId,
    setSessionId,
    wsStatus,
    ingestorStatus,
    ingestorBusy,
    handleToggleIngestor,
    showToast,
    requestLogout,
  } = useDashboard();
  const { t, langSwitching } = usePreferences();
  const location = useLocation();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!token) return null;

  const publicUrlPath = profile?.streamer_slug ? `/q/${profile.streamer_slug}` : null;
  const overlayUrlPath = profile?.overlay_token ? `/overlay/${profile.overlay_token}` : null;
  const isIngestorActive =
    ingestorStatus?.status === "CONNECTED" || ingestorStatus?.status === "CONNECTING";

  function copyLink(path: string, label: string) {
    const url = `${window.location.origin}${path}`;
    void navigator.clipboard.writeText(url);
    showToast("ok", t("common.linkCopied", { label }));
  }

  const navItems = [
    { to: "/dashboard", label: t("nav.liveArena"), icon: Swords, end: true, streamerOnly: false },
    { to: "/dashboard/analytics", label: t("nav.analytics"), icon: BarChart3, end: false, streamerOnly: false },
    { to: "/dashboard/sessions", label: t("nav.sessions"), icon: Layers, end: false, streamerOnly: false },
    { to: "/dashboard/logs", label: t("nav.logs"), icon: Activity, end: false, streamerOnly: true },
    { to: "/dashboard/settings", label: t("nav.settings"), icon: Sliders, end: false, streamerOnly: true },
  ].filter((item) => !item.streamerOnly || isStreamer);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-3">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] text-amber-600 dark:text-amber-400">
              <AssetImage
                src="/assets/brand-logo.png"
                alt="Mabar VIP"
                className="h-full w-full object-cover"
                fallback={<Crown className="h-4 w-4" />}
              />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                  MABAR VIP
                </p>
                <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t("nav.brandSubtitle")}
                </p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label={t("common.close")}
            className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `relative flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors ${
                    isActive
                      ? "text-slate-950"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white"
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId="sidebar-nav-active"
                        transition={TACTILE_SPRING}
                        className="absolute inset-0 rounded-lg bg-amber-500 shadow-xs"
                      />
                    )}
                    <Icon className="relative z-10 h-4 w-4 shrink-0" />
                    {!sidebarCollapsed && <span className="relative z-10">{item.label}</span>}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {!sidebarCollapsed && (publicUrlPath || overlayUrlPath) && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3 space-y-2">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t("nav.quickLinks")}
            </p>
            {publicUrlPath && (
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <a
                  href={publicUrlPath}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate font-mono text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-400 inline-flex items-center gap-1"
                >
                  {publicUrlPath} <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => copyLink(publicUrlPath, t("nav.publicLink"))}
                  className="rounded bg-slate-200 dark:bg-slate-800 p-1 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700"
                  title={t("common.copy")}
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            )}
            {overlayUrlPath && (
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <a
                  href={overlayUrlPath}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate font-mono text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-400 inline-flex items-center gap-1"
                >
                  {t("nav.overlayLink")} <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => copyLink(overlayUrlPath, t("nav.overlayLink"))}
                  className="rounded bg-slate-200 dark:bg-slate-800 p-1 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700"
                  title={t("common.copy")}
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
            <AssetImage
              src="/assets/streamer-avatar.png"
              alt={profile?.display_name ?? "Streamer"}
              className="h-full w-full object-cover"
              fallback={<User className="h-4 w-4" />}
            />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                {profile?.display_name || profile?.username}
              </p>
              <p className="truncate text-[10px] font-mono text-slate-500 dark:text-slate-400">
                @{profile?.username} · {profile?.role}
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={requestLogout}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-300"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          {!sidebarCollapsed && <span>{t("common.logout")}</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="desk-surface min-h-screen flex">
      <aside
        className={`hidden lg:block sticky top-0 h-screen shrink-0 overflow-y-auto border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1322] transition-all duration-150 ${
          sidebarCollapsed ? "w-[72px]" : "w-60"
        }`}
      >
        {sidebarContent}
      </aside>

      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.22, ease: CRISP_EASE }}
              className="relative z-10 h-full w-68 max-w-[85vw] overflow-y-auto border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1322]"
            >
              {sidebarContent}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F19]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#121826] text-slate-700 dark:text-slate-200"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                  {title}
                </h1>
                {subtitle && (
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {headerActions}

              {sessions.length > 0 && (
                <select
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  aria-label={t("nav.selectSession")}
                  className="max-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-amber-500 focus:outline-none"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      [{s.status}] {s.title}
                    </option>
                  ))}
                </select>
              )}

              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold ${
                  wsStatus === "connected"
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : wsStatus === "connecting"
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {wsStatus === "connected" ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                WS
              </span>

              {isStreamer && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#121826] p-0.5">
                  <span
                    title={ingestorStatus?.message ?? "TikTok Live Ingestor"}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold ${
                      ingestorStatus?.status === "CONNECTED"
                        ? "text-emerald-700 dark:text-emerald-300"
                        : ingestorStatus?.status === "CONNECTING"
                          ? "text-amber-700 dark:text-amber-300"
                          : ingestorStatus?.status === "DEGRADED"
                            ? "text-rose-700 dark:text-rose-300"
                            : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    {ingestorStatus?.status ?? "STOPPED"}
                  </span>
                  <TactileButton
                    type="button"
                    disabled={ingestorBusy}
                    onClick={() => void handleToggleIngestor()}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                      isIngestorActive
                        ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 hover:bg-rose-500/25"
                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    {ingestorBusy
                      ? "..."
                      : isIngestorActive
                        ? t("nav.disconnect")
                        : t("nav.connect")}
                  </TactileButton>
                </div>
              )}

              <PreferencesToggle />
            </div>
          </div>
        </header>

        <motion.main
          key={location.pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: langSwitching ? 0.76 : 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6"
        >
          {children}
        </motion.main>
      </div>
    </div>
  );
}
