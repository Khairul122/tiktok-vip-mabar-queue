import { Link } from "react-router-dom";
import { Layers } from "lucide-react";
import { DashboardShell } from "../components/DashboardShell";
import { TelemetryCharts } from "../components/TelemetryCharts";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";

export function AnalyticsPage() {
  const { snapshot, loadingQueue } = useDashboard();
  const { t } = usePreferences();

  return (
    <DashboardShell
      title={t("analytics.title")}
      subtitle={
        snapshot
          ? t("analytics.subtitleActive", { title: snapshot.session.title })
          : t("analytics.subtitleEmpty")
      }
    >
      {!snapshot ? (
        <div className="desk-panel rounded-xl p-8 text-center space-y-3">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {loadingQueue ? t("analytics.loading") : t("analytics.emptyTitle")}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t("analytics.emptyDesc")}</p>
          <Link
            to="/dashboard/sessions"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
          >
            <Layers className="h-4 w-4" />
            {t("analytics.openSessions")}
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="desk-panel rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("analytics.kpiInMatch")}
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {snapshot.in_match.length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t("analytics.kpiPartyCap", { count: snapshot.session.party_size })}
              </p>
            </div>
            <div className="desk-panel rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("analytics.kpiCalled")}
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400">
                {snapshot.called.length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t("analytics.kpiAfkLimit", { sec: snapshot.session.afk_timeout_sec })}
              </p>
            </div>
            <div className="desk-panel rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("analytics.kpiQueued")}
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {snapshot.queued.length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                VIP {snapshot.queued.filter((q) => q.tier === "VIP").length} · Reg{" "}
                {snapshot.queued.filter((q) => q.tier !== "VIP").length}
              </p>
            </div>
            <div className="desk-panel rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t("analytics.kpiHoldClaim")}
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {snapshot.on_hold.length + snapshot.waiting_claim.length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Hold {snapshot.on_hold.length} · Claim {snapshot.waiting_claim.length}
              </p>
            </div>
          </div>

          <TelemetryCharts snapshot={snapshot} />
        </div>
      )}
    </DashboardShell>
  );
}
