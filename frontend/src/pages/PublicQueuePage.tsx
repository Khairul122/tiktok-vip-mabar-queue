import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Crown,
  Gamepad2,
  Search,
  Sparkles,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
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

  const [snapshot, setSnapshot] = useState<PublicQueueSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [afkTickMap, setAfkTickMap] = useState<Record<string, number>>({});

  const [searchQuery, setSearchQuery] = useState("");

  // Form klaim ID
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
      setLoadError(err instanceof ApiError ? err.message : "Streamer tidak ditemukan");
    } finally {
      setLoading(false);
    }
  }, [streamerSlug]);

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
        text: `Berhasil! ${entry.display_name} masuk antrian aktif (ID: ${entry.game_id_snapshot ?? gameId}).`,
      });
      setClaimCode("");
      setGameId("");
      setGameNickname("");
      setGameServer("");
      void fetchPublicQueue();
    } catch (err) {
      setClaimResult({
        kind: "err",
        text: err instanceof ApiError ? err.message : "Gagal mengklaim kode VIP",
      });
    } finally {
      setClaimSubmitting(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase().replace(/^@/, "");

  const matchedItems = useMemo(() => {
    if (!snapshot || !normalizedQuery) return [];
    const all: Array<{ section: string; item: PublicQueueItem }> = [
      ...snapshot.in_match.map((item) => ({ section: "Sedang Main", item })),
      ...snapshot.called.map((item) => ({ section: "Dipanggil Lobby", item })),
      ...snapshot.queued.map((item) => ({ section: `Antrian #${item.position}`, item })),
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
  }, [snapshot, normalizedQuery]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 text-sm text-slate-400">
        Memuat antrian mabar...
      </div>
    );
  }

  if (loadError || !snapshot) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center">
          <h1 className="text-lg font-bold text-white mb-2">Streamer Tidak Ditemukan</h1>
          <p className="text-sm text-slate-400">{loadError ?? "Slug streamer tidak valid."}</p>
        </div>
      </div>
    );
  }

  const activeSession = snapshot.active_session;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-10">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/90 px-4 py-4">
        <div className="mx-auto max-w-3xl flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Gamepad2 className="h-5 w-5 text-amber-400 shrink-0" />
              <h1 className="truncate text-base font-bold text-white sm:text-lg">
                {activeSession ? activeSession.title : snapshot.streamer_display_name}
              </h1>
            </div>
            {activeSession ? (
              <p className="mt-0.5 text-xs text-slate-400">
                {snapshot.streamer_display_name} · {activeSession.game_name} · Status:{" "}
                <span className="font-semibold text-emerald-400">{activeSession.status}</span> · Antrian
                Reguler:{" "}
                <span
                  className={
                    activeSession.regular_queue_open
                      ? "text-emerald-300 font-semibold"
                      : "text-rose-300"
                  }
                >
                  {activeSession.regular_queue_open ? "BUKA" : "TUTUP"}
                </span>
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-slate-400">
                @{snapshot.streamer_slug} · Belum ada sesi mabar aktif saat ini
              </p>
            )}
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
              wsStatus === "connected"
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {wsStatus === "connected" ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {wsStatus === "connected" ? "Live" : "Reconnect"}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl p-4 space-y-5">
        {!activeSession ? (
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800 text-amber-400">
              <Gamepad2 className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-white">
              Belum ada sesi mabar aktif saat ini
            </h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Halaman ini terhubung langsung ke{" "}
              <span className="font-semibold text-slate-200">{snapshot.streamer_display_name}</span>.
              Antrian akan muncul otomatis begitu streamer memulai sesi mabar.
            </p>
          </section>
        ) : (
          <>
        {/* Search @username */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-2">
            Cari Giliran Kamu (@username atau nama)
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Ketik @username TikTok atau nickname..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {normalizedQuery && (
            <div className="mt-3 space-y-2">
              {matchedItems.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Tidak ditemukan di antrian aktif. Jika kamu baru kirim gift VIP, isi form klaim ID di bawah.
                </p>
              ) : (
                matchedItems.map(({ section, item }, idx) => (
                  <div
                    key={`${section}-${idx}-${item.display_name}`}
                    className="flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-white">
                        {item.display_name}{" "}
                        {item.tiktok_unique_id_masked && (
                          <span className="font-normal text-slate-300">
                            ({item.tiktok_unique_id_masked})
                          </span>
                        )}
                      </p>
                      <p className="text-amber-300">{section}</p>
                    </div>
                    <div className="text-right">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                        <Clock className="h-3.5 w-3.5 text-amber-400" />~
                        {item.estimated_wait_minutes} mnt
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Claim ID Form */}
        <section className="rounded-2xl border border-amber-500/30 bg-slate-900/70 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <Crown className="h-4 w-4" />
              Klaim ID Game VIP
            </h2>
            {snapshot.waiting_claim_count > 0 && (
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                {snapshot.waiting_claim_count} menunggu klaim
              </span>
            )}
          </div>

          {claimResult && (
            <div
              className={`mb-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                claimResult.kind === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-200"
              }`}
            >
              {claimResult.kind === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />}
              <span>{claimResult.text}</span>
            </div>
          )}

          <form onSubmit={handleClaimSubmit} className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              required
              value={claimCode}
              onChange={(e) => setClaimCode(e.target.value)}
              placeholder="Kode Klaim (6 karakter, mis: A7K9P2)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm uppercase text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              required
              value={gameId}
              onChange={(e) => setGameId(e.target.value)}
              placeholder="ID Game (mis: 12345678(9012))"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              value={gameNickname}
              onChange={(e) => setGameNickname(e.target.value)}
              placeholder="Nickname Game (opsional)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              value={gameServer}
              onChange={(e) => setGameServer(e.target.value)}
              placeholder="Server (opsional)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={claimSubmitting}
              className="sm:col-span-2 rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {claimSubmitting ? "Memproses..." : "Klaim & Masuk Antrian"}
            </button>
          </form>
        </section>

        {/* IN_MATCH & CALLED */}
        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-emerald-500/30 bg-slate-900/70 p-4">
            <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
              Sedang Main ({snapshot.in_match.length})
            </h2>
            {snapshot.in_match.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada pemain di match.</p>
            ) : (
              <div className="space-y-2">
                {snapshot.in_match.map((item, i) => (
                  <PublicRow key={i} item={item} />
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-slate-900/70 p-4">
            <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              Dipanggil Lobby ({snapshot.called.length})
            </h2>
            {snapshot.called.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada yang dipanggil.</p>
            ) : (
              <div className="space-y-2">
                {snapshot.called.map((item, i) => (
                  <PublicRow key={i} item={item} showAfk afkTickMap={afkTickMap} />
                ))}
              </div>
            )}
          </div>
        </section>

        {/* QUEUED */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Users className="h-4 w-4 text-sky-400" />
            Daftar Antrian ({snapshot.queued.length})
          </h2>
          {snapshot.queued.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">Antrian masih kosong.</p>
          ) : (
            <div className="space-y-2">
              {snapshot.queued.map((item) => (
                <PublicRow key={item.position} item={item} showPosition />
              ))}
            </div>
          )}
        </section>
          </>
        )}
      </main>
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
    <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 text-xs">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {showPosition && (
            <span className="font-mono font-bold text-slate-500">#{item.position}</span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              isVip ? "bg-amber-400 text-slate-950" : "bg-slate-800 text-slate-300"
            }`}
          >
            {item.tier}
          </span>
          <span className="truncate font-semibold text-white">{item.display_name}</span>
          {item.tiktok_unique_id_masked && (
            <span className="truncate text-slate-400">{item.tiktok_unique_id_masked}</span>
          )}
        </div>
        {item.game_nickname && (
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            Nick: {item.game_nickname}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showAfk && item.afk_deadline_at && (
          <AfkCountdown deadlineAt={item.afk_deadline_at} />
        )}
        {!showAfk && item.status === "QUEUED" && (
          <span className="text-[11px] text-slate-400">~{item.estimated_wait_minutes} mnt</span>
        )}
        {item.matches_remaining !== null && item.matches_remaining > 0 && (
          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
            {item.matches_remaining}x
          </span>
        )}
      </div>
    </div>
  );
}
