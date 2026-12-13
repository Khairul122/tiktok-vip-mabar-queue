import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X } from "lucide-react";
import { usePreferences } from "../context/PreferencesContext";

export type MessageDialogType = "confirm" | "info" | "success" | "warning" | "danger" | "prompt";

export interface MessageDialogProps {
  open: boolean;
  type?: MessageDialogType;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  showCancel?: boolean;
  promptLabel?: string;
  promptPlaceholder?: string;
  promptDefaultValue?: string;
  promptRequired?: boolean;
  loading?: boolean;
  onConfirm: (promptValue?: string) => void | Promise<void>;
  onCancel: () => void;
}

export function MessageDialog({
  open,
  type = "confirm",
  title,
  description,
  confirmLabel,
  cancelLabel,
  showCancel,
  promptLabel,
  promptPlaceholder = "",
  promptDefaultValue = "",
  promptRequired = false,
  loading = false,
  onConfirm,
  onCancel,
}: MessageDialogProps) {
  const { t } = usePreferences();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [promptValue, setPromptValue] = useState(promptDefaultValue);

  useEffect(() => {
    if (open) {
      setPromptValue(promptDefaultValue);
    }
  }, [open, promptDefaultValue]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || type === "danger") return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && !loading) {
        onCancel();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, [type, loading, onCancel]);

  function handleDialogCancel(e: React.SyntheticEvent<HTMLDialogElement>) {
    e.preventDefault();
    if (!loading) {
      onCancel();
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    void onConfirm(type === "prompt" ? promptValue : undefined);
  }

  const hasCancelButton = showCancel ?? (type !== "info" && type !== "success");
  const resolvedCancelLabel = cancelLabel ?? t("common.cancel");
  const resolvedConfirmLabel =
    confirmLabel ??
    (type === "info"
      ? t("common.understood")
      : type === "success"
        ? t("common.ok")
        : type === "danger"
          ? hasCancelButton
            ? t("common.continue")
            : t("common.close")
          : type === "warning"
            ? t("common.confirm")
            : t("common.save"));

  const theme = {
    info: {
      icon: Info,
      iconStyle: "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200",
      btn: "bg-amber-500 text-slate-950 hover:bg-amber-400",
    },
    success: {
      icon: CheckCircle2,
      iconStyle: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      btn: "bg-emerald-600 text-white hover:bg-emerald-500",
    },
    confirm: {
      icon: CheckCircle2,
      iconStyle: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
      btn: "bg-amber-500 text-slate-950 hover:bg-amber-400",
    },
    warning: {
      icon: AlertTriangle,
      iconStyle: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
      btn: "bg-amber-500 text-slate-950 hover:bg-amber-400",
    },
    danger: {
      icon: ShieldAlert,
      iconStyle: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
      btn: "bg-rose-600 text-white hover:bg-rose-500",
    },
    prompt: {
      icon: ShieldAlert,
      iconStyle: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
      btn: "bg-amber-500 text-slate-950 hover:bg-amber-400",
    },
  }[type];

  const Icon = theme.icon;
  const isDestructive = type === "danger" || type === "warning";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={handleDialogCancel}
      {...({ closedby: type === "danger" ? "closerequest" : "any" } as Record<string, unknown>)}
      className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121826] p-0 text-slate-900 dark:text-slate-100 shadow-2xl"
    >
      <form onSubmit={handleSubmit} className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${theme.iconStyle}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <h1 id={titleId} className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                {title}
              </h1>
              {description && (
                <div className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {description}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            aria-label={t("common.close")}
            className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {type === "prompt" && (
          <div className="mt-4">
            {promptLabel && (
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {promptLabel}
              </label>
            )}
            <input
              type="text"
              autoFocus
              required={promptRequired}
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={promptPlaceholder}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F19] px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          {hasCancelButton && (
            <button
              type="button"
              autoFocus={isDestructive}
              onClick={onCancel}
              disabled={loading}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
            >
              {resolvedCancelLabel}
            </button>
          )}
          <button
            type="submit"
            autoFocus={!hasCancelButton}
            disabled={loading}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${theme.btn}`}
          >
            {loading ? t("common.processing") : resolvedConfirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
