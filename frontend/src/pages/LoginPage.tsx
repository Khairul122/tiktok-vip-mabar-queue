import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Crown, Shield, UserCheck } from "lucide-react";
import { api, ApiError, getStoredToken, saveAuthSession } from "../lib/apiClient";
import type { AccountType } from "../types/api";

export function LoginPage() {
  const navigate = useNavigate();
  const [accountType, setAccountType] = useState<AccountType>("streamer");
  const [streamerSlug, setStreamerSlug] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (getStoredToken()) {
      navigate("/dashboard", { replace: true });
    }
  }, [navigate]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (accountType === "moderator" && !streamerSlug.trim()) {
      setError("Slug Streamer wajib diisi untuk login sebagai Moderator.");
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
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login gagal");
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
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-7 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
            <Crown className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Mabar VIP Queue</h1>
            <p className="text-xs text-slate-400">Multi-Streamer Control Panel</p>
          </div>
        </div>

        {/* 2 Tab: Streamer vs Moderator */}
        <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
          <button
            type="button"
            onClick={() => {
              setAccountType("streamer");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              accountType === "streamer"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            Streamer
          </button>
          <button
            type="button"
            onClick={() => {
              setAccountType("moderator");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              accountType === "moderator"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Moderator
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {accountType === "moderator" && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Slug Streamer
              </label>
              <input
                type="text"
                value={streamerSlug}
                onChange={(e) => setStreamerSlug(e.target.value)}
                required
                placeholder="contoh: demo-mabar"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Slug publik milik streamer tempat Anda bertugas.
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Username {accountType === "moderator" ? "Moderator" : "Streamer"}
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              placeholder={accountType === "streamer" ? "demo_streamer" : "demo_mod"}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {loading
              ? "Memproses..."
              : accountType === "streamer"
                ? "Masuk sebagai Streamer"
                : "Masuk sebagai Moderator"}
          </button>
        </form>

        {/* Demo Quick Fill */}
        <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-2">
            Akun Demo (Uji Cepat)
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => fillDemo("streamer")}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-left text-[11px] text-slate-300 hover:border-amber-400/50 hover:text-white"
            >
              <span className="block font-semibold text-amber-300">Streamer</span>
              <span className="font-mono text-slate-400">demo_streamer / demo1234</span>
            </button>
            <button
              type="button"
              onClick={() => fillDemo("moderator")}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-left text-[11px] text-slate-300 hover:border-amber-400/50 hover:text-white"
            >
              <span className="block font-semibold text-sky-300">Moderator</span>
              <span className="font-mono text-slate-400">demo-mabar · demo_mod</span>
            </button>
          </div>
        </div>

        <p className="mt-5 text-center text-xs text-slate-400">
          Streamer baru?{" "}
          <Link to="/register" className="font-semibold text-amber-400 hover:text-amber-300">
            Daftar akun di sini
          </Link>
        </p>
      </div>
    </div>
  );
}
