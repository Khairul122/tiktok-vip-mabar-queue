import { FormEvent, useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Flag, Pause, Play, Plus, Trash2 } from "lucide-react";
import { DashboardShell } from "../components/DashboardShell";
import {
  staggerContainerVariants,
  staggerItemVariants,
  TactileButton,
} from "../components/MotionPrimitives";
import { useDashboard } from "../context/DashboardContext";
import { usePreferences } from "../context/PreferencesContext";
import { api, ApiError } from "../lib/apiClient";
import type { MatchRequeueMode, VipPackage } from "../types/api";

export function SessionsPage() {
  const {
    isStreamer,
    sessions,
    setSessions,
    sessionId,
    setSessionId,
    snapshot,
    setSnapshot,
    refreshSessions,
    runAction,
    showToast,
    openConfirm,
  } = useDashboard();
  const { t } = usePreferences();

  const [newTitle, setNewTitle] = useState("Mabar Push Rank Malam");
  const [newGame, setNewGame] = useState("Mobile Legends");
  const [newSlug, setNewSlug] = useState("");
  const [newPartySize, setNewPartySize] = useState(4);
  const [newAfkSec, setNewAfkSec] = useState(60);
  const [newRatio, setNewRatio] = useState(3);
  const [newRequeueMode, setNewRequeueMode] = useState<MatchRequeueMode>("requeue_tail");

  const [setPartySize, setSetPartySize] = useState(4);
  const [setAfkSec, setSetAfkSec] = useState(60);
  const [setRatio, setSetRatio] = useState(3);
  const [setMaxHold, setSetMaxHold] = useState(2);
  const [setSkipConsumes, setSetSkipConsumes] = useState(true);
  const [setRequeueMode, setSetRequeueMode] = useState<MatchRequeueMode>("requeue_tail");
  const [carryOverTitle, setCarryOverTitle] = useState("");

  const [packages, setPackages] = useState<VipPackage[]>([]);
  const [pkgSource, setPkgSource] = useState("tiktok_gift");
  const [pkgTrigger, setPkgTrigger] = useState("");
  const [pkgMinAmount, setPkgMinAmount] = useState(0);
  const [pkgLabel, setPkgLabel] = useState("");
  const [pkgWeight, setPkgWeight] = useState(100);
  const [pkgMatches, setPkgMatches] = useState(1);

  useEffect(() => {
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
  }, [snapshot]);

  const loadPackages = useCallback(async () => {
    if (!isStreamer) return;
    try {
      const list = await api.listPackages();
      setPackages(list);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to load packages");
    }
  }, [isStreamer, showToast]);

  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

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
      showToast("ok", `Session "${created.title}" created (${created.session_code})`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to create session");
    }
  }

  async function handleSaveRules(e: FormEvent) {
    e.preventDefault();
    if (!snapshot) return;
    await runAction(
      () =>
        api.updateSession(snapshot.session.id, {
          party_size: setPartySize,
          afk_timeout_sec: setAfkSec,
          vip_to_regular_ratio: setRatio,
          max_hold_count: setMaxHold,
          skip_consumes_match: setSkipConsumes,
          match_requeue_mode: setRequeueMode,
        }),
      "Session rules updated"
    );
  }

  async function handleToggleRegular() {
    if (!snapshot) return;
    const nextOpen = snapshot.session.regular_queue_open !== 1;
    await runAction(
      () => api.updateSession(snapshot.session.id, { regular_queue_open: nextOpen }),
      nextOpen ? "Regular queue opened" : "Regular queue closed"
    );
  }

  async function handleTogglePause() {
    if (!snapshot) return;
    const nextStatus = snapshot.session.status === "PAUSED" ? "LIVE" : "PAUSED";
    await runAction(
      () => api.updateSession(snapshot.session.id, { status: nextStatus }),
      nextStatus === "PAUSED" ? "Session paused" : "Session resumed (LIVE)"
    );
  }

  function confirmEndSession(e: FormEvent) {
    e.preventDefault();
    if (!snapshot) return;
    openConfirm({
      type: "danger",
      title: t("sessions.endConfirmTitle", { title: snapshot.session.title }),
      description: carryOverTitle.trim()
        ? t("sessions.endConfirmCarry", { target: carryOverTitle.trim() })
        : t("sessions.endConfirmPlain"),
      confirmLabel: carryOverTitle.trim() ? t("sessions.endCarryBtn") : t("sessions.endBtn"),
      action: async () => {
        try {
          const res = await api.endSession(snapshot.session.id, carryOverTitle);
          setCarryOverTitle("");
          if (res.new_session) {
            await refreshSessions(res.new_session.id);
            showToast(
              "ok",
              `Session ended. ${res.carried_entries} entries carried over to "${res.new_session.title}"`
            );
          } else {
            await refreshSessions(res.ended_session.id);
            setSnapshot((prev) => (prev ? { ...prev, session: res.ended_session } : null));
            showToast("ok", "Session ended");
          }
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to end session");
        }
      },
    });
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
      showToast("ok", `Package "${created.label}" added`);
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to create package");
    }
  }

  async function handleTogglePackageActive(pkg: VipPackage) {
    try {
      const updated = await api.updatePackage(pkg.id, {
        is_active: pkg.is_active !== 1,
      });
      setPackages((prev) => prev.map((p) => (p.id === pkg.id ? updated : p)));
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.message : "Failed to update package");
    }
  }

  function confirmDeletePackage(pkg: VipPackage) {
    openConfirm({
      type: "danger",
      title: t("sessions.pkgDeleteTitle", { label: pkg.label }),
      description: t("sessions.pkgDeleteDesc"),
      confirmLabel: t("sessions.pkgDeleteConfirm"),
      action: async () => {
        try {
          await api.deletePackage(pkg.id);
          setPackages((prev) => prev.filter((p) => p.id !== pkg.id));
          showToast("ok", `Package "${pkg.label}" deleted`);
        } catch (err) {
          showToast("err", err instanceof ApiError ? err.message : "Failed to delete package");
        }
      },
    });
  }

  return (
    <DashboardShell title={t("sessions.title")} subtitle={t("sessions.subtitle")}>
      <motion.div
        variants={staggerContainerVariants}
        initial="hidden"
        animate="visible"
        className="space-y-6"
      >
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Buat Sesi Baru */}
          <motion.form
            variants={staggerItemVariants}
            onSubmit={handleCreateSession}
            className="desk-panel rounded-xl p-5 space-y-3"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t("sessions.createTitle")}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t("sessions.sessionTitle")}
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t("sessions.gameName")}
                </label>
                <input
                  type="text"
                  required
                  value={newGame}
                  onChange={(e) => setNewGame(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("sessions.sessionCode")}
              </label>
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder={t("sessions.autoIfEmpty")}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Party
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newPartySize}
                  onChange={(e) => setNewPartySize(Number(e.target.value) || 1)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  AFK (s)
                </label>
                <input
                  type="number"
                  min={15}
                  max={300}
                  value={newAfkSec}
                  onChange={(e) => setNewAfkSec(Number(e.target.value) || 60)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  VIP:Reg
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={newRatio}
                  onChange={(e) => setNewRatio(Number(e.target.value) || 0)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t("sessions.requeueMode")}
              </label>
              <select
                value={newRequeueMode}
                onChange={(e) => setNewRequeueMode(e.target.value as MatchRequeueMode)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white"
              >
                <option value="requeue_tail">{t("sessions.requeueTail")}</option>
                <option value="consecutive">{t("sessions.requeueConsecutive")}</option>
              </select>
            </div>
            <TactileButton
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("sessions.createBtn")}
            </TactileButton>
          </motion.form>

          {/* Kontrol & Aturan Sesi Aktif */}
          <motion.div variants={staggerItemVariants} className="desk-panel rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {t("sessions.rulesTitle")}
              </h2>
              {snapshot && (
                <span className="rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {snapshot.session.session_code}
                </span>
              )}
            </div>

            {!snapshot ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t("sessions.noActive")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleRegular()}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                      snapshot.session.regular_queue_open === 1
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0F19] text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    {t("arena.regularLabel")}{" "}
                    {snapshot.session.regular_queue_open === 1
                      ? t("common.open")
                      : t("common.closed")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {snapshot.session.status === "PAUSED" ? (
                      <>
                        <Play className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> Pause
                      </>
                    )}
                  </button>
                </div>

                <form
                  onSubmit={handleSaveRules}
                  className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3"
                >
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                        Party Size
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={setPartySize}
                        onChange={(e) => setSetPartySize(Number(e.target.value) || 1)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                        AFK (s)
                      </label>
                      <input
                        type="number"
                        min={15}
                        max={300}
                        value={setAfkSec}
                        onChange={(e) => setSetAfkSec(Number(e.target.value) || 60)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                        VIP : Reg
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={setRatio}
                        onChange={(e) => setSetRatio(Number(e.target.value) || 0)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                        Max Hold
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={setMaxHold}
                        onChange={(e) => setSetMaxHold(Number(e.target.value) || 0)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      value={setRequeueMode}
                      onChange={(e) => setSetRequeueMode(e.target.value as MatchRequeueMode)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="requeue_tail">{t("sessions.requeueTail")}</option>
                      <option value="consecutive">{t("sessions.requeueConsecutive")}</option>
                    </select>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={setSkipConsumes}
                        onChange={(e) => setSetSkipConsumes(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                      {t("sessions.skipConsumes")}
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3.5 py-1.5 text-xs font-bold text-slate-900 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    {t("sessions.saveRules")}
                  </button>
                </form>

                <form
                  onSubmit={confirmEndSession}
                  className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3"
                >
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t("sessions.endLabel")}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={carryOverTitle}
                      onChange={(e) => setCarryOverTitle(e.target.value)}
                      placeholder={t("sessions.endPlaceholder")}
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                    >
                      <Flag className="h-3.5 w-3.5" />
                      {carryOverTitle.trim() ? t("sessions.endCarryBtn") : t("sessions.endBtn")}
                    </button>
                  </div>
                </form>
              </>
            )}
          </motion.div>
        </div>

        {/* Daftar Sesi */}
        <section className="desk-panel rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t("sessions.historyTitle", { count: sessions.length })}
          </h2>
          {sessions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t("sessions.historyEmpty")}
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSessionId(s.id)}
                  className={`rounded-lg border p-3 text-left transition ${
                    s.id === sessionId
                      ? "border-amber-500 bg-amber-500/5 dark:bg-[#0D1322]"
                      : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] hover:border-slate-300 dark:hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      {s.title}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        s.status === "LIVE"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {s.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {s.game_name} · Party {s.party_size} · {s.session_code}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Paket VIP (Streamer Only) */}
        {isStreamer && (
          <section className="desk-panel rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t("sessions.pkgTitle", { count: packages.length })}
            </h2>
            <div className="grid gap-5 lg:grid-cols-12">
              <form
                onSubmit={handleCreatePackage}
                className="lg:col-span-5 space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] p-4 h-fit"
              >
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {t("sessions.pkgAddTitle")}
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={pkgSource}
                    onChange={(e) => setPkgSource(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-2 text-xs text-slate-900 dark:text-white"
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
                    placeholder={t("sessions.pkgTriggerPh")}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={pkgLabel}
                  onChange={(e) => setPkgLabel(e.target.value)}
                  placeholder={t("sessions.pkgLabelPh")}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                />
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Min Coin/IDR
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pkgMinAmount}
                      onChange={(e) => setPkgMinAmount(Number(e.target.value) || 0)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Match
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={pkgMatches}
                      onChange={(e) => setPkgMatches(Number(e.target.value) || 1)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Weight
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={pkgWeight}
                      onChange={(e) => setPkgWeight(Number(e.target.value) || 1)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121826] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  {t("sessions.pkgSave")}
                </button>
              </form>

              <div className="lg:col-span-7 space-y-2">
                {packages.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t("sessions.pkgEmpty")}
                  </p>
                ) : (
                  packages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{pkg.label}</p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {pkg.source_type} · trigger: <code>{pkg.trigger_key}</code> · min:{" "}
                          {pkg.min_amount} · {pkg.matches_granted} match (weight {pkg.tier_weight})
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleTogglePackageActive(pkg)}
                          className={`rounded px-2.5 py-1 font-bold ${
                            pkg.is_active === 1
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                          }`}
                        >
                          {pkg.is_active === 1 ? t("common.active") : t("common.inactive")}
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmDeletePackage(pkg)}
                          title={t("common.delete")}
                          className="rounded border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}
      </motion.div>
    </DashboardShell>
  );
}
