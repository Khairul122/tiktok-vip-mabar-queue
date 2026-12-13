import { FormEvent, Fragment, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link } from "react-router-dom";
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronDown,
  Crown,
  Gamepad2,
  Layers,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Search,
  SkipForward,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
import { AssetImage } from "../components/AssetImage";
import { DashboardShell } from "../components/DashboardShell";
import {
  CRISP_EASE,
  SegmentedTabs,
  TACTILE_SPRING,
  TactileButton,
  TiltDepthCard,
} from "../components/MotionPrimitives";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";
import { api } from "../lib/apiClient";
import type { QueueEntryView, QueueTier } from "../types/api";

type QueueTab = "queued" | "on_hold" | "waiting_claim";
type TierFilter = "ALL" | "VIP" | "REGULAR";

export function DashboardPage() {
  const {
    sessions,
    loadingSessions,
    snapshot,
    loadingQueue,
    afkTickMap,
    refreshSessions,
    loadSnapshot,
    runAction,
    openConfirm,
  } = useDashboard();
  const { t } = usePreferences();

  const [searchQuery, setSearchQuery] = useState("");
  const [tierFilter, setTierFilter] = useState<TierFilter>("ALL");
  const [activeTab, setActiveTab] = useState<QueueTab>("queued");
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [callCount, setCallCount] = useState<number>(4);

  const [showManualModal, setShowManualModal] = useState(false);
  const [manDisplayName, setManDisplayName] = useState("");
  const [manTiktokHandle, setManTiktokHandle] = useState("");
  const [manGameId, setManGameId] = useState("");
  const [manGameNick, setManGameNick] = useState("");
  const [manTier, setManTier] = useState<QueueTier>("VIP");
  const [manMatches, setManMatches] = useState(1);
  const [manNotes, setManNotes] = useState("");

  const [editingEntry, setEditingEntry] = useState<QueueEntryView | null>(null);
  const [editGameId, setEditGameId] = useState("");
  const [editNickname, setEditNickname] = useState("");
  const [editServer, setEditServer] = useState("");
  const [editSortOrder, setEditSortOrder] = useState("");

  useEffect(() => {
    if (snapshot) {
      setCallCount(snapshot.session.party_size);
    }
  }, [snapshot?.session.id, snapshot?.session.party_size]);

  function confirmSkipEntry(entry: QueueEntryView) {
    openConfirm({
      type: "warning",
      title: t("arena.skipTitle", { name: entry.display_name }),
      description:
        snapshot?.session.skip_consumes_match === 1 && entry.tier === "VIP"
          ? t("arena.skipDescConsume")
          : t("arena.skipDescNormal"),
      confirmLabel: t("arena.skipConfirm"),
      action: async () => {
        await runAction(() => api.skipEntry(entry.id), `${entry.display_name} skipped`);
      },
    });
  }

  function confirmBanEntry(entry: QueueEntryView) {
    openConfirm({
      type: "prompt",
      title: t("arena.banTitle", { name: entry.display_name }),
      description: t("arena.banDesc"),
      promptLabel: t("arena.banReasonLabel"),
      promptPlaceholder: t("arena.banReasonDefault"),
      promptDefaultValue: t("arena.banReasonDefault"),
      confirmLabel: t("arena.banConfirm"),
      action: async (reason) => {
        await runAction(
          () => api.banPlayer(entry.player_id, reason || undefined),
          `${entry.display_name} banned`
        );
      },
    });
  }

  function showClaimCodeDialog(entry: QueueEntryView) {
    openConfirm({
      type: "info",
      title: t("arena.claimDialogTitle", { name: entry.display_name }),
      description: t("arena.claimDialogDesc", { code: entry.claim_code ?? "-" }),
      confirmLabel: t("common.close"),
      action: async () => {},
    });
  }

  function openEditModal(entry: QueueEntryView) {
    setEditingEntry(entry);
    setEditGameId(entry.game_id_snapshot ?? "");
    setEditNickname(entry.game_nickname_snapshot ?? "");
    setEditServer(entry.game_server_snapshot ?? "");
    setEditSortOrder(String(entry.sort_order));
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingEntry) return;
    const parsedOrder = Number(editSortOrder);
    await runAction(async () => {
      await api.updateEntry(editingEntry.id, {
        game_id_snapshot: editGameId.trim() || undefined,
        game_nickname_snapshot: editNickname.trim() || undefined,
        game_server_snapshot: editServer.trim() || undefined,
        sort_order: Number.isFinite(parsedOrder) ? parsedOrder : undefined,
      });
      setEditingEntry(null);
    }, `${editingEntry.display_name} updated`);
  }

  async function handleManualAdd(e: FormEvent) {
    e.preventDefault();
    if (!snapshot) return;
    await runAction(async () => {
      await api.addManualEntry(snapshot.session.id, {
        display_name: manDisplayName.trim(),
        tiktok_unique_id: manTiktokHandle.trim() || undefined,
        game_id: manGameId.trim() || undefined,
        game_nickname: manGameNick.trim() || undefined,
        tier: manTier,
        matches_total: manTier === "VIP" ? manMatches : 1,
        notes: manNotes.trim() || undefined,
      });
      setShowManualModal(false);
      setManDisplayName("");
      setManTiktokHandle("");
      setManGameId("");
      setManGameNick("");
      setManNotes("");
    }, `${manDisplayName.trim()} added`);
  }

  const currentTabEntries = useMemo(() => {
    if (!snapshot) return [];
    const raw =
      activeTab === "queued"
        ? snapshot.queued
        : activeTab === "on_hold"
          ? snapshot.on_hold
          : snapshot.waiting_claim;

    const q = searchQuery.trim().toLowerCase().replace(/^@/, "");
    return raw.filter((entry) => {
      if (tierFilter === "VIP" && entry.tier !== "VIP") return false;
      if (tierFilter === "REGULAR" && entry.tier === "VIP") return false;
      if (!q) return true;
      return (
        entry.display_name.toLowerCase().includes(q) ||
        (entry.tiktok_unique_id ?? "").toLowerCase().replace(/^@/, "").includes(q) ||
        (entry.game_id_snapshot ?? "").toLowerCase().includes(q) ||
        (entry.game_nickname_snapshot ?? "").toLowerCase().includes(q) ||
        (entry.claim_code ?? "").toLowerCase().includes(q)
      );
    });
  }, [snapshot, activeTab, searchQuery, tierFilter]);

  return (
    <DashboardShell
      title={snapshot?.session.title ?? t("arena.titleFallback")}
      subtitle={
        snapshot
          ? `${snapshot.session.game_name} · Party ${snapshot.session.party_size} · AFK ${snapshot.session.afk_timeout_sec}s`
          : t("arena.subtitleFallback")
      }
      headerActions={
        snapshot ? (
          <button
            type="button"
            onClick={() => void loadSnapshot(snapshot.session.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingQueue ? "animate-spin" : ""}`} />
            {t("common.sync")}
          </button>
        ) : undefined
      }
    >
      {!snapshot ? (
        <div className="desk-panel rounded-xl p-8 text-center space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0D1322] text-amber-500 dark:text-amber-400">
            <AssetImage
              src="/assets/empty-queue-art.png"
              alt="No session"
              className="h-full w-full object-cover"
              fallback={<Gamepad2 className="h-8 w-8" />}
            />
          </div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {loadingSessions || loadingQueue
              ? t("arena.noSessionLoading")
              : t("arena.noSessionTitle")}
          </h2>
          <p className="mx-auto max-w-md text-xs text-slate-500 dark:text-slate-400">
            {sessions.length > 0 ? t("arena.noSessionHasList") : t("arena.noSessionEmpty")}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/dashboard/sessions"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <Layers className="h-4 w-4" />
              {t("arena.manageSessions")}
            </Link>
            <button
              type="button"
              onClick={() => void refreshSessions()}
              disabled={loadingSessions}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-4 w-4 ${loadingSessions ? "animate-spin" : ""}`} />
              {t("common.reload")}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Live Operations Command Bar */}
          <section className="desk-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] p-1">
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={callCount}
                  onChange={(e) => setCallCount(Math.max(1, Number(e.target.value) || 1))}
                  className="w-11 bg-transparent text-center font-mono text-sm font-bold text-slate-900 dark:text-white focus:outline-none"
                  aria-label={t("arena.callNext")}
                />
                <TactileButton
                  type="button"
                  onClick={() =>
                    runAction(
                      () => api.callNext(snapshot.session.id, callCount),
                      `Called ${callCount} player(s)`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {t("arena.callNext")}
                </TactileButton>
              </div>

              {snapshot.called.length > 0 && (
                <TactileButton
                  type="button"
                  onClick={() =>
                    runAction(
                      () =>
                        api.batchStart(
                          snapshot.session.id,
                          snapshot.called.map((c) => c.id)
                        ),
                      `Started match with ${snapshot.called.length} player(s)`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  {t("arena.startAll", { count: snapshot.called.length })}
                </TactileButton>
              )}

              {snapshot.in_match.length > 0 && (
                <TactileButton
                  type="button"
                  onClick={() =>
                    runAction(
                      () => api.finishMatch(snapshot.session.id),
                      "Match finished"
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-900 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  {t("arena.finishMatch", { count: snapshot.in_match.length })}
                </TactileButton>
              )}

              <TactileButton
                type="button"
                onClick={() => setShowManualModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {t("arena.addManual")}
              </TactileButton>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded-md border px-2.5 py-1 font-bold ${
                  snapshot.session.status === "LIVE"
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                }`}
              >
                {snapshot.session.status}
              </span>
              <span className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1 text-slate-600 dark:text-slate-300">
                {t("arena.regularLabel")}{" "}
                <strong
                  className={
                    snapshot.session.regular_queue_open === 1
                      ? "text-emerald-600 dark:text-emerald-300"
                      : "text-rose-600 dark:text-rose-300"
                  }
                >
                  {snapshot.session.regular_queue_open === 1 ? t("common.open") : t("common.closed")}
                </strong>
              </span>
            </div>
          </section>

          {/* Active Match & Called Lobby */}
          <section className="grid gap-4 lg:grid-cols-2">
            <TiltDepthCard maxTilt={2.5} glowColor="rgba(16, 185, 129, 0.1)" className="desk-panel rounded-xl p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  <Activity className="h-4 w-4" />
                  {t("arena.inMatch", { count: snapshot.in_match.length })}
                </h2>
              </div>
              {snapshot.in_match.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 dark:border-slate-800 p-5 text-center text-xs text-slate-500">
                  {t("arena.inMatchEmpty")}
                </p>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {snapshot.in_match.map((entry) => (
                      <LobbyEntryCard
                        key={entry.id}
                        entry={entry}
                        onEdit={() => openEditModal(entry)}
                        onBan={() => confirmBanEntry(entry)}
                      />
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </TiltDepthCard>

            <TiltDepthCard maxTilt={2.5} className="desk-panel rounded-xl p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  <Sparkles className="h-4 w-4" />
                  {t("arena.called", { count: snapshot.called.length })}
                </h2>
              </div>
              {snapshot.called.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 dark:border-slate-800 p-5 text-center text-xs text-slate-500">
                  {t("arena.calledEmpty")}
                </p>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {snapshot.called.map((entry) => (
                      <LobbyEntryCard
                        key={entry.id}
                        entry={entry}
                        serverRemainingSec={afkTickMap[entry.id]}
                        onStart={() =>
                          runAction(
                            () => api.startEntry(entry.id),
                            `${entry.display_name} started`
                          )
                        }
                        onHold={() =>
                          runAction(
                            () => api.holdEntry(entry.id),
                            `${entry.display_name} held`
                          )
                        }
                        onSkip={() => confirmSkipEntry(entry)}
                        onEdit={() => openEditModal(entry)}
                        onBan={() => confirmBanEntry(entry)}
                      />
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </TiltDepthCard>
          </section>

          {/* Expandable Queue Table */}
          <section className="desk-panel rounded-xl p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <SegmentedTabs
                layoutId="arena-queue-tab"
                value={activeTab}
                onChange={setActiveTab}
                items={[
                  {
                    id: "queued",
                    label: t("arena.tabQueued", { count: snapshot.queued.length }),
                    icon: <Users className="h-3.5 w-3.5" />,
                  },
                  {
                    id: "on_hold",
                    label: t("arena.tabHold", { count: snapshot.on_hold.length }),
                  },
                  {
                    id: "waiting_claim",
                    label: t("arena.tabClaim", { count: snapshot.waiting_claim.length }),
                  },
                ]}
              />

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("arena.searchPlaceholder")}
                    className="w-44 sm:w-56 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>

                <SegmentedTabs
                  layoutId="arena-tier-filter"
                  value={tierFilter}
                  onChange={setTierFilter}
                  items={[
                    { id: "ALL", label: t("common.all") },
                    { id: "VIP", label: "VIP" },
                    { id: "REGULAR", label: "REGULAR" },
                  ]}
                />
              </div>
            </div>

            {currentTabEntries.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {searchQuery.trim()
                    ? t("arena.emptySearch")
                    : activeTab === "queued"
                      ? t("arena.emptyQueued")
                      : activeTab === "on_hold"
                        ? t("arena.emptyHold")
                        : t("arena.emptyClaim")}
                </p>
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-label="Queue Table"
                className="table-wrapper"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">{t("arena.colPlayer")}</th>
                      <th className="py-2.5 px-3">{t("arena.colTier")}</th>
                      <th className="py-2.5 px-3">{t("arena.colGameId")}</th>
                      <th className="py-2.5 px-3">{t("arena.colQuota")}</th>
                      <th className="py-2.5 px-3 text-right">{t("arena.colAction")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                    {currentTabEntries.map((entry, idx) => {
                      const isExpanded = expandedEntryId === entry.id;
                      const isVip = entry.tier === "VIP";
                      return (
                        <Fragment key={entry.id}>
                          <tr
                            onClick={() => setExpandedEntryId(isExpanded ? null : entry.id)}
                            className={`cursor-pointer transition ${
                              isExpanded
                                ? "bg-slate-100 dark:bg-slate-800/40"
                                : "hover:bg-slate-50 dark:hover:bg-slate-800/25"
                            }`}
                          >
                            <td className="py-3 px-3 font-mono font-bold text-slate-500 dark:text-slate-400">
                              #{idx + 1}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {entry.display_name}
                                </span>
                                {entry.tiktok_unique_id && (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                    @{entry.tiktok_unique_id.replace(/^@/, "")}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                                  isVip
                                    ? "bg-amber-500 text-slate-950"
                                    : "border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                                }`}
                              >
                                {isVip && <Crown className="h-2.5 w-2.5" />}
                                {entry.tier}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-800 dark:text-slate-200">
                              {entry.game_id_snapshot || (
                                <span className="text-slate-400 dark:text-slate-500">
                                  {t("arena.notFilled")}
                                </span>
                              )}
                              {entry.game_nickname_snapshot && (
                                <span className="ml-1.5 font-sans text-slate-500 dark:text-slate-400">
                                  ({entry.game_nickname_snapshot})
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300">
                              {entry.matches_remaining !== null && entry.matches_total !== null
                                ? `${entry.matches_remaining}/${entry.matches_total}`
                                : "-"}
                            </td>
                            <td
                              className="py-3 px-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                {activeTab === "on_hold" && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      runAction(
                                        () => api.requeueEntry(entry.id),
                                        `${entry.display_name} requeued`
                                      )
                                    }
                                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700"
                                  >
                                    {t("arena.requeue")}
                                  </button>
                                )}
                                {activeTab === "waiting_claim" && entry.claim_code && (
                                  <button
                                    type="button"
                                    onClick={() => showClaimCodeDialog(entry)}
                                    className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                                  >
                                    {entry.claim_code}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditModal(entry)}
                                  title={t("common.edit")}
                                  className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => confirmBanEntry(entry)}
                                  title={t("arena.banConfirm")}
                                  className="rounded-md border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                </button>
                                <ChevronDown
                                  className={`h-4 w-4 text-slate-400 transition-transform ${
                                    isExpanded ? "rotate-180 text-amber-500" : ""
                                  }`}
                                />
                              </div>
                            </td>
                          </tr>

                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <tr className="bg-slate-50 dark:bg-[#0B0F19]">
                                <td colSpan={6} className="p-0">
                                  <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ duration: 0.2, ease: CRISP_EASE }}
                                    className="overflow-hidden px-4 py-3.5"
                                  >
                                    <div className="grid gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-3.5 sm:grid-cols-3">
                                      <div>
                                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                          {t("arena.detailGame")}
                                        </p>
                                        <p className="mt-1 font-mono text-xs text-slate-900 dark:text-white">
                                          ID: {entry.game_id_snapshot || "-"}
                                        </p>
                                        <p className="text-xs text-slate-600 dark:text-slate-300">
                                          Nick: {entry.game_nickname_snapshot || "-"} · Server:{" "}
                                          {entry.game_server_snapshot || "-"}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                          {t("arena.queueStatus")}
                                        </p>
                                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                                          Hold:{" "}
                                          <strong className="text-amber-600 dark:text-amber-300">
                                            {entry.hold_count}x
                                          </strong>{" "}
                                          · Priority:{" "}
                                          <strong className="font-mono text-slate-900 dark:text-white">
                                            {entry.priority_score}
                                          </strong>
                                        </p>
                                        {entry.notes && (
                                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                            {t("arena.notes")}: {entry.notes}
                                          </p>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap items-center justify-end gap-2">
                                        {activeTab === "on_hold" && (
                                          <button
                                            type="button"
                                            onClick={() => confirmSkipEntry(entry)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-bold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                                          >
                                            <SkipForward className="h-3.5 w-3.5" /> {t("arena.skip")}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => openEditModal(entry)}
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700"
                                        >
                                          <Pencil className="h-3.5 w-3.5" /> {t("arena.editData")}
                                        </button>
                                      </div>
                                    </div>
                                  </motion.div>
                                </td>
                              </tr>
                            )}
                          </AnimatePresence>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Modal Tambah Manual */}
      {showManualModal && (
        <Modal title={t("arena.modalManualTitle")} onClose={() => setShowManualModal(false)}>
          <form onSubmit={handleManualAdd} className="space-y-3">
            <InputField
              label={t("arena.fieldDisplayName")}
              value={manDisplayName}
              onChange={setManDisplayName}
              required
            />
            <InputField
              label={t("arena.fieldTiktok")}
              value={manTiktokHandle}
              onChange={setManTiktokHandle}
              placeholder="@username"
            />
            <div className="grid grid-cols-2 gap-2">
              <InputField
                label={t("arena.fieldGameId")}
                value={manGameId}
                onChange={setManGameId}
                placeholder="123456(7890)"
              />
              <InputField
                label={t("arena.fieldGameNick")}
                value={manGameNick}
                onChange={setManGameNick}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t("arena.fieldTier")}
                </label>
                <select
                  value={manTier}
                  onChange={(e) => setManTier(e.target.value as QueueTier)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                >
                  <option value="VIP">VIP</option>
                  <option value="REGULAR">REGULAR</option>
                </select>
              </div>
              {manTier === "VIP" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t("arena.fieldMatches")}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={manMatches}
                    onChange={(e) => setManMatches(Number(e.target.value) || 1)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>
            <InputField label={t("arena.fieldNotes")} value={manNotes} onChange={setManNotes} />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                {t("arena.addBtn")}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal Edit Entry */}
      {editingEntry && (
        <Modal
          title={t("arena.modalEditTitle", { name: editingEntry.display_name })}
          onClose={() => setEditingEntry(null)}
        >
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <InputField label={t("arena.fieldGameId")} value={editGameId} onChange={setEditGameId} />
            <InputField
              label={t("arena.fieldGameNick")}
              value={editNickname}
              onChange={setEditNickname}
            />
            <InputField
              label={t("arena.fieldGameServer")}
              value={editServer}
              onChange={setEditServer}
            />
            <InputField
              label={t("arena.fieldSortOrder")}
              value={editSortOrder}
              onChange={setEditSortOrder}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                {t("common.save")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </DashboardShell>
  );
}

interface LobbyEntryCardProps {
  entry: QueueEntryView;
  serverRemainingSec?: number;
  onStart?: () => void;
  onHold?: () => void;
  onSkip?: () => void;
  onEdit?: () => void;
  onBan?: () => void;
}

function LobbyEntryCard({
  entry,
  serverRemainingSec,
  onStart,
  onHold,
  onSkip,
  onEdit,
  onBan,
}: LobbyEntryCardProps) {
  const { t } = usePreferences();
  const isVip = entry.tier === "VIP";

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -12 }}
      transition={TACTILE_SPRING}
      className="desk-inner flex flex-col gap-2.5 rounded-lg p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
              isVip
                ? "bg-amber-500 text-slate-950"
                : "border border-slate-300 dark:border-slate-700 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            }`}
          >
            {entry.tier}
          </span>
          <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
            {entry.display_name}
          </span>
          {entry.tiktok_unique_id && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              @{entry.tiktok_unique_id.replace(/^@/, "")}
            </span>
          )}
          {entry.matches_remaining !== null && entry.matches_total !== null && (
            <span className="rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              {entry.matches_remaining}/{entry.matches_total}
            </span>
          )}
          {entry.status === "CALLED" && (
            <AfkCountdown
              deadlineAt={entry.afk_deadline_at}
              serverRemainingSec={serverRemainingSec}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>
            ID:{" "}
            <strong className="font-mono text-slate-800 dark:text-slate-200">
              {entry.game_id_snapshot || t("arena.notFilled")}
            </strong>
          </span>
          {entry.game_nickname_snapshot && (
            <span>
              Nick:{" "}
              <strong className="text-slate-800 dark:text-slate-200">
                {entry.game_nickname_snapshot}
              </strong>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {onStart && (
          <button
            type="button"
            onClick={onStart}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-500"
          >
            <Play className="h-3 w-3" /> {t("arena.start")}
          </button>
        )}
        {onHold && (
          <button
            type="button"
            onClick={onHold}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Pause className="h-3 w-3" /> {t("arena.hold")}
          </button>
        )}
        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
          >
            <SkipForward className="h-3 w-3" /> {t("arena.skip")}
          </button>
        )}
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            title={t("common.edit")}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
        {onBan && (
          <button
            type="button"
            onClick={onBan}
            title={t("arena.banConfirm")}
            className="rounded-md border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
          >
            <Ban className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </motion.div>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.97 }}
        transition={TACTILE_SPRING}
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121826] p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

function InputField({
  label,
  value,
  onChange,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
        {label}
      </label>
      <input
        type="text"
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
      />
    </div>
  );
}
