import { FormEvent, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserCog,
  Webhook,
  XCircle,
} from "lucide-react";
import { DashboardShell } from "../components/DashboardShell";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError, updateStoredProfile } from "../lib/apiClient";
import type {
  CheckSlugResponse,
  IntegrationsResponse,
  ModeratorView,
  ProfanityWord,
  StreamerProfile,
} from "../types/api";

type SettingsTab = "profile" | "integrations" | "moderators" | "profanity";

export function SettingsPage() {
  const navigate = useNavigate();
  const { isStreamer, setProfile: setContextProfile, showToast, openConfirm } = useDashboard();
  const { t } = usePreferences();
  const [activeTab, setActiveTab] = useState<SettingsTab>("profile");
  const [loading, setLoading] = useState(true);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const me = await api.me();
      if (me.role !== "STREAMER") {
        navigate("/dashboard", { replace: true });
        return;
      }

      const [prof, integ, mods, words] = await Promise.all([
        api.getStreamerProfile(),
        api.getIntegrations(),
        api.listModerators(),
        api.listProfanityWords(),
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
      setContextProfile((prev) =>
        prev
          ? {
              ...prev,
              streamer_slug: prof.slug,
              display_name: prof.display_name,
              overlay_token: prof.overlay_token,
            }
          : prev
      );

      setIntegrations(integ);
      setTiktokEnabled(integ.tiktok_ingestor_enabled);
      setEulerOverride(integ.tiktok_euler_override);
      setModerators(mods);
      setProfanityWords(words);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, [navigate, setContextProfile, showToast]);

  useEffect(() => {
    if (!isStreamer) return;
    void loadAll();
  }, [isStreamer, loadAll]);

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
      showToast("ok", "Streamer profile updated.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to save profile");
    }
  }

  function confirmRotateOverlay() {
    openConfirm({
      type: "warning",
      title: t("settings.rotateOverlayTitle"),
      description: t("settings.rotateOverlayDesc"),
      confirmLabel: t("settings.rotate"),
      action: async () => {
        try {
          const res = await api.rotateOverlayToken();
          setProfile((prev) => (prev ? { ...prev, overlay_token: res.overlay_token } : prev));
          updateStoredProfile({ overlay_token: res.overlay_token });
          showToast("ok", "Overlay token rotated.");
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to rotate token");
        }
      },
    });
  }

  function confirmRotateWebhook() {
    openConfirm({
      type: "warning",
      title: t("settings.rotateWebhookTitle"),
      description: t("settings.rotateWebhookDesc"),
      confirmLabel: t("settings.rotateKey"),
      action: async () => {
        try {
          const res = await api.rotateWebhookKey();
          setProfile((prev) => (prev ? { ...prev, webhook_key: res.webhook_key } : prev));
          setIntegrations((prev) => (prev ? { ...prev, webhook_key: res.webhook_key } : prev));
          showToast("ok", "Webhook key rotated.");
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to rotate key");
        }
      },
    });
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
      showToast("ok", "Integrations saved (AES-256-GCM).");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to save integrations");
    }
  }

  function confirmClearSecret(
    field: "saweria_stream_key" | "tikfinity_secret" | "sociabuzz_token",
    label: string
  ) {
    openConfirm({
      type: "danger",
      title: `Remove ${label} credentials?`,
      description: `Webhooks from ${label} will not be verified until you re-enter credentials.`,
      confirmLabel: t("common.delete"),
      action: async () => {
        try {
          const updated = await api.updateIntegrations({ [field]: "" });
          setIntegrations(updated);
          showToast("ok", `${label} credentials removed.`);
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to clear credentials");
        }
      },
    });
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
      showToast("ok", `Moderator ${mod.username} added.`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to add moderator");
    }
  }

  async function handleToggleModerator(mod: ModeratorView) {
    try {
      const updated = await api.updateModerator(mod.id, { is_active: mod.is_active === 0 });
      setModerators((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      showToast("ok", `Moderator ${updated.username} updated.`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to update moderator");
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
      showToast("ok", `Password for ${updated.username} reset.`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to reset password");
    }
  }

  function confirmDeleteModerator(mod: ModeratorView) {
    openConfirm({
      type: "danger",
      title: `Delete Moderator @${mod.username}?`,
      description: "This moderator account will permanently lose access.",
      confirmLabel: t("common.delete"),
      action: async () => {
        try {
          await api.deleteModerator(mod.id);
          setModerators((prev) => prev.filter((m) => m.id !== mod.id));
          showToast("ok", `Moderator ${mod.username} deleted.`);
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to delete moderator");
        }
      },
    });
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
      showToast("ok", "Filter added.");
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to add filter");
    }
  }

  function confirmDeleteProfanity(w: ProfanityWord) {
    openConfirm({
      type: "danger",
      title: "Delete Word Filter?",
      description: `Pattern "${w.pattern}" will no longer be masked or blocked.`,
      confirmLabel: t("common.delete"),
      action: async () => {
        try {
          await api.deleteProfanityWord(w.id);
          setProfanityWords((prev) => prev.filter((item) => item.id !== w.id));
          showToast("ok", "Filter deleted.");
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to delete filter");
        }
      },
    });
  }

  function copyText(text: string, label: string) {
    void navigator.clipboard.writeText(text);
    showToast("ok", t("common.copied", { label }));
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const webhookKey = profile?.webhook_key ?? integrations?.webhook_key ?? "";

  return (
    <DashboardShell title={t("settings.title")} subtitle={t("settings.subtitle")}>
      {!isStreamer ? (
        <div className="desk-panel rounded-xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {t("settings.streamerOnly")}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <button
              type="button"
              onClick={() => setActiveTab("profile")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "profile"
                  ? "bg-amber-500 text-slate-950"
                  : "border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <UserCog className="h-4 w-4" />
              {t("settings.tabProfile")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("integrations")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "integrations"
                  ? "bg-amber-500 text-slate-950"
                  : "border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Webhook className="h-4 w-4" />
              {t("settings.tabIntegrations")}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("moderators")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "moderators"
                  ? "bg-amber-500 text-slate-950"
                  : "border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Shield className="h-4 w-4" />
              {t("settings.tabModerators", { count: moderators.length })}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("profanity")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "profanity"
                  ? "bg-amber-500 text-slate-950"
                  : "border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <ShieldAlert className="h-4 w-4" />
              {t("settings.tabProfanity", { count: profanityWords.length })}
            </button>
          </div>

          {loading ? (
            <div className="desk-panel rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {t("settings.loading")}
            </div>
          ) : (
            <>
              {/* TAB 1: PROFIL & LINK */}
              {activeTab === "profile" && profile && (
                <div className="grid gap-5 lg:grid-cols-2">
                  <form
                    onSubmit={handleSaveProfile}
                    className="desk-panel rounded-xl p-5 space-y-4"
                  >
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.identityTitle")}
                    </h2>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                        {t("auth.displayName")}
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        required
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                        Slug (/q/slug)
                      </label>
                      <input
                        type="text"
                        value={slug}
                        onChange={(e) => setSlug(e.target.value.toLowerCase())}
                        required
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-amber-500 focus:outline-none"
                      />
                      {slugCheck && (
                        <p
                          className={`mt-1 flex items-center gap-1 text-[11px] ${
                            slugCheck.available
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {slugCheck.available ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          {slugCheck.available ? "OK" : slugCheck.reason}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                        TikTok Handle (@tiktok_unique_id)
                      </label>
                      <input
                        type="text"
                        value={tiktokHandle}
                        onChange={(e) => setTiktokHandle(e.target.value)}
                        required
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={slugCheck !== null && !slugCheck.available}
                      className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      {t("settings.saveProfile")}
                    </button>
                  </form>

                  <div className="desk-panel rounded-xl p-5 space-y-4">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.urlsTitle")}
                    </h2>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t("settings.publicUrlLabel")}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(`${origin}/q/${profile.slug}`, "Public URL")}
                          className="inline-flex items-center gap-1 rounded bg-slate-200 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700"
                        >
                          <Copy className="h-3 w-3" /> {t("common.copy")}
                        </button>
                      </div>
                      <p className="break-all font-mono text-xs text-amber-700 dark:text-amber-300">
                        {origin}/q/{profile.slug}
                      </p>
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t("settings.obsUrlLabel")}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `${origin}/overlay/${profile.overlay_token}`,
                                "OBS Overlay URL"
                              )
                            }
                            className="inline-flex items-center gap-1 rounded bg-slate-200 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700"
                          >
                            <Copy className="h-3 w-3" /> {t("common.copy")}
                          </button>
                          <button
                            type="button"
                            onClick={confirmRotateOverlay}
                            className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                          >
                            <RefreshCw className="h-3 w-3" /> {t("settings.rotate")}
                          </button>
                        </div>
                      </div>
                      <p className="break-all font-mono text-xs text-emerald-700 dark:text-emerald-300">
                        {origin}/overlay/{profile.overlay_token}
                      </p>
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t("settings.webhookKeyLabel")}
                        </span>
                        <button
                          type="button"
                          onClick={confirmRotateWebhook}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                        >
                          <RefreshCw className="h-3 w-3" /> {t("settings.rotateKey")}
                        </button>
                      </div>
                      <p className="break-all font-mono text-xs text-slate-700 dark:text-slate-300">
                        {profile.webhook_key}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: INTEGRASI WEBHOOK & TIKTOK */}
              {activeTab === "integrations" && integrations && (
                <div className="grid gap-5 lg:grid-cols-2">
                  <form
                    onSubmit={handleSaveIntegrations}
                    className="desk-panel rounded-xl p-5 space-y-4"
                  >
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.credsTitle")}
                    </h2>

                    <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5">
                      <label className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                        <span>{t("settings.enableIngestor")}</span>
                        <input
                          type="checkbox"
                          checked={tiktokEnabled}
                          onChange={(e) => setTiktokEnabled(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                      </label>
                      <label className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                        <span>{t("settings.eulerOverride")}</span>
                        <input
                          type="checkbox"
                          checked={eulerOverride}
                          onChange={(e) => setEulerOverride(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {t("settings.currentStatus")}{" "}
                        <span className="font-bold text-amber-600 dark:text-amber-300">
                          {integrations.ingestor_status}
                        </span>
                        {integrations.ingestor_last_error && (
                          <span className="block text-rose-600 dark:text-rose-300">
                            Error: {integrations.ingestor_last_error}
                          </span>
                        )}
                      </p>
                    </div>

                    {[
                      {
                        label: "Saweria Stream Key",
                        status: integrations.saweria,
                        val: saweriaKey,
                        setVal: setSaweriaKey,
                        field: "saweria_stream_key" as const,
                        name: "Saweria",
                      },
                      {
                        label: "TikFinity Webhook Secret",
                        status: integrations.tikfinity,
                        val: tikfinitySecret,
                        setVal: setTikfinitySecret,
                        field: "tikfinity_secret" as const,
                        name: "TikFinity",
                      },
                      {
                        label: "SociaBuzz Webhook Token",
                        status: integrations.sociabuzz,
                        val: sociabuzzToken,
                        setVal: setSociabuzzToken,
                        field: "sociabuzz_token" as const,
                        name: "SociaBuzz",
                      },
                    ].map((item) => (
                      <div key={item.field}>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {item.label}
                          </label>
                          {item.status.configured ? (
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                ({item.status.masked_preview})
                              </span>
                              <button
                                type="button"
                                onClick={() => confirmClearSecret(item.field, item.name)}
                                className="text-rose-600 dark:text-rose-400 hover:underline"
                              >
                                {t("common.delete")}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              -
                            </span>
                          )}
                        </div>
                        <input
                          type="password"
                          value={item.val}
                          onChange={(e) => item.setVal(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    ))}

                    <button
                      type="submit"
                      className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                    >
                      {t("settings.saveIntegrations")}
                    </button>
                  </form>

                  <div className="desk-panel rounded-xl p-5 space-y-3 h-fit">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.webhookUrlsTitle")}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t("settings.webhookUrlsDesc")}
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
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                              {wh.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(fullUrl, `Webhook ${wh.name}`)}
                              className="inline-flex items-center gap-1 rounded bg-slate-200 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700"
                            >
                              <Copy className="h-3 w-3" /> {t("common.copy")}
                            </button>
                          </div>
                          <p className="break-all font-mono text-[11px] text-amber-700 dark:text-amber-300">
                            {fullUrl}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 3: MODERATOR */}
              {activeTab === "moderators" && (
                <div className="grid gap-5 lg:grid-cols-12">
                  <form
                    onSubmit={handleCreateModerator}
                    className="lg:col-span-5 desk-panel rounded-xl p-5 space-y-3 h-fit"
                  >
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.addModTitle")}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Slug:{" "}
                      <span className="font-mono text-amber-600 dark:text-amber-300">
                        {profile?.slug}
                      </span>
                    </p>
                    <input
                      type="text"
                      value={newModUsername}
                      onChange={(e) => setNewModUsername(e.target.value)}
                      required
                      placeholder="mod_username"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={newModName}
                      onChange={(e) => setNewModName(e.target.value)}
                      required
                      placeholder={t("auth.displayName")}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                    <input
                      type="password"
                      value={newModPassword}
                      onChange={(e) => setNewModPassword(e.target.value)}
                      required
                      minLength={8}
                      placeholder="Password (min. 8)"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("settings.addModTitle")}
                    </button>
                  </form>

                  <div className="lg:col-span-7 desk-panel rounded-xl p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.modListTitle")}
                    </h2>
                    {moderators.length === 0 ? (
                      <p className="text-xs text-slate-500">{t("settings.modEmpty")}</p>
                    ) : (
                      <div className="space-y-2">
                        {moderators.map((mod) => (
                          <div
                            key={mod.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-xs"
                          >
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white">
                                {mod.display_name}{" "}
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  @{mod.username}
                                </span>
                              </p>
                              <span
                                className={`inline-block mt-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                                  mod.is_active === 1
                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                    : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                                }`}
                              >
                                {mod.is_active === 1 ? t("common.active") : t("common.inactive")}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleToggleModerator(mod)}
                                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                {mod.is_active === 1 ? t("common.inactive") : t("common.active")}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetModTarget(mod);
                                  setResetModPassword("");
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                <KeyRound className="h-3 w-3" /> Reset
                              </button>
                              <button
                                type="button"
                                onClick={() => confirmDeleteModerator(mod)}
                                className="rounded border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                                title={t("common.delete")}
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
                    className="lg:col-span-5 desk-panel rounded-xl p-5 space-y-3 h-fit"
                  >
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.addFilterTitle")}
                    </h2>
                    <input
                      type="text"
                      value={newPattern}
                      onChange={(e) => setNewPattern(e.target.value)}
                      required
                      placeholder="Pattern / Regex..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newIsRegex}
                          onChange={(e) => setNewIsRegex(e.target.checked)}
                          className="h-4 w-4 accent-amber-500"
                        />
                        Regex
                      </label>
                      <select
                        value={newAction}
                        onChange={(e) => setNewAction(e.target.value as "MASK" | "BLOCK")}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="MASK">MASK (***)</option>
                        <option value="BLOCK">BLOCK</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("settings.addFilterTitle")}
                    </button>
                  </form>

                  <div className="lg:col-span-7 desk-panel rounded-xl p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t("settings.filterListTitle")}
                    </h2>
                    <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                      {profanityWords.map((w) => (
                        <div
                          key={w.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {w.pattern}
                            </span>
                            {w.is_regex === 1 && (
                              <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-slate-300">
                                REGEX
                              </span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                w.action === "BLOCK"
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              }`}
                            >
                              {w.action}
                            </span>
                            {w.streamer_id === null && (
                              <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                                GLOBAL
                              </span>
                            )}
                          </div>
                          {w.streamer_id !== null && (
                            <button
                              type="button"
                              onClick={() => confirmDeleteProfanity(w)}
                              className="rounded border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                              title={t("common.delete")}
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
        </div>
      )}

      {resetModTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleResetModPassword}
            className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121826] p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Reset Password @{resetModTarget.username}
            </h3>
            <input
              type="password"
              value={resetModPassword}
              onChange={(e) => setResetModPassword(e.target.value)}
              required
              minLength={8}
              placeholder="New password (min. 8)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModTarget(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                {t("common.save")}
              </button>
            </div>
          </form>
        </div>
      )}
    </DashboardShell>
  );
}
