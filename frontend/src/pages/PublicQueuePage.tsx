import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useParams } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Crown,
  Gamepad2,
  HelpCircle,
  Search,
  Sparkles,
  Swords,
  User,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
import { AssetImage } from "../components/AssetImage";
import { MessageDialog } from "../components/MessageDialog";
import {
  AmbientGridBackdrop,
  CRISP_EASE,
  SegmentedTabs,
  TactileButton,
  TiltDepthCard,
} from "../components/MotionPrimitives";
import { PreferencesToggle } from "../components/PreferencesToggle";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError } from "../lib/apiClient";
import { WsClient, type WsConnectionStatus } from "../lib/wsClient";
import type {
  AfkTickPayload,
  PublicQueueItem,
  PublicQueueSnapshot,
  ServerWsMessage,
} from "../types/api";

export function PublicQueuePage() {
  const { streamerSlug = "" } = useParams<{ streamerSlug: string }>();
  const { t, langSwitching } = usePreferences();

  const [snapshot, setSnapshot] = useState<PublicQueueSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [afkTickMap, setAfkTickMap] = useState<Record<string, number>>({});

  const [searchQuery, setSearchQuery] = useState("");
  const [tierFilter, setTierFilter] = useState<"ALL" | "VIP" | "REGULAR">("ALL");
  const [showClaimInfo, setShowClaimInfo] = useState(false);

  const [claimCode, setClaimCode] = useState("");
  const [gameId, setGameId] = useState("");
  const [gameNickname, setGameNickname] = useState("");
  const [gameServer, setGameServer] = useState("");
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [claimResult, setClaimResult] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null
  );

  const fetchPublicQueue = useCallback(async () => {
    if (!streamerSlug) return;
    try {
      const data = await api.getPublicQueue(streamerSlug);
      setSnapshot(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : t("public.notFoundTitle"));
    } finally {
      setLoading(false);
    }
  }, [streamerSlug, t]);

  useEffect(() => {
    if (!streamerSlug) return;
    void fetchPublicQueue();

    const client = new WsClient({
      path: `/ws/public/${encodeURIComponent(streamerSlug)}`,
      onStatusChange: setWsStatus,
      onMessage: (msg: ServerWsMessage) => {
        if (msg.type === "queue.snapshot" && msg.payload) {
          setSnapshot(msg.payload as PublicQueueSnapshot);
          setAfkTickMap({});
        } else if (msg.type === "queue.afk_tick" || msg.type === "queue.afk_expired") {
          const p = msg.payload as AfkTickPayload;
          if (p?.entry_id) {
            setAfkTickMap((prev) => ({ ...prev, [p.entry_id]: p.remaining_sec }));
          }
        }
      },
    });

    client.connect();
    return () => client.close();
  }, [streamerSlug, fetchPublicQueue]);

  async function handleClaimSubmit(e: FormEvent) {
    e.preventDefault();
    if (!streamerSlug) return;
    setClaimSubmitting(true);
    setClaimResult(null);
    try {
      const entry = await api.claimPublicCode(streamerSlug, {
        claim_code: claimCode.trim().toUpperCase(),
        game_id: gameId.trim(),
        game_nickname: gameNickname.trim() || undefined,
        game_server: gameServer.trim() || undefined,
      });
      setClaimResult({
        kind: "ok",
        text: `${entry.display_name} (ID: ${entry.game_id_snapshot ?? gameId})`,
      });
      setClaimCode("");
      setGameId("");
      setGameNickname("");
      setGameServer("");
      void fetchPublicQueue();
    } catch (err) {
      setClaimResult({
        kind: "err",
        text: err instanceof ApiError ? err.message : "Failed to claim VIP code",
      });
    } finally {
      setClaimSubmitting(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase().replace(/^@/, "");

  const matchedItems = useMemo(() => {
    if (!snapshot || !normalizedQuery) return [];
    const all: Array<{ section: string; item: PublicQueueItem }> = [
      ...snapshot.in_match.map((item) => ({ section: t("chart.labelInMatch"), item })),
      ...snapshot.called.map((item) => ({ section: t("chart.labelCalled"), item })),
      ...snapshot.queued.map((item) => ({ section: `#${item.position}`, item })),
    ];
    return all.filter(({ item }) => {
      const name = item.display_name.toLowerCase();
      const handle = (item.tiktok_unique_id_masked ?? "").toLowerCase().replace(/^@/, "");
      const nick = (item.game_nickname ?? "").toLowerCase();
      return (
        name.includes(normalizedQuery) ||
        handle.includes(normalizedQuery) ||
        nick.includes(normalizedQuery)
      );
    });
  }, [snapshot, normalizedQuery, t]);

  const filteredQueued = useMemo(() => {
    if (!snapshot) return [];
    if (tierFilter === "ALL") return snapshot.queued;
    return snapshot.queued.filter((item) =>
      tierFilter === "VIP" ? item.tier === "VIP" : item.tier !== "VIP"
    );
  }, [snapshot, tierFilter]);

  if (loading) {
    return (
      <div className="desk-surface min-h-screen flex items-center justify-center p-4 text-sm text-slate-500 dark:text-slate-400">
        {t("public.loading")}
      </div>
    );
  }

  if (loadError || !snapshot) {
    return (
      <div className="desk-surface min-h-screen flex items-center justify-center p-4">
        <div className="desk-panel max-w-md w-full rounded-xl p-6 text-center">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
            {t("public.notFoundTitle")}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {loadError ?? t("public.notFoundDesc")}
          </p>
        </div>
      </div>
    );
  }

  const activeSession = snapshot.active_session;

  return (
    <div className="desk-surface relative min-h-screen pb-12 overflow-x-hidden">
      <AmbientGridBackdrop className="h-[420px]" />
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F19]/95 backdrop-blur-sm px-4 py-3.5">
        <div className="mx-auto max-w-3xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#121826] text-amber-600 dark:text-amber-400">
              <AssetImage
                src="/assets/streamer-avatar.png"
                alt={snapshot.streamer_display_name}
                className="h-full w-full object-cover"
                fallback={<User className="h-5 w-5" />}
              />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-slate-900 dark:text-white sm:text-lg">
                {activeSession ? activeSession.title : snapshot.streamer_display_name}
              </h1>
              {activeSession ? (
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  {snapshot.streamer_display_name} · {activeSession.game_name} ·{" "}
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {activeSession.status}
                  </span>{" "}
                  ·{" "}
                  <span
                    className={
                      activeSession.regular_queue_open
                        ? "text-emerald-600 dark:text-emerald-300 font-bold"
                        : "text-rose-600 dark:text-rose-300 font-bold"
                    }
                  >
                    {activeSession.regular_queue_open ? t("common.open") : t("common.closed")}
                  </span>
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  @{snapshot.streamer_slug} · {t("public.noActiveSession")}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                wsStatus === "connected"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              {wsStatus === "connected" ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              {wsStatus === "connected" ? t("common.live") : "Reconnect"}
            </span>
            <PreferencesToggle />
          </div>
        </div>
      </header>

      <motion.main
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: langSwitching ? 0.76 : 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-3xl p-4 space-y-5"
      >
        {!activeSession ? (
          <section className="desk-panel rounded-xl p-8 text-center space-y-4">
            <div className="mx-auto flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0D1322] text-amber-500 dark:text-amber-400">
              <AssetImage
                src="/assets/empty-queue-art.png"
                alt="Standby"
                className="h-full w-full object-cover"
                fallback={<Gamepad2 className="h-8 w-8" />}
              />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {t("public.noActiveSession")}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {t("public.standbyDesc", { name: snapshot.streamer_display_name })}
            </p>
          </section>
        ) : (
          <>
            {/* Search @username */}
            <section className="desk-panel rounded-xl p-4">
              <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                {t("public.searchLabel")}
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("public.searchPh")}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>

              {normalizedQuery && (
                <div className="mt-3 space-y-2">
                  {matchedItems.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t("public.searchEmpty")}
                    </p>
                  ) : (
                    matchedItems.map(({ section, item }, idx) => (
                      <div
                        key={`${section}-${idx}-${item.display_name}`}
                        className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {item.display_name}{" "}
                            {item.tiktok_unique_id_masked && (
                              <span className="font-normal text-slate-600 dark:text-slate-300">
                                ({item.tiktok_unique_id_masked})
                              </span>
                            )}
                          </p>
                          <p className="font-semibold text-amber-700 dark:text-amber-300">
                            {section}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-800 dark:text-slate-200">
                            <Clock className="h-3.5 w-3.5 text-amber-500" />~
                            {item.estimated_wait_minutes}m
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>

            {/* Claim ID Form (VIP Spotlight with 3D tilt) */}
            <TiltDepthCard maxTilt={2.5} className="desk-panel rounded-xl border-amber-500/40 p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
                  <Crown className="h-4 w-4" />
                  {t("public.claimTitle")}
                </h2>
                <div className="flex items-center gap-2">
                  {snapshot.waiting_claim_count > 0 && (
                    <span className="rounded-md border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {t("public.waitingClaimCount", { count: snapshot.waiting_claim_count })}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowClaimInfo(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-amber-500" />
                    {t("public.howToClaim")}
                  </button>
                </div>
              </div>

              {claimResult && (
                <div
                  className={`mb-3 flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                    claimResult.kind === "ok"
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                  }`}
                >
                  {claimResult.kind === "ok" && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-500" />
                  )}
                  <span>{claimResult.text}</span>
                </div>
              )}

              <form onSubmit={handleClaimSubmit} className="grid gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={claimCode}
                  onChange={(e) => setClaimCode(e.target.value)}
                  placeholder="Code (e.g. A7K9P2)"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <input
                  type="text"
                  required
                  value={gameId}
                  onChange={(e) => setGameId(e.target.value)}
                  placeholder={t("arena.fieldGameId")}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={gameNickname}
                  onChange={(e) => setGameNickname(e.target.value)}
                  placeholder={`${t("arena.fieldGameNick")} (opt)`}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={gameServer}
                  onChange={(e) => setGameServer(e.target.value)}
                  placeholder={`${t("arena.fieldGameServer")} (opt)`}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <TactileButton
                  type="submit"
                  disabled={claimSubmitting}
                  className="sm:col-span-2 rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {claimSubmitting ? t("common.processing") : t("public.claimBtn")}
                </TactileButton>
              </form>
            </TiltDepthCard>

            {/* IN_MATCH & CALLED */}
            <section className="grid gap-4 sm:grid-cols-2">
              <TiltDepthCard maxTilt={3} glowColor="rgba(16, 185, 129, 0.12)" className="desk-panel rounded-xl p-4">
                <h2 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-300">
                  <Swords className="h-4 w-4" />
                  {t("arena.inMatch", { count: snapshot.in_match.length })}
                </h2>
                {snapshot.in_match.length === 0 ? (
                  <p className="text-xs text-slate-500">{t("arena.inMatchEmpty")}</p>
                ) : (
                  <div className="space-y-2">
                    <AnimatePresence initial={false}>
                      {snapshot.in_match.map((item, i) => (
                        <PublicRow key={`${item.display_name}-${i}`} item={item} />
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </TiltDepthCard>

              <TiltDepthCard maxTilt={3} className="desk-panel rounded-xl p-4">
                <h2 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                  <Sparkles className="h-4 w-4" />
                  {t("arena.called", { count: snapshot.called.length })}
                </h2>
                {snapshot.called.length === 0 ? (
                  <p className="text-xs text-slate-500">{t("arena.calledEmpty")}</p>
                ) : (
                  <div className="space-y-2">
                    <AnimatePresence initial={false}>
                      {snapshot.called.map((item, i) => (
                        <PublicRow key={`${item.display_name}-${i}`} item={item} showAfk afkTickMap={afkTickMap} />
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </TiltDepthCard>
            </section>

            {/* QUEUED */}
            <section className="desk-panel rounded-xl p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  <Users className="h-4 w-4 text-amber-500" />
                  {t("public.queueListTitle", { count: filteredQueued.length })}
                </h2>

                <SegmentedTabs
                  layoutId="public-tier-filter"
                  value={tierFilter}
                  onChange={setTierFilter}
                  items={[
                    { id: "ALL", label: t("common.all") },
                    { id: "VIP", label: "VIP" },
                    { id: "REGULAR", label: "REGULAR" },
                  ]}
                />
              </div>

              {filteredQueued.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">{t("public.queueEmpty")}</p>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence initial={false}>
                    {filteredQueued.map((item) => (
                      <PublicRow key={`${item.position}-${item.display_name}`} item={item} showPosition />
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </section>
          </>
        )}
      </motion.main>

      <MessageDialog
        open={showClaimInfo}
        type="info"
        title={t("public.howToClaimTitle")}
        description={
          <div className="space-y-2 text-left">
            <p>1. Send a VIP gift or donation matching an active package on the stream.</p>
            <p>2. Copy the 6-character Claim Code shown on the stream overlay.</p>
            <p>3. Enter the Claim Code and your Game ID in the form above to join the VIP queue.</p>
          </div>
        }
        confirmLabel={t("public.howToClaimGotIt")}
        onConfirm={() => setShowClaimInfo(false)}
        onCancel={() => setShowClaimInfo(false)}
      />
    </div>
  );
}

function PublicRow({
  item,
  showPosition,
  showAfk,
  afkTickMap,
}: {
  item: PublicQueueItem;
  showPosition?: boolean;
  showAfk?: boolean;
  afkTickMap?: Record<string, number>;
}) {
  const isVip = item.tier === "VIP";
  void afkTickMap;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CRISP_EASE }}
      className="desk-inner flex items-center justify-between gap-2 rounded-lg px-3.5 py-2.5 text-xs"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {showPosition && (
            <span className="font-mono font-bold text-slate-500">#{item.position}</span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              isVip
                ? "bg-amber-500 text-slate-950"
                : "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            }`}
          >
            {item.tier}
          </span>
          <span className="truncate font-bold text-slate-900 dark:text-white">
            {item.display_name}
          </span>
          {item.tiktok_unique_id_masked && (
            <span className="truncate text-slate-500 dark:text-slate-400">
              {item.tiktok_unique_id_masked}
            </span>
          )}
        </div>
        {item.game_nickname && (
          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
            Nick: <span className="text-slate-700 dark:text-slate-200">{item.game_nickname}</span>
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showAfk && item.afk_deadline_at && <AfkCountdown deadlineAt={item.afk_deadline_at} />}
        {!showAfk && item.status === "QUEUED" && (
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            ~{item.estimated_wait_minutes}m
          </span>
        )}
        {item.matches_remaining !== null && item.matches_remaining > 0 && (
          <span className="rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:text-slate-200">
            {item.matches_remaining}x
          </span>
        )}
      </div>
    </motion.div>
  );
}
