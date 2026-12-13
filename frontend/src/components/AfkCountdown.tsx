import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

interface AfkCountdownProps {
  deadlineAt: string | null;
  serverRemainingSec?: number;
  className?: string;
}

function calcRemaining(deadlineAt: string | null): number | null {
  if (!deadlineAt) return null;
  const ts = Date.parse(deadlineAt);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, Math.ceil((ts - Date.now()) / 1000));
}

export function AfkCountdown({
  deadlineAt,
  serverRemainingSec,
  className = "",
}: AfkCountdownProps) {
  const [seconds, setSeconds] = useState<number | null>(() =>
    serverRemainingSec !== undefined ? serverRemainingSec : calcRemaining(deadlineAt)
  );

  useEffect(() => {
    if (serverRemainingSec !== undefined) {
      setSeconds(Math.max(0, serverRemainingSec));
    } else {
      setSeconds(calcRemaining(deadlineAt));
    }
  }, [deadlineAt, serverRemainingSec]);

  useEffect(() => {
    if (!deadlineAt) return;
    const id = window.setInterval(() => {
      const next = calcRemaining(deadlineAt);
      if (next !== null) {
        setSeconds(next);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [deadlineAt]);

  if (seconds === null) {
    return null;
  }

  const isExpired = seconds <= 0;
  const isUrgent = seconds > 0 && seconds <= 15;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const formatted = `${mins}:${secs.toString().padStart(2, "0")}`;

  const colorClass = isExpired
    ? "bg-rose-500/20 text-rose-300 border-rose-500/50 animate-pulse"
    : isUrgent
      ? "bg-amber-500/20 text-amber-300 border-amber-500/50"
      : "bg-cyan-500/15 text-cyan-300 border-cyan-500/40";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tracking-tight ${colorClass} ${className}`}
    >
      <Clock className="h-3 w-3 shrink-0" />
      {isExpired ? "AFK EXPIRED" : formatted}
    </span>
  );
}
