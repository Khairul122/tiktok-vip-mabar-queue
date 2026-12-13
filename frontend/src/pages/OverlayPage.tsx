import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useParams, useSearchParams } from "react-router-dom";
import { Crown, Gamepad2, Radio, Sparkles, Swords, Users } from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
import { AssetImage } from "../components/AssetImage";
import { CRISP_EASE, TACTILE_SPRING } from "../components/MotionPrimitives";
import { usePreferences } from "../context/PreferencesContext";
import { WsClient, type WsConnectionStatus } from "../lib/wsClient";
import type {
  AfkTickPayload,
  QueueSnapshot,
  ServerWsMessage,
  VipJoinedAlertPayload,
} from "../types/api";

export function OverlayPage() {
  const { t } = usePreferences();
  const { overlayToken = "" } = useParams<{ overlayToken: string }>();
  const [searchParams] = useSearchParams();
  const isCompact = searchParams.get("compact") === "1";

  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  const [standbyName, setStandbyName] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [afkTickMap, setAfkTickMap] = useState<Record<string, number>>({});
  const [vipAlert, setVipAlert] = useState<VipJoinedAlertPayload | null>(null);
  const alertTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.body.classList.add("obs-overlay-mode");
    return () => {
      document.body.classList.remove("obs-overlay-mode");
    };
  }, []);

  useEffect(() => {
    if (!overlayToken) return;

    const client = new WsClient({
      path: `/ws/overlay/${encodeURIComponent(overlayToken)}`,
      onStatusChange: setWsStatus,
      onMessage: (msg: ServerWsMessage) => {
        if (msg.type === "queue.snapshot" && msg.payload) {
          setSnapshot(msg.payload as QueueSnapshot);
          setStandbyName(null);
          setAfkTickMap({});
        } else if (msg.type === "overlay.standby" && msg.payload) {
          const p = msg.payload as { streamer_display_name?: string };
          setSnapshot(null);
          setStandbyName(p?.streamer_display_name ?? null);
          setAfkTickMap({});
        } else if (msg.type === "queue.afk_tick" || msg.type === "queue.afk_expired") {
          const p = msg.payload as AfkTickPayload;
          if (p?.entry_id) {
            setAfkTickMap((prev) => ({ ...prev, [p.entry_id]: p.remaining_sec }));
          }
        } else if (msg.type === "alert.vip_joined" && msg.payload) {
          const p = msg.payload as VipJoinedAlertPayload;
          setVipAlert(p);
          if (alertTimerRef.current !== null) {
            window.clearTimeout(alertTimerRef.current);
          }
          alertTimerRef.current = window.setTimeout(() => setVipAlert(null), 6500);
        }
      },
    });

    client.connect();
    return () => {
      client.close();
      if (alertTimerRef.current !== null) {
        window.clearTimeout(alertTimerRef.current);
      }
    };
  }, [overlayToken]);

  const upNextLimit = isCompact ? 3 : 5;
  const upNext = useMemo(
    () => (snapshot ? snapshot.queued.slice(0, upNextLimit) : []),
    [snapshot, upNextLimit]
  );

  return (
    <div
      className={`min-h-screen w-full bg-transparent text-white select-none ${
        isCompact ? "p-3" : "p-6"
      }`}
    >
      {/* VIP Joined Esports HUD Toast */}
      <AnimatePresence>
        {vipAlert && (
          <motion.div
            key={`vip-${vipAlert.display_name}-${vipAlert.claim_code ?? vipAlert.package_label}`}
            initial={{ opacity: 0, y: -20, x: "-50%", scale: 0.94 }}
            animate={{ opacity: 1, y: 0, x: "-50%", scale: 1 }}
            exit={{ opacity: 0, y: -16, x: "-50%", scale: 0.96 }}
            transition={TACTILE_SPRING}
            className={`fixed top-5 left-1/2 z-50 rounded-2xl border-2 border-amber-400/80 bg-[#0B0F19]/95 px-6 py-4 shadow-[0_0_40px_rgba(245,158,11,0.4)] backdrop-blur-md ${
              isCompact ? "max-w-sm px-4 py-3" : "min-w-[430px]"
            }`}
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-amber-400/50 bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-lg">
                <AssetImage
                  src="/assets/vip-badge.png"
                  alt="VIP Badge"
                  className="h-full w-full object-cover"
                  fallback={<Crown className="h-6 w-6" />}
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-amber-400">
                  {t("overlay.vipJoined")}
                </p>
                <p className="truncate text-base font-extrabold text-white">
                  {vipAlert.display_name} · {vipAlert.package_label} ({vipAlert.matches_total} Match)
                </p>
                {vipAlert.status === "WAITING_CLAIM" && vipAlert.claim_code && (
                  <p className="mt-0.5 font-mono text-xs font-semibold text-cyan-300">
                    Ketik !id &lt;ID_Game&gt; &lt;Nick&gt; atau kode: {vipAlert.claim_code}
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Esports HUD Widget */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: CRISP_EASE }}
        className={`relative overflow-hidden rounded-2xl border border-white/15 bg-[#0B0F19]/88 backdrop-blur-md shadow-[0_18px_45px_rgba(0,0,0,0.7)] ${
          isCompact ? "w-[340px] p-3.5 space-y-3" : "w-[440px] p-5 space-y-4"
        }`}
      >
        {/* Top neon accent bar */}
        <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-amber-400 via-cyan-400 to-pink-500" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-amber-500/35 bg-amber-500/15 text-amber-400">
              <AssetImage
                src="/assets/brand-logo.png"
                alt="Logo"
                className="h-full w-full object-cover"
                fallback={<Gamepad2 className="h-4 w-4" />}
              />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-extrabold tracking-wide text-white">
                {snapshot?.session.title ??
                  (standbyName ? `${standbyName} · Standby` : "Antrian Mabar VIP")}
              </h1>
              {snapshot && (
                <p className="text-[11px] font-medium text-slate-300">
                  {snapshot.session.game_name} ·{" "}
                  <span
                    className={
                      snapshot.session.regular_queue_open === 1
                        ? "text-emerald-300 font-bold"
                        : "text-rose-300 font-bold"
                    }
                  >
                    {snapshot.session.regular_queue_open === 1 ? t("common.open") : t("common.closed")}
                  </span>
                </p>
              )}
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
              wsStatus === "connected"
                ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-300"
                : "border-rose-500/40 bg-rose-500/20 text-rose-300"
            }`}
          >
            <Radio className="h-2.5 w-2.5" />
            {wsStatus === "connected" ? "LIVE" : wsStatus}
          </span>
        </div>

        {/* IN_MATCH */}
        <div>
          <h2 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">
            <Swords className="h-3.5 w-3.5" />
            {t("overlay.sedangMain", { count: snapshot?.in_match.length ?? 0 })}
          </h2>
          {!snapshot || snapshot.in_match.length === 0 ? (
            <p className="rounded-xl border border-white/5 bg-white/5 px-3 py-2 text-xs text-slate-400">
              {t("overlay.waitingMatch")}
            </p>
          ) : (
            <div className="space-y-1.5">
              <AnimatePresence initial={false}>
                {snapshot.in_match.map((item) => (
                  <motion.div
                    layout
                    key={item.id}
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={TACTILE_SPRING}
                    className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                          item.tier === "VIP"
                            ? "bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950"
                            : "bg-slate-700 text-slate-200"
                        }`}
                      >
                        {item.tier}
                      </span>
                      <span className="truncate font-bold text-white">
                        {item.game_nickname_snapshot || item.display_name}
                      </span>
                    </div>
                    {item.matches_remaining !== null && (
                      <span className="shrink-0 font-mono text-[11px] font-bold text-emerald-300">
                        {t("overlay.remaining", { count: item.matches_remaining })}
                      </span>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>

        {/* CALLED */}
        <AnimatePresence initial={false}>
          {snapshot && snapshot.called.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: CRISP_EASE }}
              className="overflow-hidden"
            >
              <h2 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-400">
                <Sparkles className="h-3.5 w-3.5" />
                {t("overlay.calledLobby", { count: snapshot.called.length })}
              </h2>
              <div className="space-y-1.5">
                <AnimatePresence initial={false}>
                  {snapshot.called.map((item) => (
                    <motion.div
                      layout
                      key={item.id}
                      initial={{ opacity: 0, y: -8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, x: 16 }}
                      transition={TACTILE_SPRING}
                      className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                              item.tier === "VIP"
                                ? "bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950"
                                : "bg-slate-700 text-slate-200"
                            }`}
                          >
                            {item.tier}
                          </span>
                          <span className="truncate font-extrabold text-white">{item.display_name}</span>
                        </div>
                        {!isCompact && item.game_id_snapshot && (
                          <p className="mt-0.5 truncate font-mono text-[11px] text-amber-100/85">
                            ID: {item.game_id_snapshot}
                          </p>
                        )}
                      </div>
                      <AfkCountdown
                        deadlineAt={item.afk_deadline_at}
                        serverRemainingSec={afkTickMap[item.id]}
                      />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* UP NEXT */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-cyan-300">
              <Users className="h-3.5 w-3.5" />
              {t("overlay.upNext")}
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              {t("overlay.totalQueue", { count: snapshot?.queued.length ?? 0 })}
            </span>
          </div>

          {upNext.length === 0 ? (
            <p className="rounded-xl border border-white/5 bg-white/5 px-3 py-2 text-xs text-slate-400">
              {t("overlay.upNextEmpty")}
            </p>
          ) : (
            <div className="space-y-1">
              <AnimatePresence initial={false}>
                {upNext.map((item, idx) => (
                  <motion.div
                    layout
                    key={item.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.18, ease: CRISP_EASE }}
                    className="flex items-center justify-between rounded-xl border border-white/5 bg-white/5 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] font-bold text-slate-400">#{idx + 1}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                          item.tier === "VIP"
                            ? "bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950"
                            : "bg-slate-700 text-slate-200"
                        }`}
                      >
                        {item.tier}
                      </span>
                      <span className="truncate font-semibold text-white">{item.display_name}</span>
                    </div>
                    {item.matches_remaining !== null && item.matches_remaining > 1 && (
                      <span className="shrink-0 font-mono text-[11px] font-bold text-amber-300">
                        {item.matches_remaining}x
                      </span>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
