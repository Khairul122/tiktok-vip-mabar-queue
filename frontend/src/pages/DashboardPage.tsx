import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  Ban,
  CheckCircle2,
  Copy,
  Crown,
  ExternalLink,
  Flag,
  LogOut,
  Package,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  SkipForward,
  Sliders,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { AfkCountdown } from "../components/AfkCountdown";
import {
  api,
  ApiError,
  clearAuthSession,
  getStoredProfile,
  getStoredToken,
  updateStoredProfile,
  type StoredAuthProfile,
} from "../lib/apiClient";
import { WsClient, type WsConnectionStatus } from "../lib/wsClient";
import type {
  AfkTickPayload,
  IngestorStatusPayload,
  MatchRequeueMode,
  QueueEntryView,
  QueueSnapshot,
  QueueTier,
  ServerWsMessage,
  StreamSession,
  VipJoinedAlertPayload,
  VipPackage,
} from "../types/api";

const SESSION_KEY_PREFIX = "mabar_active_session_";

type QueueTab = "queued" | "on_hold" | "waiting_claim";

export function DashboardPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [profile, setProfile] = useState<StoredAuthProfile | null>(() => getStoredProfile());

  const [sessions, setSessions] = useState<StreamSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionId, setSessionId] = useState<string>("");
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
  const [ingestorStatus, setIngestorStatus] = useState<IngestorStatusPayload | null>(null);
  const [ingestorBusy, setIngestorBusy] = useState(false);
  const [afkTickMap, setAfkTickMap] = useState<Record<string, number>>({});
  const [activeTab, setActiveTab] = useState<QueueTab>("queued");
  const [callCount, setCallCount] = useState<number>(4);

  const [toast, setToast] = useState<{ kind: "ok" | "err" | "vip"; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: "ok" | "err" | "vip", text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const [showCreateSession, setShowCreateSession] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showPackagesModal, setShowPackagesModal] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const [showEndModal, setShowEndModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<QueueEntryView | null>(null);
  const [banTarget, setBanTarget] = useState<QueueEntryView | null>(null);

  const [newTitle, setNewTitle] = useState("Mabar Push Rank Malam");
  const [newGame, setNewGame] = useState("Mobile Legends");
  const [newSlug, setNewSlug] = useState("");
  const [newPartySize, setNewPartySize] = useState(4);
  const [newAfkSec, setNewAfkSec] = useState(60);
  const [newRatio, setNewRatio] = useState(3);
  const [newRequeueMode, setNewRequeueMode] = useState<MatchRequeueMode>("requeue_tail");

  const [editGameId, setEditGameId] = useState("");
  const [editNickname, setEditNickname] = useState("");
  const [editServer, setEditServer] = useState("");
  const [editSortOrder, setEditSortOrder] = useState("");

  const [manDisplayName, setManDisplayName] = useState("");
  const [manTiktokHandle, setManTiktokHandle] = useState("");
  const [manGameId, setManGameId] = useState("");
  const [manGameNick, setManGameNick] = useState("");
  const [manTier, setManTier] = useState<QueueTier>("VIP");
  const [manMatches, setManMatches] = useState(1);
  const [manNotes, setManNotes] = useState("");

  const [banReason, setBanReason] = useState("Spam / melanggar aturan mabar");
  const [carryOverTitle, setCarryOverTitle] = useState("");

  const [packages, setPackages] = useState<VipPackage[]>([]);
  const [pkgSource, setPkgSource] = useState("tiktok_gift");
  const [pkgTrigger, setPkgTrigger] = useState("");
  const [pkgMinAmount, setPkgMinAmount] = useState(0);
  const [pkgLabel, setPkgLabel] = useState("");
  const [pkgWeight, setPkgWeight] = useState(100);
  const [pkgMatches, setPkgMatches] = useState(1);

  const [setPartySize, setSetPartySize] = useState(4);
  const [setAfkSec, setSetAfkSec] = useState(60);
  const [setRatio, setSetRatio] = useState(3);
  const [setMaxHold, setSetMaxHold] = useState(2);
  const [setSkipConsumes, setSetSkipConsumes] = useState(true);
  const [setRequeueMode, setSetRequeueMode] = useState<MatchRequeueMode>("requeue_tail");

  const refreshSessions = useCallback(
    async (preferSessionId?: string) => {
      setLoadingSessions(true);
      try {
        const list = await api.listSessions();
        setSessions(list);
        if (list.length === 0) {
          setSessionId("");
          setSnapshot(null);
          return;
        }
        const preferred =
          (preferSessionId && list.find((s) => s.id === preferSessionId)) ||
          list.find((s) => s.status === "LIVE" || s.status === "PAUSED") ||
          list[0];
        if (preferred) {
          setSessionId(preferred.id);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          clearAuthSession();
          setToken(null);
          setProfile(null);
          navigate("/login", { replace: true });
        }
      } finally {
        setLoadingSessions(false);
      }
    },
    [navigate]
  );

  useEffect(() => {
    if (!token) {
      navigate("/login", { replace: true });
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const claims = await api.me();
        if (cancelled) return;
        updateStoredProfile({
          role: claims.role,
          streamer_id: claims.streamer_id,
          streamer_slug: claims.streamer_slug,
          username: claims.username,
          overlay_token: claims.overlay_token,
        });
        setProfile(getStoredProfile());

        const savedSid =
          localStorage.getItem(`${SESSION_KEY_PREFIX}${claims.streamer_id}`) ?? undefined;
        await refreshSessions(savedSid);

        if (claims.role === "STREAMER") {
          try {
            const integ = await api.getIntegrations();
            if (!cancelled) {
              setIngestorStatus({
                source: "tiktok",
                status: integ.ingestor_status,
                message: integ.ingestor_last_error,
              });
            }
          } catch {
            // Abaikan error non-kritis
          }
        }
      } catch {
        if (!cancelled) {
          clearAuthSession();
          setToken(null);
          setProfile(null);
          navigate("/login", { replace: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, navigate, refreshSessions]);

  const loadSnapshot = useCallback(
    async (sid: string) => {
      if (!sid) return;
      setLoadingQueue(true);
      try {
        const data = await api.getQueue(sid);
        setSnapshot(data);
        setCallCount(data.session.party_size);
        if (profile?.streamer_id) {
          localStorage.setItem(`${SESSION_KEY_PREFIX}${profile.streamer_id}`, sid);
        }
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "Gagal memuat snapshot antrian";
        showToast("err", msg);
      } finally {
        setLoadingQueue(false);
      }
    },
    [profile?.streamer_id, showToast]
  );

  useEffect(() => {
    if (!token || !sessionId) return;

    void loadSnapshot(sessionId);

    const client = new WsClient({
      path: `/ws/dashboard/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`,
      onStatusChange: setWsStatus,
      onMessage: (msg: ServerWsMessage) => {
        if (msg.type === "queue.snapshot" && msg.payload) {
          const snap = msg.payload as QueueSnapshot;
          setSnapshot(snap);
          setAfkTickMap({});
        } else if (msg.type === "queue.afk_tick" || msg.type === "queue.afk_expired") {
          const p = msg.payload as AfkTickPayload;
          if (p && p.entry_id) {
            setAfkTickMap((prev) => ({ ...prev, [p.entry_id]: p.remaining_sec }));
          }
        } else if (msg.type === "alert.vip_joined") {
          const p = msg.payload as VipJoinedAlertPayload;
          if (p) {
            showToast(
              "vip",
              `VIP Baru: ${p.display_name} (${p.package_label} · ${p.matches_total} match)`
            );
          }
        } else if (msg.type === "ingestor.status") {
          const p = msg.payload as IngestorStatusPayload;
          if (p) {
            setIngestorStatus(p);
          }
        }
      },
    });

    client.connect();
    return () => {
      client.close();
    };
  }, [token, sessionId, loadSnapshot, showToast]);

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Abaikan jika token sudah expired
    }
    clearAuthSession();
    setToken(null);
    setProfile(null);
    setSnapshot(null);
    setSessionId("");
    navigate("/login", { replace: true });
  }

  async function handleToggleIngestor() {
    setIngestorBusy(true);
    try {
      const isConnected =
        ingestorStatus?.status === "CONNECTED" || ingestorStatus?.status === "CONNECTING";
      if (isConnected) {
        const res = await api.stopIngestor();
        setIngestorStatus({ source: "tiktok", status: res.status });
        showToast("ok", "TikTok Live Ingestor diputuskan.");
      } else {
        const res = await api.startIngestor();
        setIngestorStatus({
          source: "tiktok",
          status: res.status,
          message: res.warning ?? null,
        });
        if (res.warning) {
          showToast("err", `Ingestor ${res.status}: ${res.warning}`);
        } else {
          showToast("ok", `Menghubungkan ke ${res.tiktok_unique_id ?? "TikTok Live"}...`);
        }
      }
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal mengubah status ingestor");
    } finally {
      setIngestorBusy(false);
    }
  }

  async function handleCreateSession(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createSession({
        title: newTitle.trim(),
        game_name: newGame.trim(),
        session_code: newSlug.trim() || undefined,
        party_size: newPartySize,
        afk_timeout_sec: newAfkSec,
        vip_to_regular_ratio: newRatio,
        match_requeue_mode: newRequeueMode,
      });
      setSessions((prev) => [created, ...prev]);
      setSessionId(created.id);
      setShowCreateSession(false);
      showToast("ok", `Sesi "${created.title}" dibuat (${created.session_code})`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal membuat sesi");
    }
  }

  async function runAction(fn: () => Promise<unknown>, okMsg: string) {
    try {
      await fn();
      showToast("ok", okMsg);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Aksi gagal dijalankan");
    }
  }

  async function handleToggleRegular() {
    if (!snapshot) return;
    const nextOpen = snapshot.session.regular_queue_open !== 1;
    await runAction(
      () => api.updateSession(snapshot.session.id, { regular_queue_open: nextOpen }),
      nextOpen ? "Antrian Reguler dibuka" : "Antrian Reguler ditutup"
    );
  }

  async function handleTogglePause() {
    if (!snapshot) return;
    const nextStatus = snapshot.session.status === "PAUSED" ? "LIVE" : "PAUSED";
    await runAction(
      () => api.updateSession(snapshot.session.id, { status: nextStatus }),
      nextStatus === "PAUSED" ? "Sesi dijeda (PAUSED)" : "Sesi dilanjutkan (LIVE)"
    );
  }

  function openSettingsModal() {
    if (!snapshot) return;
    const s = snapshot.session;
    setSetPartySize(s.party_size);
    setSetAfkSec(s.afk_timeout_sec);
    setSetRatio(s.vip_to_regular_ratio);
    setSetMaxHold(s.max_hold_count);
    setSetSkipConsumes(s.skip_consumes_match === 1);
    setSetRequeueMode(
      s.match_requeue_mode === "consecutive" ? "consecutive" : "requeue_tail"
    );
    setShowSettingsModal(true);
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!snapshot) return;
    await runAction(async () => {
      await api.updateSession(snapshot.session.id, {
        party_size: setPartySize,
        afk_timeout_sec: setAfkSec,
        vip_to_regular_ratio: setRatio,
        max_hold_count: setMaxHold,
        skip_consumes_match: setSkipConsumes,
        match_requeue_mode: setRequeueMode,
      });
      setShowSettingsModal(false);
    }, "Pengaturan sesi diperbarui");
  }

  async function openPackagesModal() {
    setShowPackagesModal(true);
    try {
      const list = await api.listPackages();
      setPackages(list);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal memuat paket VIP");
    }
  }

  async function handleCreatePackage(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createPackage({
        source_type: pkgSource,
        trigger_key: pkgTrigger.trim(),
        min_amount: pkgMinAmount,
        label: pkgLabel.trim(),
        tier_weight: pkgWeight,
        matches_granted: pkgMatches,
      });
      setPackages((prev) => [...prev, created]);
      setPkgTrigger("");
      setPkgLabel("");
      showToast("ok", `Paket "${created.label}" ditambahkan`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal menambah paket");
    }
  }

  async function handleTogglePackageActive(pkg: VipPackage) {
    try {
      const updated = await api.updatePackage(pkg.id, {
        is_active: pkg.is_active !== 1,
      });
      setPackages((prev) => prev.map((p) => (p.id === pkg.id ? updated : p)));
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal memperbarui paket");
    }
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
    }, "Pemain ditambahkan ke antrian");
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
    }, "Data pemain diperbarui");
  }

  async function handleConfirmBan(e: FormEvent) {
    e.preventDefault();
    if (!banTarget) return;
    await runAction(async () => {
      await api.banPlayer(banTarget.player_id, banReason);
      setBanTarget(null);
    }, `${banTarget.display_name} diblokir`);
  }

  async function handleEndSession(e: FormEvent) {
    e.preventDefault();
    if (!snapshot) return;
    try {
      const res = await api.endSession(snapshot.session.id, carryOverTitle);
      setShowEndModal(false);
      setCarryOverTitle("");
      if (res.new_session) {
        await refreshSessions(res.new_session.id);
        showToast(
          "ok",
          `Sesi diakhiri. ${res.carried_entries} antrian dipindahkan ke "${res.new_session.title}"`
        );
      } else {
        await refreshSessions(res.ended_session.id);
        setSnapshot((prev) => (prev ? { ...prev, session: res.ended_session } : null));
        showToast("ok", "Sesi diakhiri");
      }
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Gagal mengakhiri sesi");
    }
  }

  function copyLink(path: string, label: string) {
    const url = `${window.location.origin}${path}`;
    void navigator.clipboard.writeText(url);
    showToast("ok", `Tautan ${label} disalin`);
  }

  const publicUrlPath = useMemo(
    () => (profile?.streamer_slug ? `/q/${profile.streamer_slug}` : null),
    [profile?.streamer_slug]
  );
  const overlayUrlPath = useMemo(
    () => (profile?.overlay_token ? `/overlay/${profile.overlay_token}` : null),
    [profile?.overlay_token]
  );
  const isStreamer = profile?.role === "STREAMER";
  const isIngestorActive =
    ingestorStatus?.status === "CONNECTED" || ingestorStatus?.status === "CONNECTING";

  if (!token) {
    return null;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold text-white sm:text-base">
                  {snapshot?.session.title ?? "Dashboard Antrian Mabar"}
                </h1>
                {snapshot && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      snapshot.session.status === "LIVE"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : snapshot.session.status === "PAUSED"
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-slate-700 text-slate-300"
                    }`}
                  >
                    {snapshot.session.status}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                {profile?.username} ({profile?.role})
                {snapshot ? ` · ${snapshot.session.game_name} · Party ${snapshot.session.party_size}` : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Session Switcher */}
            {sessions.length > 0 && (
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                aria-label="Pilih Sesi"
                className="max-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-white focus:border-amber-400 focus:outline-none"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.status}] {s.title}
                  </option>
                ))}
              </select>
            )}

            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                wsStatus === "connected"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : wsStatus === "connecting"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {wsStatus === "connected" ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              WS
            </span>

            {/* Ingestor Status + Connect/Disconnect */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-0.5">
              <span
                title={ingestorStatus?.message ?? "Status konektor TikTok Live"}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                  ingestorStatus?.status === "CONNECTED"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : ingestorStatus?.status === "CONNECTING"
                      ? "bg-amber-500/15 text-amber-300"
                      : ingestorStatus?.status === "DEGRADED"
                        ? "bg-rose-500/15 text-rose-300"
                        : "text-slate-300"
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                {ingestorStatus?.status ?? "STOPPED"}
              </span>
              <button
                type="button"
                disabled={ingestorBusy}
                onClick={handleToggleIngestor}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50 ${
                  isIngestorActive
                    ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                    : "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                }`}
              >
                <Power className="h-3 w-3" />
                {ingestorBusy ? "..." : isIngestorActive ? "Disconnect" : "Connect"}
              </button>
            </div>

            {isStreamer && (
              <>
                <button
                  onClick={openPackagesModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-700"
                >
                  <Package className="h-3.5 w-3.5 text-amber-400" />
                  Paket VIP
                </button>
                <Link
                  to="/dashboard/settings"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-700"
                >
                  <Sliders className="h-3.5 w-3.5 text-sky-400" />
                  Pengaturan
                </Link>
              </>
            )}

            <button
              onClick={() => setShowCreateSession(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Sesi Baru
            </button>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Keluar
            </button>
          </div>
        </div>
        {(publicUrlPath || overlayUrlPath) && (
          <div className="border-t border-slate-800/80 bg-slate-950/60 px-4 py-1.5">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 text-[11px] text-slate-400">
              {publicUrlPath && (
                <span className="inline-flex items-center gap-1.5">
                  Link Penonton:
                  <a
                    href={publicUrlPath}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-sky-400 hover:underline inline-flex items-center gap-1"
                  >
                    {publicUrlPath} <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => copyLink(publicUrlPath, "Link Antrian Penonton")}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 inline-flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" /> Salin
                  </button>
                </span>
              )}
              {overlayUrlPath && (
                <span className="inline-flex items-center gap-1.5">
                  OBS Overlay:
                  <a
                    href={overlayUrlPath}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-amber-400 hover:underline inline-flex items-center gap-1"
                  >
                    /overlay/... <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => copyLink(overlayUrlPath, "URL OBS Overlay")}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 inline-flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" /> Salin
                  </button>
                </span>
              )}
            </div>
          </div>
        )}
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm">
          <div
            className={`rounded-xl border px-4 py-3 text-sm font-medium shadow-xl ${
              toast.kind === "vip"
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200 backdrop-blur"
                : toast.kind === "err"
                  ? "border-rose-500/50 bg-rose-950/90 text-rose-200"
                  : "border-emerald-500/50 bg-emerald-950/90 text-emerald-200"
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl p-4 space-y-5">
        {!snapshot && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
            <h2 className="text-base font-semibold text-white mb-2">
              {loadingSessions || loadingQueue
                ? "Memuat sesi mabar..."
                : "Belum ada sesi mabar aktif"}
            </h2>
            <p className="text-sm text-slate-400 mb-4">
              {sessions.length > 0
                ? "Pilih sesi dari dropdown di header atau buat sesi mabar baru."
                : "Buat sesi mabar baru untuk mulai menerima antrian VIP dan Reguler."}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => setShowCreateSession(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
              >
                <Plus className="h-4 w-4" />
                Buat Sesi Baru
              </button>
              <button
                type="button"
                onClick={() => void refreshSessions()}
                disabled={loadingSessions}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium hover:bg-slate-700"
              >
                <RefreshCw className={`h-4 w-4 ${loadingSessions ? "animate-spin" : ""}`} />
                Muat Ulang Daftar Sesi
              </button>
            </div>
          </div>
        )}

        {snapshot && (
          <>
            <section className="grid gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:grid-cols-12 lg:items-center">
              <div className="flex flex-wrap items-center gap-2 lg:col-span-7">
                <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-1">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={callCount}
                    onChange={(e) => setCallCount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-12 bg-transparent text-center text-sm font-semibold text-white focus:outline-none"
                    aria-label="Jumlah pemain dipanggil"
                  />
                  <button
                    onClick={() =>
                      runAction(
                        () => api.callNext(snapshot.session.id, callCount),
                        `Memanggil ${callCount} pemain berikutnya`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Call Next
                  </button>
                </div>

                {snapshot.called.length > 0 && (
                  <button
                    onClick={() =>
                      runAction(
                        () =>
                          api.batchStart(
                            snapshot.session.id,
                            snapshot.called.map((c) => c.id)
                          ),
                        `Memulai match dengan ${snapshot.called.length} pemain`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Start All Called ({snapshot.called.length})
                  </button>
                )}

                {snapshot.in_match.length > 0 && (
                  <button
                    onClick={() =>
                      runAction(
                        () => api.finishMatch(snapshot.session.id),
                        "Match selesai & kuota VIP diperbarui"
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Finish Match ({snapshot.in_match.length})
                  </button>
                )}

                <button
                  onClick={() => setShowManualModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium hover:bg-slate-700"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Tambah Manual
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:col-span-5 lg:justify-end">
                <button
                  onClick={handleToggleRegular}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                    snapshot.session.regular_queue_open === 1
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-slate-700 bg-slate-800 text-slate-400"
                  }`}
                >
                  Reguler: {snapshot.session.regular_queue_open === 1 ? "BUKA" : "TUTUP"}
                </button>

                <button
                  onClick={handleTogglePause}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-700"
                >
                  {snapshot.session.status === "PAUSED" ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-emerald-400" /> Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-amber-400" /> Pause
                    </>
                  )}
                </button>

                <button
                  onClick={openSettingsModal}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-700"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Aturan
                </button>

                <button
                  onClick={() => setShowEndModal(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Akhiri
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-3 text-xs text-slate-400 lg:col-span-12">
                <span>
                  Session ID: <code className="text-slate-200">{snapshot.session.id}</code>
                </span>
                {publicUrlPath && (
                  <span className="inline-flex items-center gap-1.5">
                    Publik:
                    <a
                      href={publicUrlPath}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:underline inline-flex items-center gap-1"
                    >
                      {publicUrlPath} <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      onClick={() => copyLink(publicUrlPath, "Halaman Publik")}
                      className="rounded p-1 hover:bg-slate-800"
                      title="Salin URL Publik"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {overlayUrlPath && (
                  <span className="inline-flex items-center gap-1.5">
                    OBS Overlay:
                    <a
                      href={overlayUrlPath}
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-400 hover:underline inline-flex items-center gap-1"
                    >
                      /overlay/... <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      onClick={() => copyLink(overlayUrlPath, "OBS Overlay")}
                      className="rounded p-1 hover:bg-slate-800"
                      title="Salin URL Overlay"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </span>
                )}
                <button
                  onClick={() => loadSnapshot(snapshot.session.id)}
                  className="ml-auto inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingQueue ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </section>

            <section className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-emerald-500/30 bg-slate-900/70 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                    <Activity className="h-4 w-4" />
                    SEDANG MAIN (IN MATCH · {snapshot.in_match.length})
                  </h2>
                </div>
                {snapshot.in_match.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                    Belum ada pemain di dalam match.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {snapshot.in_match.map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        onEdit={() => openEditModal(entry)}
                        onBan={() => setBanTarget(entry)}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-amber-500/30 bg-slate-900/70 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-amber-300">
                    <Sparkles className="h-4 w-4" />
                    DIPANGGIL (CALLED · {snapshot.called.length})
                  </h2>
                </div>
                {snapshot.called.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                    Tekan Call Next untuk memanggil pemain ke lobby.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {snapshot.called.map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        serverRemainingSec={afkTickMap[entry.id]}
                        onStart={() =>
                          runAction(() => api.startEntry(entry.id), `${entry.display_name} masuk match`)
                        }
                        onHold={() =>
                          runAction(() => api.holdEntry(entry.id), `${entry.display_name} di-hold`)
                        }
                        onSkip={() =>
                          runAction(() => api.skipEntry(entry.id), `${entry.display_name} di-skip`)
                        }
                        onEdit={() => openEditModal(entry)}
                        onBan={() => setBanTarget(entry)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
                <button
                  onClick={() => setActiveTab("queued")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "queued"
                      ? "bg-amber-500 text-slate-950"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  Antrian Aktif ({snapshot.queued.length})
                </button>
                <button
                  onClick={() => setActiveTab("on_hold")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "on_hold"
                      ? "bg-amber-500 text-slate-950"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Ditahan / Hold ({snapshot.on_hold.length})
                </button>
                <button
                  onClick={() => setActiveTab("waiting_claim")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "waiting_claim"
                      ? "bg-amber-500 text-slate-950"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  Menunggu Klaim ID ({snapshot.waiting_claim.length})
                </button>
              </div>

              {activeTab === "queued" && (
                <div className="space-y-2">
                  {snapshot.queued.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      Antrian kosong.
                    </p>
                  ) : (
                    snapshot.queued.map((entry, idx) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        index={idx + 1}
                        onEdit={() => openEditModal(entry)}
                        onBan={() => setBanTarget(entry)}
                      />
                    ))
                  )}
                </div>
              )}

              {activeTab === "on_hold" && (
                <div className="space-y-2">
                  {snapshot.on_hold.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      Tidak ada pemain di daftar hold.
                    </p>
                  ) : (
                    snapshot.on_hold.map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        onRequeue={() =>
                          runAction(
                            () => api.requeueEntry(entry.id),
                            `${entry.display_name} dikembalikan ke antrian`
                          )
                        }
                        onSkip={() =>
                          runAction(() => api.skipEntry(entry.id), `${entry.display_name} di-skip`)
                        }
                        onEdit={() => openEditModal(entry)}
                        onBan={() => setBanTarget(entry)}
                      />
                    ))
                  )}
                </div>
              )}

              {activeTab === "waiting_claim" && (
                <div className="space-y-2">
                  {snapshot.waiting_claim.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      Semua VIP sudah mengisi ID Game.
                    </p>
                  ) : (
                    snapshot.waiting_claim.map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        showClaimCode
                        onEdit={() => openEditModal(entry)}
                        onBan={() => setBanTarget(entry)}
                      />
                    ))
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {showCreateSession && (
        <Modal title="Buat Sesi Live Baru" onClose={() => setShowCreateSession(false)}>
          <form onSubmit={handleCreateSession} className="space-y-3">
            <InputField label="Judul Sesi" value={newTitle} onChange={setNewTitle} required />
            <InputField label="Nama Game" value={newGame} onChange={setNewGame} required />
            <InputField
              label="Slug Publik (opsional, untuk /q/:slug)"
              value={newSlug}
              onChange={setNewSlug}
              placeholder="otomatis jika kosong"
            />
            <div className="grid grid-cols-3 gap-2">
              <NumberField label="Party Size" value={newPartySize} onChange={setNewPartySize} min={1} max={10} />
              <NumberField label="AFK (detik)" value={newAfkSec} onChange={setNewAfkSec} min={15} max={300} />
              <NumberField label="Rasio VIP:Reg" value={newRatio} onChange={setNewRatio} min={0} max={20} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Mode Re-queue Multi-Match VIP
              </label>
              <select
                value={newRequeueMode}
                onChange={(e) => setNewRequeueMode(e.target.value as MatchRequeueMode)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="requeue_tail">Antri Ulang di Ekor VIP (requeue_tail)</option>
                <option value="consecutive">Main Beruntun (consecutive)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateSession(false)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Buat & Mulai LIVE
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showSettingsModal && (
        <Modal title="Aturan Sesi" onClose={() => setShowSettingsModal(false)}>
          <form onSubmit={handleSaveSettings} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="Party Size" value={setPartySize} onChange={setSetPartySize} min={1} max={10} />
              <NumberField label="Timeout AFK (detik)" value={setAfkSec} onChange={setSetAfkSec} min={15} max={300} />
              <NumberField label="Rasio VIP : Reguler (0=VIP terus)" value={setRatio} onChange={setSetRatio} min={0} max={20} />
              <NumberField label="Maksimal Hold" value={setMaxHold} onChange={setSetMaxHold} min={0} max={10} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Mode Multi-Match VIP</label>
              <select
                value={setRequeueMode}
                onChange={(e) => setSetRequeueMode(e.target.value as MatchRequeueMode)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="requeue_tail">Antri Ulang di Ekor VIP</option>
                <option value="consecutive">Main Beruntun</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={setSkipConsumes}
                onChange={(e) => setSetSkipConsumes(e.target.checked)}
                className="rounded border-slate-600"
              />
              Skip mengurangi 1 sisa match VIP
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Simpan Pengaturan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showPackagesModal && (
        <Modal title="Paket VIP (Gift / Donasi)" onClose={() => setShowPackagesModal(false)}>
          <div className="space-y-4">
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {packages.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada paket VIP terdaftar.</p>
              ) : (
                packages.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">{pkg.label}</p>
                      <p className="text-slate-400">
                        {pkg.source_type} · trigger: <code>{pkg.trigger_key}</code> · min:{" "}
                        {pkg.min_amount} · {pkg.matches_granted} match (weight {pkg.tier_weight})
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleTogglePackageActive(pkg)}
                        className={`rounded px-2 py-1 font-medium ${
                          pkg.is_active === 1
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {pkg.is_active === 1 ? "Aktif" : "Nonaktif"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.deletePackage(pkg.id);
                            setPackages((prev) => prev.filter((p) => p.id !== pkg.id));
                            showToast("ok", `Paket "${pkg.label}" dihapus`);
                          } catch (err) {
                            showToast(
                              "err",
                              err instanceof ApiError ? err.message : "Gagal menghapus paket"
                            );
                          }
                        }}
                        title="Hapus Paket"
                        className="rounded border border-rose-500/30 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleCreatePackage} className="space-y-2.5 border-t border-slate-800 pt-3">
              <h4 className="text-xs font-semibold text-slate-300">Tambah Paket Baru</h4>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={pkgSource}
                  onChange={(e) => setPkgSource(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value="tiktok_gift">tiktok_gift</option>
                  <option value="saweria">saweria</option>
                  <option value="sociabuzz">sociabuzz</option>
                  <option value="tikfinity">tikfinity</option>
                </select>
                <input
                  type="text"
                  required
                  value={pkgTrigger}
                  onChange={(e) => setPkgTrigger(e.target.value)}
                  placeholder="Trigger (mis: Rose / *)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                />
              </div>
              <input
                type="text"
                required
                value={pkgLabel}
                onChange={(e) => setPkgLabel(e.target.value)}
                placeholder="Label paket (mis: Paket Hemat 2 Match)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
              />
              <div className="grid grid-cols-3 gap-2">
                <NumberField label="Min Koin/IDR" value={pkgMinAmount} onChange={setPkgMinAmount} min={0} />
                <NumberField label="Jumlah Match" value={pkgMatches} onChange={setPkgMatches} min={1} />
                <NumberField label="Tier Weight" value={pkgWeight} onChange={setPkgWeight} min={1} />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Simpan Paket VIP
              </button>
            </form>
          </div>
        </Modal>
      )}

      {showManualModal && (
        <Modal title="Tambah Pemain Manual" onClose={() => setShowManualModal(false)}>
          <form onSubmit={handleManualAdd} className="space-y-3">
            <InputField label="Nama Tampilan" value={manDisplayName} onChange={setManDisplayName} required />
            <InputField label="Username TikTok (opsional)" value={manTiktokHandle} onChange={setManTiktokHandle} placeholder="@username" />
            <div className="grid grid-cols-2 gap-2">
              <InputField label="ID Game" value={manGameId} onChange={setManGameId} placeholder="123456(7890)" />
              <InputField label="Nickname Game" value={manGameNick} onChange={setManGameNick} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Tier</label>
                <select
                  value={manTier}
                  onChange={(e) => setManTier(e.target.value as QueueTier)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="VIP">VIP</option>
                  <option value="REGULAR">REGULAR</option>
                </select>
              </div>
              {manTier === "VIP" && (
                <NumberField label="Jatah Match" value={manMatches} onChange={setManMatches} min={1} max={20} />
              )}
            </div>
            <InputField label="Catatan (opsional)" value={manNotes} onChange={setManNotes} />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Tambahkan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editingEntry && (
        <Modal title={`Edit Data: ${editingEntry.display_name}`} onClose={() => setEditingEntry(null)}>
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <InputField label="ID Game" value={editGameId} onChange={setEditGameId} />
            <InputField label="Nickname Game" value={editNickname} onChange={setEditNickname} />
            <InputField label="Server Game" value={editServer} onChange={setEditServer} />
            <InputField label="Sort Order (Prioritas Urutan)" value={editSortOrder} onChange={setEditSortOrder} />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {banTarget && (
        <Modal title={`Blokir ${banTarget.display_name}?`} onClose={() => setBanTarget(null)}>
          <form onSubmit={handleConfirmBan} className="space-y-3">
            <p className="text-xs text-slate-400">
              Pemain yang diblokir tidak dapat mendaftar ulang melalui chat atau klaim di sesi Anda.
            </p>
            <InputField label="Alasan Blokir" value={banReason} onChange={setBanReason} />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBanTarget(null)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
              >
                Blokir Pemain
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showEndModal && (
        <Modal title="Akhiri Sesi Mabar" onClose={() => setShowEndModal(false)}>
          <form onSubmit={handleEndSession} className="space-y-3">
            <p className="text-xs text-slate-400">
              Isi judul sesi baru di bawah jika ingin melakukan <strong>Carry-Over</strong> sisa antrian dan sisa match VIP ke sesi berikutnya. Kosongkan untuk menutup tanpa carry-over.
            </p>
            <InputField
              label="Judul Sesi Baru untuk Carry-Over (opsional)"
              value={carryOverTitle}
              onChange={setCarryOverTitle}
              placeholder="Contoh: Mabar Sesi 2"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEndModal(false)}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400"
              >
                {carryOverTitle.trim() ? "Akhiri & Carry-Over" : "Akhiri Sesi"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

interface EntryCardProps {
  entry: QueueEntryView;
  index?: number;
  serverRemainingSec?: number;
  showClaimCode?: boolean;
  onStart?: () => void;
  onHold?: () => void;
  onRequeue?: () => void;
  onSkip?: () => void;
  onEdit?: () => void;
  onBan?: () => void;
}

function EntryCard({
  entry,
  index,
  serverRemainingSec,
  showClaimCode,
  onStart,
  onHold,
  onRequeue,
  onSkip,
  onEdit,
  onBan,
}: EntryCardProps) {
  const isVip = entry.tier === "VIP";

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/90 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {index !== undefined && (
            <span className="font-mono text-xs font-bold text-slate-500">#{index}</span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
              isVip
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : "bg-slate-800 text-slate-300 border border-slate-700"
            }`}
          >
            {entry.tier}
          </span>
          <span className="truncate text-sm font-semibold text-white">{entry.display_name}</span>
          {entry.tiktok_unique_id && (
            <span className="text-xs text-slate-400">@{entry.tiktok_unique_id.replace(/^@/, "")}</span>
          )}
          {entry.matches_remaining !== null && entry.matches_total !== null && (
            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
              {entry.matches_remaining}/{entry.matches_total} match
            </span>
          )}
          {entry.status === "CALLED" && (
            <AfkCountdown
              deadlineAt={entry.afk_deadline_at}
              serverRemainingSec={serverRemainingSec}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span>
            ID:{" "}
            <strong className="font-mono text-slate-200">
              {entry.game_id_snapshot || "Belum diisi"}
            </strong>
          </span>
          {entry.game_nickname_snapshot && (
            <span>
              Nick: <strong className="text-slate-200">{entry.game_nickname_snapshot}</strong>
            </span>
          )}
          {showClaimCode && entry.claim_code && (
            <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-amber-300">
              Kode Klaim: {entry.claim_code}
            </span>
          )}
          {entry.hold_count > 0 && (
            <span className="text-amber-400/90">Hold: {entry.hold_count}x</span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {onStart && (
          <button
            onClick={onStart}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
          >
            <Play className="h-3 w-3" /> Start
          </button>
        )}
        {onHold && (
          <button
            onClick={onHold}
            className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
          >
            <Pause className="h-3 w-3" /> Hold
          </button>
        )}
        {onRequeue && (
          <button
            onClick={onRequeue}
            className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 border border-sky-500/40 px-2.5 py-1 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
          >
            <RotateCcw className="h-3 w-3" /> Requeue
          </button>
        )}
        {onSkip && (
          <button
            onClick={onSkip}
            className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 border border-rose-500/40 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
          >
            <SkipForward className="h-3 w-3" /> Skip
          </button>
        )}
        {onEdit && (
          <button
            onClick={onEdit}
            title="Edit ID Game"
            className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
        {onBan && (
          <button
            onClick={onBan}
            title="Blokir Pemain"
            className="rounded-md border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
          >
            <Ban className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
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
      <label className="block text-xs font-medium text-slate-300 mb-1">{label}</label>
      <input
        type="text"
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
      />
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-300 mb-1">{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
      />
    </div>
  );
}
