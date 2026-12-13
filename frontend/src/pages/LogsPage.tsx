import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { DashboardShell } from "../components/DashboardShell";
import { CRISP_EASE, SegmentedTabs, TactileButton } from "../components/MotionPrimitives";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError } from "../lib/apiClient";
import type { IntegrationsResponse, RawIngestionEventView } from "../types/api";

export function LogsPage() {
  const { isStreamer, ingestorStatus, showToast } = useDashboard();
  const { t, lang } = usePreferences();
  const [logs, setLogs] = useState<RawIngestionEventView[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const loadLogs = useCallback(async () => {
    if (!isStreamer) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [logList, integ] = await Promise.all([
        api.listIngestionLogs(),
        api.getIntegrations(),
      ]);
      setLogs(logList);
      setIntegrations(integ);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to load logs");
    } finally {
      setLoading(false);
    }
  }, [isStreamer, showToast]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (sourceFilter !== "ALL" && l.source !== sourceFilter) return false;
      if (statusFilter !== "ALL" && l.processed_status !== statusFilter) return false;
      return true;
    });
  }, [logs, sourceFilter, statusFilter]);

  const sources = useMemo(() => {
    const set = new Set(logs.map((l) => l.source));
    return ["ALL", ...Array.from(set)];
  }, [logs]);

  return (
    <DashboardShell
      title={t("logs.title")}
      subtitle={t("logs.subtitle")}
      headerActions={
        isStreamer ? (
          <TactileButton
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("common.refresh")}
          </TactileButton>
        ) : undefined
      }
    >
      {!isStreamer ? (
        <div className="desk-panel rounded-xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {t("logs.streamerOnly")}
        </div>
      ) : (
        <div className="space-y-5">
          <section className="desk-panel rounded-xl p-4 grid gap-3 sm:grid-cols-3 text-xs">
            <div>
              <p className="text-slate-500 dark:text-slate-400">{t("logs.ingestorStatus")}</p>
              <p className="mt-1 font-mono font-bold text-slate-900 dark:text-white">
                {ingestorStatus?.status ?? integrations?.ingestor_status ?? "STOPPED"}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">{t("logs.lastHeartbeat")}</p>
              <p className="mt-1 font-mono text-slate-700 dark:text-slate-200">
                {integrations?.ingestor_last_heartbeat_at
                  ? new Date(integrations.ingestor_last_heartbeat_at).toLocaleString(
                      lang === "en" ? "en-US" : "id-ID"
                    )
                  : "-"}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">{t("logs.lastError")}</p>
              <p className="mt-1 font-mono text-rose-600 dark:text-rose-300 truncate">
                {ingestorStatus?.message || integrations?.ingestor_last_error || t("logs.noError")}
              </p>
            </div>
          </section>

          <section className="desk-panel rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {t("logs.eventsTitle", { count: filteredLogs.length })}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  {sources.map((s) => (
                    <option key={s} value={s}>
                      Source: {s}
                    </option>
                  ))}
                </select>
                <SegmentedTabs
                  layoutId="logs-status-filter"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  items={[
                    { id: "ALL", label: "ALL" },
                    { id: "PROCESSED", label: "PROCESSED" },
                    { id: "IGNORED", label: "IGNORED" },
                    { id: "FAILED", label: "FAILED" },
                  ]}
                />
              </div>
            </div>

            {loading ? (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t("logs.loading")}
              </p>
            ) : filteredLogs.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t("logs.empty")}
              </p>
            ) : (
              <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
                <AnimatePresence initial={false}>
                  {filteredLogs.map((log) => (
                    <motion.div
                      layout
                      key={log.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16, ease: CRISP_EASE }}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-200 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                            {log.source}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              log.processed_status === "PROCESSED"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : log.processed_status === "FAILED"
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                  : "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                            }`}
                          >
                            {log.processed_status}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">
                          {new Date(log.received_at).toLocaleString(
                            lang === "en" ? "en-US" : "id-ID"
                          )}
                        </span>
                      </div>
                      {log.error_message && (
                        <p className="mb-1 text-[11px] text-rose-600 dark:text-rose-300">
                          {log.error_message}
                        </p>
                      )}
                      <p className="break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {log.payload_json}
                      </p>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </section>
        </div>
      )}
    </DashboardShell>
  );
}
