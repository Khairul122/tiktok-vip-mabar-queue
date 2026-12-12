import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Crown, Gamepad2, Sparkles, Users } from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
import { WsClient, type WsConnectionStatus } from "../lib/wsClient";
import type {
  AfkTickPayload,
  QueueSnapshot,
  ServerWsMessage,
  VipJoinedAlertPayload,
} from "../types/api";

export function OverlayPage() {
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
      {/* VIP Joined Toast Alert */}
      {vipAlert && (
        <div
          className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 rounded-2xl border-2 border-amber-400/80 bg-slate-950/90 px-6 py-4 shadow-[0_0_30px_rgba(245,158,11,0.35)] backdrop-blur-md transition-all ${
            isCompact ? "max-w-sm px-4 py-3" : "min-w-[420px]"
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-slate-950">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-400">
                VIP Mabar Bergabung!
              </p>
              <p className="truncate text-base font-extrabold text-white">
                {vipAlert.display_name} · {vipAlert.package_label} ({vipAlert.matches_total} Match)
              </p>
              {vipAlert.status === "WAITING_CLAIM" && vipAlert.claim_code && (
                <p className="mt-0.5 text-xs font-medium text-amber-200">
                  Ketik !id &lt;ID_Game&gt; &lt;Nick&gt; atau pakai kode klaim: {vipAlert.claim_code}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Overlay Widget */}
      <div
        className={`rounded-2xl border border-white/15 bg-slate-950/80 backdrop-blur-md shadow-2xl ${
          isCompact ? "w-[340px] p-3.5 space-y-3" : "w-[440px] p-5 space-y-4"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Gamepad2 className="h-4 w-4 text-amber-400 shrink-0" />
              <h1 className="truncate text-sm font-extrabold tracking-wide text-white">
                {snapshot?.session.title ??
                  (standbyName ? `${standbyName} · Standby` : "Antrian Mabar VIP")}
              </h1>
            </div>
            {snapshot && (
              <p className="text-[11px] text-slate-300">
                {snapshot.session.game_name} · Reguler{" "}
                {snapshot.session.regular_queue_open === 1 ? "BUKA" : "TUTUP"}
              </p>
            )}
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              wsStatus === "connected"
                ? "bg-emerald-500/25 text-emerald-300"
                : "bg-rose-500/25 text-rose-300"
            }`}
          >
            {wsStatus === "connected" ? "LIVE" : wsStatus}
          </span>
        </div>

        {/* IN_MATCH */}
        <div>
          <h2 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            Sedang Main ({snapshot?.in_match.length ?? 0})
          </h2>
          {!snapshot || snapshot.in_match.length === 0 ? (
            <p className="rounded-lg bg-white/5 px-3 py-2 text-xs text-slate-400">
              Menunggu match dimulai...
            </p>
          ) : (
            <div className="space-y-1.5">
              {snapshot.in_match.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        item.tier === "VIP"
                          ? "bg-amber-400 text-slate-950"
                          : "bg-slate-700 text-slate-200"
                      }`}
                    >
                      {item.tier}
                    </span>
                    <span className="truncate font-semibold text-white">
                      {item.game_nickname_snapshot || item.display_name}
                    </span>
                  </div>
                  {item.matches_remaining !== null && (
                    <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                      Sisa {item.matches_remaining}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* CALLED */}
        {snapshot && snapshot.called.length > 0 && (
          <div>
            <h2 className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-400">
              <Sparkles className="h-3.5 w-3.5" />
              Dipanggil Masuk Lobby ({snapshot.called.length})
            </h2>
            <div className="space-y-1.5">
              {snapshot.called.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          item.tier === "VIP"
                            ? "bg-amber-400 text-slate-950"
                            : "bg-slate-700 text-slate-200"
                        }`}
                      >
                        {item.tier}
                      </span>
                      <span className="truncate font-bold text-white">{item.display_name}</span>
                    </div>
                    {!isCompact && item.game_id_snapshot && (
                      <p className="mt-0.5 truncate font-mono text-[11px] text-amber-100/80">
                        ID: {item.game_id_snapshot}
                      </p>
                    )}
                  </div>
                  <AfkCountdown
                    deadlineAt={item.afk_deadline_at}
                    serverRemainingSec={afkTickMap[item.id]}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* UP NEXT */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-sky-300">
              <Users className="h-3.5 w-3.5" />
              Berikutnya (Up Next)
            </h2>
            <span className="text-[11px] text-slate-400">
              Total antri: {snapshot?.queued.length ?? 0}
            </span>
          </div>

          {upNext.length === 0 ? (
            <p className="rounded-lg bg-white/5 px-3 py-2 text-xs text-slate-400">
              Antrian berikutnya kosong.
            </p>
          ) : (
            <div className="space-y-1">
              {upNext.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[11px] text-slate-400">#{idx + 1}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        item.tier === "VIP"
                          ? "bg-amber-400/90 text-slate-950"
                          : "bg-slate-700 text-slate-200"
                      }`}
                    >
                      {item.tier}
                    </span>
                    <span className="truncate font-medium text-white">{item.display_name}</span>
                  </div>
                  {item.matches_remaining !== null && item.matches_remaining > 1 && (
                    <span className="text-[11px] text-amber-300 shrink-0">
                      {item.matches_remaining}x
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
