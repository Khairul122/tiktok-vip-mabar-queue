import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { MessageDialog, type MessageDialogType } from "../components/MessageDialog";
import { TACTILE_SPRING } from "../components/MotionPrimitives";
import { usePreferences } from "./PreferencesContext";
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
  QueueSnapshot,
  ServerWsMessage,
  StreamSession,
  VipJoinedAlertPayload,
} from "../types/api";

const SESSION_KEY_PREFIX = "mabar_active_session_";

export interface ConfirmOptions {
  type: MessageDialogType;
  title: string;
  description?: string;
  confirmLabel?: string;
  promptLabel?: string;
  promptPlaceholder?: string;
  promptDefaultValue?: string;
  action: (promptValue?: string) => Promise<void>;
}

interface DashboardContextValue {
  token: string | null;
  profile: StoredAuthProfile | null;
  setProfile: React.Dispatch<React.SetStateAction<StoredAuthProfile | null>>;
  isStreamer: boolean;
  sessions: StreamSession[];
  setSessions: React.Dispatch<React.SetStateAction<StreamSession[]>>;
  loadingSessions: boolean;
  sessionId: string;
  setSessionId: (id: string) => void;
  snapshot: QueueSnapshot | null;
  setSnapshot: React.Dispatch<React.SetStateAction<QueueSnapshot | null>>;
  loadingQueue: boolean;
  wsStatus: WsConnectionStatus;
  ingestorStatus: IngestorStatusPayload | null;
  ingestorBusy: boolean;
  afkTickMap: Record<string, number>;
  refreshSessions: (preferSessionId?: string) => Promise<void>;
  loadSnapshot: (sid: string) => Promise<void>;
  handleToggleIngestor: () => Promise<void>;
  runAction: (fn: () => Promise<unknown>, okMsg: string) => Promise<void>;
  showToast: (kind: "ok" | "err" | "vip", text: string) => void;
  openConfirm: (opts: ConfirmOptions) => void;
  requestLogout: () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { t } = usePreferences();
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

  const [toast, setToast] = useState<{ kind: "ok" | "err" | "vip"; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [confirmDialog, setConfirmDialog] = useState<(ConfirmOptions & { open: boolean }) | null>(
    null
  );
  const [dialogBusy, setDialogBusy] = useState(false);

  const showToast = useCallback((kind: "ok" | "err" | "vip", text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const openConfirm = useCallback((opts: ConfirmOptions) => {
    setConfirmDialog({ ...opts, open: true });
  }, []);

  async function executeConfirm(promptValue?: string) {
    if (!confirmDialog) return;
    setDialogBusy(true);
    try {
      await confirmDialog.action(promptValue);
      setConfirmDialog(null);
    } finally {
      setDialogBusy(false);
    }
  }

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
            // Non-critical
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

  const handleToggleIngestor = useCallback(async () => {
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
  }, [ingestorStatus?.status, showToast]);

  const runAction = useCallback(
    async (fn: () => Promise<unknown>, okMsg: string) => {
      try {
        await fn();
        showToast("ok", okMsg);
      } catch (err) {
        showToast("err", err instanceof ApiError ? err.message : "Aksi gagal dijalankan");
      }
    },
    [showToast]
  );

  const requestLogout = useCallback(() => {
    openConfirm({
      type: "warning",
      title: t("nav.logoutTitle"),
      description: t("nav.logoutDesc"),
      confirmLabel: t("nav.logoutConfirm"),
      action: async () => {
        try {
          await api.logout();
        } catch {
          // Ignore expired token
        }
        clearAuthSession();
        setToken(null);
        setProfile(null);
        setSnapshot(null);
        setSessionId("");
        navigate("/login", { replace: true, state: { loggedOut: true } });
      },
    });
  }, [navigate, openConfirm, t]);

  const isStreamer = profile?.role === "STREAMER";

  return (
    <DashboardContext.Provider
      value={{
        token,
        profile,
        setProfile,
        isStreamer,
        sessions,
        setSessions,
        loadingSessions,
        sessionId,
        setSessionId,
        snapshot,
        setSnapshot,
        loadingQueue,
        wsStatus,
        ingestorStatus,
        ingestorBusy,
        afkTickMap,
        refreshSessions,
        loadSnapshot,
        handleToggleIngestor,
        runAction,
        showToast,
        openConfirm,
        requestLogout,
      }}
    >
      {children}

      <AnimatePresence>
        {toast && (
          <motion.div
            key={`${toast.kind}-${toast.text}`}
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={TACTILE_SPRING}
            className="fixed bottom-4 right-4 z-50 max-w-sm"
          >
            <div
              className={`rounded-lg border px-4 py-3 text-xs font-semibold shadow-xl ${
                toast.kind === "vip"
                  ? "border-amber-500/60 bg-white dark:bg-[#121826] text-amber-700 dark:text-amber-300"
                  : toast.kind === "err"
                    ? "border-rose-500/50 bg-white dark:bg-[#121826] text-rose-700 dark:text-rose-300"
                    : "border-emerald-500/50 bg-white dark:bg-[#121826] text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {toast.text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {confirmDialog && (
        <MessageDialog
          open={confirmDialog.open}
          type={confirmDialog.type}
          title={confirmDialog.title}
          description={confirmDialog.description}
          confirmLabel={confirmDialog.confirmLabel}
          promptLabel={confirmDialog.promptLabel}
          promptPlaceholder={confirmDialog.promptPlaceholder}
          promptDefaultValue={confirmDialog.promptDefaultValue}
          loading={dialogBusy}
          onConfirm={executeConfirm}
          onCancel={() => !dialogBusy && setConfirmDialog(null)}
        />
      )}
    </DashboardContext.Provider>
  );
}

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error("useDashboard must be used within DashboardProvider");
  }
  return ctx;
}
