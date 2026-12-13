import { useMemo, useState } from "react";
import { usePreferences } from "../context/PreferencesContext";
import type { QueueSnapshot } from "../types/api";

interface TelemetryChartsProps {
  snapshot: QueueSnapshot;
}

export function TelemetryCharts({ snapshot }: TelemetryChartsProps) {
  const { t, theme } = usePreferences();
  const [hoveredSlice, setHoveredSlice] = useState<string | null>(null);
  const [barFilter, setBarFilter] = useState<"ALL" | "VIP" | "REGULAR">("ALL");
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);

  const allEntries = useMemo(
    () => [
      ...snapshot.in_match,
      ...snapshot.called,
      ...snapshot.queued,
      ...snapshot.on_hold,
      ...snapshot.waiting_claim,
    ],
    [snapshot]
  );

  const vipCount = useMemo(
    () => allEntries.filter((e) => e.tier === "VIP").length,
    [allEntries]
  );
  const regCount = useMemo(
    () => allEntries.filter((e) => e.tier !== "VIP").length,
    [allEntries]
  );

  const segments = useMemo(() => {
    const items = [
      { key: "in_match", label: t("chart.labelInMatch"), count: snapshot.in_match.length, color: "#10B981" },
      { key: "called", label: t("chart.labelCalled"), count: snapshot.called.length, color: "#F59E0B" },
      { key: "queued", label: t("chart.labelQueued"), count: snapshot.queued.length, color: "#64748B" },
      { key: "on_hold", label: t("chart.labelHold"), count: snapshot.on_hold.length, color: "#94A3B8" },
      {
        key: "waiting_claim",
        label: t("chart.labelClaim"),
        count: snapshot.waiting_claim.length,
        color: "#F43F5E",
      },
    ];
    const total = items.reduce((acc, s) => acc + s.count, 0);
    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    return {
      total,
      circumference,
      radius,
      items: items.map((item) => {
        const ratio = total > 0 ? item.count / total : 0;
        const dash = ratio * circumference;
        const seg = {
          ...item,
          pct: total > 0 ? Math.round(ratio * 100) : 0,
          dash,
          offset,
        };
        offset += dash;
        return seg;
      }),
    };
  }, [snapshot, t]);

  const barBuckets = useMemo(() => {
    const stages = [
      {
        key: "IN_MATCH",
        label: t("chart.stageMatch"),
        vip: snapshot.in_match.filter((e) => e.tier === "VIP").length,
        reg: snapshot.in_match.filter((e) => e.tier !== "VIP").length,
      },
      {
        key: "CALLED",
        label: t("chart.stageCalled"),
        vip: snapshot.called.filter((e) => e.tier === "VIP").length,
        reg: snapshot.called.filter((e) => e.tier !== "VIP").length,
      },
      {
        key: "QUEUED",
        label: t("chart.stageQueued"),
        vip: snapshot.queued.filter((e) => e.tier === "VIP").length,
        reg: snapshot.queued.filter((e) => e.tier !== "VIP").length,
      },
      {
        key: "HOLD",
        label: t("chart.stageHold"),
        vip: snapshot.on_hold.filter((e) => e.tier === "VIP").length,
        reg: snapshot.on_hold.filter((e) => e.tier !== "VIP").length,
      },
      {
        key: "CLAIM",
        label: t("chart.stageClaim"),
        vip: snapshot.waiting_claim.filter((e) => e.tier === "VIP").length,
        reg: snapshot.waiting_claim.filter((e) => e.tier !== "VIP").length,
      },
    ];

    const maxVal = Math.max(
      1,
      ...stages.map((s) =>
        barFilter === "ALL" ? Math.max(s.vip, s.reg) : barFilter === "VIP" ? s.vip : s.reg
      )
    );

    return { stages, maxVal };
  }, [snapshot, barFilter, t]);

  const activeSeg = segments.items.find((s) => s.key === hoveredSlice);
  const trackColor = theme === "light" ? "#E2E8F0" : "#1E293B";

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Donut */}
      <div className="desk-panel rounded-xl p-5">
        <div className="mb-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t("chart.donutTitle")}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t("chart.donutSubtitle", { total: segments.total, vip: vipCount, reg: regCount })}
          </p>
        </div>

        <div className="flex flex-col items-center gap-5 sm:flex-row">
          <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
            <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
              <circle
                cx="70"
                cy="70"
                r={segments.radius}
                fill="none"
                stroke={trackColor}
                strokeWidth="16"
              />
              {segments.total > 0 &&
                segments.items.map((seg) =>
                  seg.count > 0 ? (
                    <circle
                      key={seg.key}
                      cx="70"
                      cy="70"
                      r={segments.radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={hoveredSlice === seg.key ? "20" : "16"}
                      strokeDasharray={`${seg.dash} ${segments.circumference}`}
                      strokeDashoffset={-seg.offset}
                      className="cursor-pointer transition-all duration-150"
                      onMouseEnter={() => setHoveredSlice(seg.key)}
                      onMouseLeave={() => setHoveredSlice(null)}
                    />
                  ) : null
                )}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-mono text-xl font-bold text-slate-900 dark:text-white">
                {activeSeg ? activeSeg.count : segments.total}
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {activeSeg ? activeSeg.label : "Total"}
              </span>
            </div>
          </div>

          <div className="grid w-full flex-1 gap-1.5">
            {segments.items.map((seg) => (
              <div
                key={seg.key}
                onMouseEnter={() => setHoveredSlice(seg.key)}
                onMouseLeave={() => setHoveredSlice(null)}
                className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-1.5 text-xs transition ${
                  hoveredSlice === seg.key
                    ? "border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/70"
                    : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1322]"
                }`}
              >
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: seg.color }}
                  />
                  {seg.label}
                </span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {seg.count}{" "}
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    ({seg.pct}%)
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bar */}
      <div className="desk-panel rounded-xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t("chart.barTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t("chart.barSubtitle", {
                ratio: snapshot.session.vip_to_regular_ratio,
                party: snapshot.session.party_size,
              })}
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B0F19] p-0.5 text-[11px]">
            {(["ALL", "VIP", "REGULAR"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setBarFilter(tab)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  barFilter === tab
                    ? "bg-amber-500 text-slate-950"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {tab === "ALL" ? t("common.all") : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="relative grid h-40 grid-cols-5 items-end gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1322] px-4 pt-6 pb-3">
          {barBuckets.stages.map((st) => {
            const vipH = Math.max(6, Math.round((st.vip / barBuckets.maxVal) * 100));
            const regH = Math.max(6, Math.round((st.reg / barBuckets.maxVal) * 100));
            const isHovered = hoveredBar === st.key;

            return (
              <div
                key={st.key}
                onMouseEnter={() => setHoveredBar(st.key)}
                onMouseLeave={() => setHoveredBar(null)}
                className="relative flex h-full flex-col items-center justify-end gap-1.5"
              >
                {isHovered && (
                  <div className="pointer-events-none absolute -top-4 z-10 whitespace-nowrap rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] px-2 py-0.5 text-[10px] font-semibold text-slate-900 dark:text-white shadow">
                    VIP {st.vip} · Reg {st.reg}
                  </div>
                )}
                <div className="flex h-full w-full items-end justify-center gap-1.5">
                  {barFilter !== "REGULAR" && (
                    <div
                      style={{ height: `${st.vip === 0 ? 4 : vipH}%` }}
                      className="w-3.5 rounded-t bg-amber-500 transition-all duration-200"
                      title={`VIP: ${st.vip}`}
                    />
                  )}
                  {barFilter !== "VIP" && (
                    <div
                      style={{ height: `${st.reg === 0 ? 4 : regH}%` }}
                      className="w-3.5 rounded-t bg-slate-400 dark:bg-slate-500 transition-all duration-200"
                      title={`Reg: ${st.reg}`}
                    />
                  )}
                </div>
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  {st.label}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-center gap-5 text-[11px] text-slate-600 dark:text-slate-300">
          {barFilter !== "REGULAR" && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
              VIP ({vipCount})
            </span>
          )}
          {barFilter !== "VIP" && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-400 dark:bg-slate-500" />
              Reg ({regCount})
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
