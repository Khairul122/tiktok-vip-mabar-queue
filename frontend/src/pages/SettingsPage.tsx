import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserCog,
  Webhook,
  XCircle,
} from "lucide-react";
import {
  api,
  ApiError,
  clearAuthSession,
  getStoredProfile,
  getStoredToken,
  updateStoredProfile,
} from "../lib/apiClient";
import type {
  CheckSlugResponse,
  IntegrationsResponse,
  ModeratorView,
  ProfanityWord,
  RawIngestionEventView,
  StreamerProfile,
} from "../types/api";

type SettingsTab = "profile" | "integrations" | "moderators" | "profanity";

export function SettingsPage() {
  const navigate = useNavigate();
  const [storedProfile, setStoredProfile] = useState(() => getStoredProfile());
  const [activeTab, setActiveTab] = useState<SettingsTab>("profile");

  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [profile, setProfile] = useState<StreamerProfile | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [tiktokHandle, setTiktokHandle] = useState("");
  const [slugCheck, setSlugCheck] = useState<CheckSlugResponse | null>(null);

  const [integrations, setIntegrations] = useState<IntegrationsResponse | null>(null);
  const [tiktokEnabled, setTiktokEnabled] = useState(false);
  const [eulerOverride, setEulerOverride] = useState(false);
  const [saweriaKey, setSaweriaKey] = useState("");
  const [tikfinitySecret, setTikfinitySecret] = useState("");
  const [sociabuzzToken, setSociabuzzToken] = useState("");
  const [logs, setLogs] = useState<RawIngestionEventView[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [moderators, setModerators] = useState<ModeratorView[]>([]);
  const [newModUsername, setNewModUsername] = useState("");
  const [newModName, setNewModName] = useState("");
  const [newModPassword, setNewModPassword] = useState("");
  const [resetModTarget, setResetModTarget] = useState<ModeratorView | null>(null);
  const [resetModPassword, setResetModPassword] = useState("");

  const [profanityWords, setProfanityWords] = useState<ProfanityWord[]>([]);
  const [newPattern, setNewPattern] = useState("");
  const [newIsRegex, setNewIsRegex] = useState(false);
  const [newAction, setNewAction] = useState<"MASK" | "BLOCK">("MASK");

  function notify(kind: "ok" | "err", text: string) {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4000);
  }

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const me = await api.me();
      if (me.role !== "STREAMER") {
        navigate("/dashboard", { replace: true });
        return;
      }

      const [prof, integ, mods, words, ingestLogs] = await Promise.all([
        api.getStreamerProfile(),
        api.getIntegrations(),
        api.listModerators(),
        api.listProfanityWords(),
        api.listIngestionLogs(),
      ]);

      setProfile(prof);
      setDisplayName(prof.display_name);
      setSlug(prof.slug);
      setTiktokHandle(prof.tiktok_unique_id);
      updateStoredProfile({
        streamer_slug: prof.slug,
        display_name: prof.display_name,
        overlay_token: prof.overlay_token,
      });
      setStoredProfile(getStoredProfile());

      setIntegrations(integ);
      setTiktokEnabled(integ.tiktok_ingestor_enabled);
      setEulerOverride(integ.tiktok_euler_override);
      setModerators(mods);
      setProfanityWords(words);
      setLogs(ingestLogs);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAuthSession();
        navigate("/login", { replace: true });
        return;
      }
      notify("err", err instanceof ApiError ? err.message : "Gagal memuat pengaturan");
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    if (!getStoredToken()) {
      navigate("/login", { replace: true });
      return;
    }
    if (storedProfile && storedProfile.role !== "STREAMER") {
      navigate("/dashboard", { replace: true });
      return;
    }
    void loadAll();
  }, [loadAll, navigate, storedProfile]);

  useEffect(() => {
    if (!profile) return;
    const candidate = slug.trim().toLowerCase();
    if (!candidate || candidate === profile.slug) {
      setSlugCheck(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.checkSlug(candidate);
        setSlugCheck(res);
      } catch {
        setSlugCheck(null);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [slug, profile]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    try {
      const updated = await api.updateStreamerProfile({
        display_name: displayName.trim(),
        slug: slug.trim().toLowerCase(),
        tiktok_unique_id: tiktokHandle.trim(),
      });
      setProfile(updated);
      setSlug(updated.slug);
      setTiktokHandle(updated.tiktok_unique_id);
      setSlugCheck(null);
      updateStoredProfile({
        streamer_slug: updated.slug,
        display_name: updated.display_name,
        overlay_token: updated.overlay_token,
      });
      notify("ok", "Profil streamer berhasil diperbarui.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menyimpan profil");
    }
  }

  async function handleRotateOverlay() {
    try {
      const res = await api.rotateOverlayToken();
      setProfile((prev) => (prev ? { ...prev, overlay_token: res.overlay_token } : prev));
      updateStoredProfile({ overlay_token: res.overlay_token });
      notify("ok", "Overlay token berhasil dirotasi. Perbarui URL di OBS Anda.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal merotasi overlay token");
    }
  }

  async function handleRotateWebhook() {
    try {
      const res = await api.rotateWebhookKey();
      setProfile((prev) => (prev ? { ...prev, webhook_key: res.webhook_key } : prev));
      setIntegrations((prev) => (prev ? { ...prev, webhook_key: res.webhook_key } : prev));
      notify("ok", "Webhook key berhasil dirotasi. Perbarui URL di Saweria/TikFinity/SociaBuzz.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal merotasi webhook key");
    }
  }

  async function handleSaveIntegrations(e: FormEvent) {
    e.preventDefault();
    try {
      const payload: {
        tiktok_ingestor_enabled: boolean;
        tiktok_euler_override: boolean;
        saweria_stream_key?: string;
        tikfinity_secret?: string;
        sociabuzz_token?: string;
      } = {
        tiktok_ingestor_enabled: tiktokEnabled,
        tiktok_euler_override: eulerOverride,
      };
      if (saweriaKey.trim() !== "") payload.saweria_stream_key = saweriaKey.trim();
      if (tikfinitySecret.trim() !== "") payload.tikfinity_secret = tikfinitySecret.trim();
      if (sociabuzzToken.trim() !== "") payload.sociabuzz_token = sociabuzzToken.trim();

      const updated = await api.updateIntegrations(payload);
      setIntegrations(updated);
      setSaweriaKey("");
      setTikfinitySecret("");
      setSociabuzzToken("");
      notify("ok", "Pengaturan integrasi tersimpan (terenkripsi AES-256-GCM).");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menyimpan integrasi");
    }
  }

  async function handleClearSecret(field: "saweria_stream_key" | "tikfinity_secret" | "sociabuzz_token") {
    try {
      const updated = await api.updateIntegrations({ [field]: "" });
      setIntegrations(updated);
      notify("ok", "Kredensial webhook dihapus.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menghapus kredensial");
    }
  }

  async function handleRefreshLogs() {
    setLoadingLogs(true);
    try {
      const list = await api.listIngestionLogs();
      setLogs(list);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal memuat log");
    } finally {
      setLoadingLogs(false);
    }
  }

  async function handleCreateModerator(e: FormEvent) {
    e.preventDefault();
    try {
      const mod = await api.createModerator({
        username: newModUsername.trim().toLowerCase(),
        display_name: newModName.trim(),
        password: newModPassword,
      });
      setModerators((prev) => [mod, ...prev]);
      setNewModUsername("");
      setNewModName("");
      setNewModPassword("");
      notify("ok", `Moderator ${mod.username} berhasil ditambahkan.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menambah moderator");
    }
  }

  async function handleToggleModerator(mod: ModeratorView) {
    try {
      const updated = await api.updateModerator(mod.id, { is_active: mod.is_active === 0 });
      setModerators((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      notify(
        "ok",
        `Moderator ${updated.username} ${updated.is_active === 1 ? "diaktifkan" : "dinonaktifkan"}.`
      );
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal mengubah status moderator");
    }
  }

  async function handleResetModPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetModTarget) return;
    try {
      const updated = await api.updateModerator(resetModTarget.id, {
        password: resetModPassword,
      });
      setModerators((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setResetModTarget(null);
      setResetModPassword("");
      notify("ok", `Password moderator ${updated.username} direset.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal mereset password moderator");
    }
  }

  async function handleDeleteModerator(mod: ModeratorView) {
    try {
      await api.deleteModerator(mod.id);
      setModerators((prev) => prev.filter((m) => m.id !== mod.id));
      notify("ok", `Moderator ${mod.username} dihapus.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menghapus moderator");
    }
  }

  async function handleAddProfanity(e: FormEvent) {
    e.preventDefault();
    try {
      const word = await api.createProfanityWord({
        pattern: newPattern.trim(),
        is_regex: newIsRegex,
        action: newAction,
      });
      setProfanityWords((prev) => [word, ...prev]);
      setNewPattern("");
      setNewIsRegex(false);
      notify("ok", "Kata filter ditambahkan.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menambah kata filter");
    }
  }

  async function handleDeleteProfanity(id: string) {
    try {
      await api.deleteProfanityWord(id);
      setProfanityWords((prev) => prev.filter((w) => w.id !== id));
      notify("ok", "Kata filter dihapus.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Gagal menghapus kata filter");
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard.writeText(text);
    notify("ok", `${label} disalin ke clipboard.`);
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Abaikan jika token sudah expired
    }
    clearAuthSession();
    navigate("/login", { replace: true });
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const webhookKey = profile?.webhook_key ?? integrations?.webhook_key ?? "";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-12">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Dashboard
            </Link>
            <div>
              <h1 className="text-sm font-bold text-white sm:text-base">
                Pengaturan Streamer
              </h1>
              <p className="text-[11px] text-slate-400">
                {profile?.display_name ?? storedProfile?.display_name} (@
                {profile?.username ?? storedProfile?.username})
              </p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            Keluar
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm">
          <div
            className={`rounded-xl border px-4 py-3 text-sm font-medium shadow-xl ${
              toast.kind === "err"
                ? "border-rose-500/50 bg-rose-950/90 text-rose-200"
                : "border-emerald-500/50 bg-emerald-950/90 text-emerald-200"
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl p-4 space-y-5">
        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          <button
            onClick={() => setActiveTab("profile")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === "profile"
                ? "bg-amber-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <UserCog className="h-4 w-4" />
            Profil & Link
          </button>
          <button
            onClick={() => setActiveTab("integrations")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === "integrations"
                ? "bg-amber-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Webhook className="h-4 w-4" />
            Integrasi Webhook & TikTok
          </button>
          <button
            onClick={() => setActiveTab("moderators")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === "moderators"
                ? "bg-amber-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Shield className="h-4 w-4" />
            Moderator ({moderators.length})
          </button>
          <button
            onClick={() => setActiveTab("profanity")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === "profanity"
                ? "bg-amber-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            Profanity Words ({profanityWords.length})
          </button>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            Memuat pengaturan streamer...
          </div>
        ) : (
          <>
            {/* TAB 1: PROFIL & LINK */}
            {activeTab === "profile" && profile && (
              <div className="grid gap-5 lg:grid-cols-2">
                <form
                  onSubmit={handleSaveProfile}
                  className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
                >
                  <h2 className="text-sm font-bold text-white">Identitas Streamer</h2>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Display Name</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Slug URL Publik (/q/slug)
                    </label>
                    <input
                      type="text"
                      value={slug}
                      onChange={(e) => setSlug(e.target.value.toLowerCase())}
                      required
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
                    />
                    {slugCheck && (
                      <p
                        className={`mt-1 flex items-center gap-1 text-[11px] ${
                          slugCheck.available ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {slugCheck.available ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {slugCheck.available ? "Slug tersedia" : slugCheck.reason}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Handle TikTok (@tiktok_unique_id)
                    </label>
                    <input
                      type="text"
                      value={tiktokHandle}
                      onChange={(e) => setTiktokHandle(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Jika diubah saat ingestor aktif, room worker TikTok otomatis restart ke handle baru.
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={slugCheck !== null && !slugCheck.available}
                    className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    Simpan Profil
                  </button>
                </form>

                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                  <h2 className="text-sm font-bold text-white">URL Permanen & Keamanan Token</h2>

                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">
                        URL Antrian Penonton (Bio TikTok)
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(`${origin}/q/${profile.slug}`, "URL Publik")}
                        className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                      >
                        <Copy className="h-3 w-3" /> Salin
                      </button>
                    </div>
                    <p className="break-all font-mono text-xs text-amber-300">
                      {origin}/q/{profile.slug}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        URL OBS Browser Source
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(`${origin}/overlay/${profile.overlay_token}`, "URL OBS Overlay")
                          }
                          className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                        >
                          <Copy className="h-3 w-3" /> Salin
                        </button>
                        <button
                          type="button"
                          onClick={handleRotateOverlay}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                        >
                          <RefreshCw className="h-3 w-3" /> Rotate
                        </button>
                      </div>
                    </div>
                    <p className="break-all font-mono text-xs text-emerald-300">
                      {origin}/overlay/{profile.overlay_token}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Webhook Routing Key
                      </span>
                      <button
                        type="button"
                        onClick={handleRotateWebhook}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                      >
                        <RefreshCw className="h-3 w-3" /> Rotate Key
                      </button>
                    </div>
                    <p className="break-all font-mono text-xs text-slate-300">
                      {profile.webhook_key}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: INTEGRASI WEBHOOK & TIKTOK */}
            {activeTab === "integrations" && integrations && (
              <div className="space-y-5">
                <div className="grid gap-5 lg:grid-cols-2">
                  <form
                    onSubmit={handleSaveIntegrations}
                    className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
                  >
                    <h2 className="text-sm font-bold text-white">Kredensial & TikTok Ingestor</h2>

                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                      <label className="flex items-center justify-between text-xs text-slate-200 cursor-pointer">
                        <span>Aktifkan TikTok Live Ingestor</span>
                        <input
                          type="checkbox"
                          checked={tiktokEnabled}
                          onChange={(e) => setTiktokEnabled(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                      </label>
                      <label className="flex items-center justify-between text-xs text-slate-400 cursor-pointer">
                        <span>EulerStream Override (opsional)</span>
                        <input
                          type="checkbox"
                          checked={eulerOverride}
                          onChange={(e) => setEulerOverride(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                      </label>
                      <p className="text-[11px] text-slate-400">
                        Status saat ini:{" "}
                        <span className="font-semibold text-amber-300">
                          {integrations.ingestor_status}
                        </span>
                        {integrations.ingestor_last_error && (
                          <span className="block text-rose-300">
                            Error: {integrations.ingestor_last_error}
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Saweria */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-slate-300">
                          Saweria Stream Key
                        </label>
                        {integrations.saweria.configured ? (
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="font-mono text-emerald-400">
                              Tersimpan ({integrations.saweria.masked_preview})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleClearSecret("saweria_stream_key")}
                              className="text-rose-400 hover:underline"
                            >
                              Hapus
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Belum diatur</span>
                        )}
                      </div>
                      <input
                        type="password"
                        value={saweriaKey}
                        onChange={(e) => setSaweriaKey(e.target.value)}
                        placeholder="Isi untuk mengganti / mengatur key baru..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>

                    {/* TikFinity */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-slate-300">
                          TikFinity Webhook Secret
                        </label>
                        {integrations.tikfinity.configured ? (
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="font-mono text-emerald-400">
                              Tersimpan ({integrations.tikfinity.masked_preview})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleClearSecret("tikfinity_secret")}
                              className="text-rose-400 hover:underline"
                            >
                              Hapus
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Belum diatur</span>
                        )}
                      </div>
                      <input
                        type="password"
                        value={tikfinitySecret}
                        onChange={(e) => setTikfinitySecret(e.target.value)}
                        placeholder="Isi untuk mengganti / mengatur secret baru..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>

                    {/* SociaBuzz */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-slate-300">
                          SociaBuzz Webhook Token
                        </label>
                        {integrations.sociabuzz.configured ? (
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="font-mono text-emerald-400">
                              Tersimpan ({integrations.sociabuzz.masked_preview})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleClearSecret("sociabuzz_token")}
                              className="text-rose-400 hover:underline"
                            >
                              Hapus
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Belum diatur</span>
                        )}
                      </div>
                      <input
                        type="password"
                        value={sociabuzzToken}
                        onChange={(e) => setSociabuzzToken(e.target.value)}
                        placeholder="Isi untuk mengganti / mengatur token baru..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Simpan Integrasi
                    </button>
                  </form>

                  {/* Webhook URLs Siap Salin */}
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                    <h2 className="text-sm font-bold text-white">URL Webhook Siap Salin</h2>
                    <p className="text-xs text-slate-400">
                      Tempel URL di bawah ke dashboard masing-masing platform donasi/bridge.
                    </p>

                    {[
                      { name: "Saweria", path: `/api/v1/webhooks/saweria/${webhookKey}` },
                      { name: "TikFinity", path: `/api/v1/webhooks/tikfinity/${webhookKey}` },
                      { name: "SociaBuzz", path: `/api/v1/webhooks/sociabuzz/${webhookKey}` },
                    ].map((wh) => {
                      const fullUrl = `${origin}${wh.path}`;
                      return (
                        <div
                          key={wh.name}
                          className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-200">{wh.name}</span>
                            <button
                              type="button"
                              onClick={() => copyText(fullUrl, `URL Webhook ${wh.name}`)}
                              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                            >
                              <Copy className="h-3 w-3" /> Salin
                            </button>
                          </div>
                          <p className="break-all font-mono text-[11px] text-amber-300">{fullUrl}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Panel Log Ingestion Terbaru */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-white">Log Ingestion Terbaru</h2>
                      <p className="text-xs text-slate-400">
                        50 event terakhir dari TikTok Live & Webhook (untuk debugging).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRefreshLogs}
                      disabled={loadingLogs}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-700"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? "animate-spin" : ""}`} />
                      Refresh
                    </button>
                  </div>

                  {logs.length === 0 ? (
                    <p className="text-xs text-slate-500">Belum ada event ingestion tercatat.</p>
                  ) : (
                    <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                      {logs.map((log) => (
                        <div
                          key={log.id}
                          className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                                {log.source}
                              </span>
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                  log.processed_status === "PROCESSED"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : log.processed_status === "FAILED"
                                      ? "bg-rose-500/20 text-rose-300"
                                      : "bg-slate-700 text-slate-300"
                                }`}
                              >
                                {log.processed_status}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-500">
                              {new Date(log.received_at).toLocaleString("id-ID")}
                            </span>
                          </div>
                          {log.error_message && (
                            <p className="text-[11px] text-rose-300 mb-1">{log.error_message}</p>
                          )}
                          <p className="truncate font-mono text-[11px] text-slate-400">
                            {log.payload_json}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: MODERATOR */}
            {activeTab === "moderators" && (
              <div className="grid gap-5 lg:grid-cols-12">
                <form
                  onSubmit={handleCreateModerator}
                  className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 h-fit"
                >
                  <h2 className="text-sm font-bold text-white">Tambah Moderator Baru</h2>
                  <p className="text-xs text-slate-400">
                    Moderator login melalui Tab Moderator menggunakan slug{" "}
                    <span className="font-mono text-amber-300">{profile?.slug}</span>.
                  </p>
                  <input
                    type="text"
                    value={newModUsername}
                    onChange={(e) => setNewModUsername(e.target.value)}
                    required
                    placeholder="Username (mis: mod_rani)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newModName}
                    onChange={(e) => setNewModName(e.target.value)}
                    required
                    placeholder="Nama Tampilan"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <input
                    type="password"
                    value={newModPassword}
                    onChange={(e) => setNewModPassword(e.target.value)}
                    required
                    minLength={8}
                    placeholder="Password (min. 8 karakter)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Moderator
                  </button>
                </form>

                <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                  <h2 className="text-sm font-bold text-white">Daftar Moderator</h2>
                  {moderators.length === 0 ? (
                    <p className="text-xs text-slate-500">Belum ada moderator terdaftar.</p>
                  ) : (
                    <div className="space-y-2">
                      {moderators.map((mod) => (
                        <div
                          key={mod.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-white">
                              {mod.display_name}{" "}
                              <span className="font-mono text-slate-400">@{mod.username}</span>
                            </p>
                            <span
                              className={`inline-block mt-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                                mod.is_active === 1
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-slate-800 text-slate-400"
                              }`}
                            >
                              {mod.is_active === 1 ? "AKTIF" : "NONAKTIF"}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleModerator(mod)}
                              className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 hover:bg-slate-700"
                            >
                              {mod.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetModTarget(mod);
                                setResetModPassword("");
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 hover:bg-slate-700"
                            >
                              <KeyRound className="h-3 w-3" /> Reset Password
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteModerator(mod)}
                              className="rounded border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                              title="Hapus moderator"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: PROFANITY WORDS */}
            {activeTab === "profanity" && (
              <div className="grid gap-5 lg:grid-cols-12">
                <form
                  onSubmit={handleAddProfanity}
                  className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 h-fit"
                >
                  <h2 className="text-sm font-bold text-white">Tambah Filter Kata</h2>
                  <input
                    type="text"
                    value={newPattern}
                    onChange={(e) => setNewPattern(e.target.value)}
                    required
                    placeholder="Kata atau pola regex..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newIsRegex}
                        onChange={(e) => setNewIsRegex(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                      Gunakan Regex
                    </label>
                    <select
                      value={newAction}
                      onChange={(e) => setNewAction(e.target.value as "MASK" | "BLOCK")}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="MASK">MASK (Sensor ***)</option>
                      <option value="BLOCK">BLOCK (Tolak)</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Filter
                  </button>
                </form>

                <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                  <h2 className="text-sm font-bold text-white">Daftar Filter Kata</h2>
                  <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                    {profanityWords.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-white">{w.pattern}</span>
                          {w.is_regex === 1 && (
                            <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-300">
                              REGEX
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              w.action === "BLOCK"
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
                            {w.action}
                          </span>
                          {w.streamer_id === null && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                              GLOBAL
                            </span>
                          )}
                        </div>
                        {w.streamer_id !== null && (
                          <button
                            type="button"
                            onClick={() => handleDeleteProfanity(w.id)}
                            className="rounded border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Modal Reset Password Moderator */}
      {resetModTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleResetModPassword}
            className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-white">
              Reset Password @{resetModTarget.username}
            </h3>
            <input
              type="password"
              value={resetModPassword}
              onChange={(e) => setResetModPassword(e.target.value)}
              required
              minLength={8}
              placeholder="Password baru (min. 8 karakter)"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModTarget(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                Simpan Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
