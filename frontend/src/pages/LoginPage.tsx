import { FormEvent, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Crown, Eye, EyeOff, Lock, Shield, UserCheck } from "lucide-react";
import { AssetImage } from "../components/AssetImage";
import { MessageDialog, type MessageDialogType } from "../components/MessageDialog";
import {
  AmbientGridBackdrop,
  SegmentedTabs,
  TactileButton,
  TiltDepthCard,
} from "../components/MotionPrimitives";
import { PreferencesToggle } from "../components/PreferencesToggle";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError, getStoredToken, saveAuthSession } from "../lib/apiClient";
import type { AccountType } from "../types/api";

interface AuthDialogState {
  type: MessageDialogType;
  title: string;
  description: string;
  confirmLabel?: string;
  showCancel?: boolean;
  onConfirm: () => void;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, langSwitching } = usePreferences();
  const [accountType, setAccountType] = useState<AccountType>("streamer");
  const [streamerSlug, setStreamerSlug] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authDialog, setAuthDialog] = useState<AuthDialogState | null>(null);
  const checkedMountTokenRef = useRef(false);

  useEffect(() => {
    if (checkedMountTokenRef.current) return;
    checkedMountTokenRef.current = true;
    if (getStoredToken()) {
      navigate("/dashboard", { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    const state = location.state as { loggedOut?: boolean } | null;
    if (state?.loggedOut) {
      setAuthDialog({
        type: "success",
        title: t("nav.logoutSuccessTitle"),
        description: t("nav.logoutSuccessDesc"),
        showCancel: false,
        onConfirm: () => setAuthDialog(null),
      });
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate, t]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (accountType === "moderator" && !streamerSlug.trim()) {
      const msg = t("auth.loginSlugRequired");
      setError(msg);
      setAuthDialog({
        type: "danger",
        title: t("auth.loginErrorTitle"),
        description: msg,
        showCancel: false,
        onConfirm: () => setAuthDialog(null),
      });
      return;
    }

    setLoading(true);
    try {
      const res = await api.login({
        account_type: accountType,
        streamer_slug: accountType === "moderator" ? streamerSlug.trim().toLowerCase() : undefined,
        username: username.trim(),
        password,
      });
      saveAuthSession(res);
      setAuthDialog({
        type: "success",
        title: t("auth.loginSuccessTitle"),
        description: t("auth.loginSuccessDesc", {
          name: res.display_name || res.username,
        }),
        confirmLabel: t("auth.loginSuccessBtn"),
        showCancel: false,
        onConfirm: () => {
          setAuthDialog(null);
          navigate("/dashboard", { replace: true });
        },
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t("auth.loginErrorTitle");
      setError(msg);
      setAuthDialog({
        type: "danger",
        title: t("auth.loginErrorTitle"),
        description: msg,
        showCancel: false,
        onConfirm: () => setAuthDialog(null),
      });
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(type: AccountType) {
    setError(null);
    setAccountType(type);
    if (type === "streamer") {
      setStreamerSlug("");
      setUsername("demo_streamer");
      setPassword("demo1234");
    } else {
      setStreamerSlug("demo-mabar");
      setUsername("demo_mod");
      setPassword("demo1234");
    }
  }

  return (
    <div className="desk-surface relative min-h-screen flex items-center justify-center overflow-hidden p-4">
      <AmbientGridBackdrop />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: langSwitching ? 0.76 : 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-md"
      >
        <TiltDepthCard maxTilt={3} className="desk-panel rounded-xl p-6 sm:p-7 shadow-lg dark:shadow-black/30">
        {/* Header Brand */}
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] text-amber-600 dark:text-amber-400">
              <AssetImage
                src="/assets/brand-logo.png"
                alt="Mabar VIP Logo"
                className="h-full w-full object-cover"
                fallback={<Crown className="h-5 w-5" />}
              />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                {t("auth.loginTitle")}
              </h1>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {t("auth.loginSubtitle")}
              </p>
            </div>
          </div>
          <PreferencesToggle />
        </div>

        {/* 2 Tab: Streamer vs Moderator */}
        <div className="mb-5">
          <SegmentedTabs
            layoutId="login-account-tab"
            value={accountType}
            onChange={(val) => {
              setAccountType(val);
              setError(null);
            }}
            className="grid w-full grid-cols-2"
            items={[
              {
                id: "streamer",
                label: t("auth.tabStreamer"),
                icon: <UserCheck className="h-3.5 w-3.5" />,
              },
              {
                id: "moderator",
                label: t("auth.tabModerator"),
                icon: <Shield className="h-3.5 w-3.5" />,
              },
            ]}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {accountType === "moderator" && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("auth.streamerSlug")}
              </label>
              <input
                type="text"
                value={streamerSlug}
                onChange={(e) => setStreamerSlug(e.target.value)}
                required
                placeholder="demo-mabar"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {t("auth.streamerSlugHint")}
              </p>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Username ({accountType === "moderator" ? t("auth.tabModerator") : t("auth.tabStreamer")})
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              placeholder={accountType === "streamer" ? "demo_streamer" : "demo_mod"}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t("auth.password")}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] pl-10 pr-10 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label="Toggle password"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {error}
              </motion.div>
            )}
          </AnimatePresence>

          <TactileButton
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {loading
              ? t("common.processing")
              : accountType === "streamer"
                ? t("auth.loginBtnStreamer")
                : t("auth.loginBtnModerator")}
          </TactileButton>
        </form>

        {/* Demo Quick Fill */}
        <div className="mt-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-3.5">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t("auth.demoTitle")}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => fillDemo("streamer")}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] px-3 py-2 text-left text-[11px] text-slate-700 dark:text-slate-300 transition hover:border-amber-500/50"
            >
              <span className="block font-bold text-amber-600 dark:text-amber-400">
                {t("auth.tabStreamer")}
              </span>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                demo_streamer / demo1234
              </span>
            </button>
            <button
              type="button"
              onClick={() => fillDemo("moderator")}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] px-3 py-2 text-left text-[11px] text-slate-700 dark:text-slate-300 transition hover:border-amber-500/50"
            >
              <span className="block font-bold text-slate-800 dark:text-slate-200">
                {t("auth.tabModerator")}
              </span>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                demo-mabar · demo_mod
              </span>
            </button>
          </div>
        </div>

        <p className="mt-5 text-center text-xs text-slate-500 dark:text-slate-400">
          {t("auth.newStreamer")}{" "}
          <Link to="/register" className="font-bold text-amber-600 dark:text-amber-400 hover:underline">
            {t("auth.registerHere")}
          </Link>
        </p>
        </TiltDepthCard>
      </motion.div>

      {authDialog && (
        <MessageDialog
          open
          type={authDialog.type}
          title={authDialog.title}
          description={authDialog.description}
          confirmLabel={authDialog.confirmLabel}
          showCancel={authDialog.showCancel}
          onConfirm={authDialog.onConfirm}
          onCancel={authDialog.onConfirm}
        />
      )}
    </div>
  );
}
