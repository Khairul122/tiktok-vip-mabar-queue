import { FormEvent, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Crown, Eye, EyeOff, Loader2, XCircle } from "lucide-react";
import { AssetImage } from "../components/AssetImage";
import {
  AmbientGridBackdrop,
  TactileButton,
  TiltDepthCard,
} from "../components/MotionPrimitives";
import { PreferencesToggle } from "../components/PreferencesToggle";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError, getStoredToken, saveAuthSession } from "../lib/apiClient";
import type { CheckSlugResponse } from "../types/api";

export function RegisterPage() {
  const navigate = useNavigate();
  const { t, langSwitching } = usePreferences();

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [tiktokHandle, setTiktokHandle] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [slugStatus, setSlugStatus] = useState<CheckSlugResponse | null>(null);
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (getStoredToken()) {
      navigate("/dashboard", { replace: true });
    }
  }, [navigate]);

  function handleUsernameChange(val: string) {
    setUsername(val);
    if (!slugTouched) {
      const autoSlug = val
        .trim()
        .toLowerCase()
        .replace(/_/g, "-")
        .replace(/[^a-z0-9-]/g, "");
      setSlug(autoSlug);
    }
  }

  useEffect(() => {
    const candidate = slug.trim().toLowerCase();
    if (!candidate) {
      setSlugStatus(null);
      setCheckingSlug(false);
      return;
    }

    setCheckingSlug(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.checkSlug(candidate);
        setSlugStatus(res);
      } catch {
        setSlugStatus(null);
      } finally {
        setCheckingSlug(false);
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [slug]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Password minimal 8 karakter.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Konfirmasi password tidak cocok.");
      return;
    }
    if (slugStatus && !slugStatus.available) {
      setError(slugStatus.reason ?? "Slug tidak tersedia.");
      return;
    }

    setLoading(true);
    try {
      const res = await api.register({
        username: username.trim().toLowerCase(),
        display_name: displayName.trim(),
        slug: slug.trim().toLowerCase() || undefined,
        tiktok_unique_id: tiktokHandle.trim(),
        password,
      });
      saveAuthSession(res);
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registrasi gagal");
    } finally {
      setLoading(false);
    }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "https://domain.anda";
  const previewSlug = slug.trim().toLowerCase() || "slug-anda";

  return (
    <div className="desk-surface relative min-h-screen flex items-center justify-center overflow-hidden p-4">
      <AmbientGridBackdrop />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: langSwitching ? 0.76 : 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-lg"
      >
        <TiltDepthCard maxTilt={2.5} className="desk-panel rounded-xl p-6 sm:p-7 shadow-lg dark:shadow-black/30">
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
              <h1 className="truncate text-lg font-bold text-slate-900 dark:text-white">
                {t("auth.registerTitle")}
              </h1>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {t("auth.registerSubtitle")}
              </p>
            </div>
          </div>
          <PreferencesToggle />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("auth.usernameLogin")}
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => handleUsernameChange(e.target.value)}
                required
                placeholder="budi_gaming"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">3-32: a-z, 0-9, _</p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("auth.displayName")}
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                placeholder="Budi Gaming"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t("auth.permanentSlug")}
            </label>
            <div className="relative">
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                required
                placeholder="budi-gaming"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                {checkingSlug ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                ) : slugStatus?.available ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : slugStatus && !slugStatus.available ? (
                  <XCircle className="h-4 w-4 text-rose-500" />
                ) : null}
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-mono text-slate-500 dark:text-slate-400">
                Preview:{" "}
                <span className="text-amber-600 dark:text-amber-300">
                  {origin}/q/{previewSlug}
                </span>
              </span>
              {slugStatus && (
                <span
                  className={
                    slugStatus.available
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }
                >
                  {slugStatus.available ? "OK" : slugStatus.reason}
                </span>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t("auth.tiktokHandle")}
            </label>
            <input
              type="text"
              value={tiktokHandle}
              onChange={(e) => setTiktokHandle(e.target.value)}
              required
              placeholder="@budigaming"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("auth.password")}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  placeholder="Min. 8"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] pl-3.5 pr-9 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label="Toggle password"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("auth.confirmPassword")}
              </label>
              <input
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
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
            disabled={loading || checkingSlug || (slugStatus !== null && !slugStatus.available)}
            className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {loading ? t("auth.creatingAccount") : t("auth.createAccount")}
          </TactileButton>
        </form>

        <p className="mt-5 text-center text-xs text-slate-500 dark:text-slate-400">
          {t("auth.haveAccount")}{" "}
          <Link to="/login" className="font-bold text-amber-600 dark:text-amber-400 hover:underline">
            {t("auth.loginHere")}
          </Link>
        </p>
        </TiltDepthCard>
      </motion.div>
    </div>
  );
}
