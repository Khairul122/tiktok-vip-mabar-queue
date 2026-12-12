import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Crown, Loader2, XCircle } from "lucide-react";
import { api, ApiError, getStoredToken, saveAuthSession } from "../lib/apiClient";
import type { CheckSlugResponse } from "../types/api";

export function RegisterPage() {
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [tiktokHandle, setTiktokHandle] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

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
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/90 p-7 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <Crown className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Daftar Akun Streamer</h1>
            <p className="text-xs text-slate-400">
              Dapatkan URL antrian permanen & kontrol multi-room TikTok Live
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Username Login
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => handleUsernameChange(e.target.value)}
                required
                placeholder="budi_gaming"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">3-32 karakter: a-z, 0-9, _</p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Nama Tampilan
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                placeholder="Budi Gaming"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Slug URL Antrian Permanen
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
                className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-3 pr-9 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                {checkingSlug ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                ) : slugStatus?.available ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : slugStatus && !slugStatus.available ? (
                  <XCircle className="h-4 w-4 text-rose-400" />
                ) : null}
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-mono text-slate-400">
                Preview: <span className="text-amber-300">{origin}/q/{previewSlug}</span>
              </span>
              {slugStatus && (
                <span className={slugStatus.available ? "text-emerald-400" : "text-rose-400"}>
                  {slugStatus.available ? "Slug tersedia" : slugStatus.reason}
                </span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Handle Akun TikTok
            </label>
            <input
              type="text"
              value={tiktokHandle}
              onChange={(e) => setTiktokHandle(e.target.value)}
              required
              placeholder="@budigaming"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                placeholder="Min. 8 karakter"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Konfirmasi Password
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                placeholder="Ulangi password"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || checkingSlug || (slugStatus !== null && !slugStatus.available)}
            className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {loading ? "Mendaftarkan Akun..." : "Buat Akun Streamer"}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-slate-400">
          Sudah punya akun?{" "}
          <Link to="/login" className="font-semibold text-amber-400 hover:text-amber-300">
            Masuk di sini
          </Link>
        </p>
      </div>
    </div>
  );
}
