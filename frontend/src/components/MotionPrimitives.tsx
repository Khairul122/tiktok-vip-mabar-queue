import { useRef, type PointerEvent, type ReactNode } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from "framer-motion";

export const TACTILE_SPRING = {
  type: "spring" as const,
  stiffness: 480,
  damping: 32,
  mass: 0.8,
};

export const CRISP_EASE = [0.22, 1, 0.36, 1] as const;

export const staggerContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.045,
      delayChildren: 0.02,
    },
  },
};

export const staggerItemVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.24,
      ease: CRISP_EASE,
    },
  },
};

interface TiltDepthCardProps {
  children: ReactNode;
  className?: string;
  maxTilt?: number;
  glowColor?: string;
}

/**
 * Lightweight GPU-accelerated 3D perspective tilt card with subtle pointer spotlight.
 * Automatically disables 3D tilt when `prefers-reduced-motion` is active.
 */
export function TiltDepthCard({
  children,
  className = "",
  maxTilt = 4.5,
  glowColor = "rgba(245, 158, 11, 0.14)",
}: TiltDepthCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const pointerX = useMotionValue(50);
  const pointerY = useMotionValue(50);
  const spotOpacity = useMotionValue(0);

  const rotateX = useSpring(rawRotateX, { stiffness: 280, damping: 24 });
  const rotateY = useSpring(rawRotateY, { stiffness: 280, damping: 24 });
  const spotlight = useMotionTemplate`radial-gradient(280px circle at ${pointerX}% ${pointerY}%, ${glowColor}, transparent 70%)`;

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (shouldReduceMotion || e.pointerType === "touch") return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    rawRotateY.set((px - 0.5) * 2 * maxTilt);
    rawRotateX.set((0.5 - py) * 2 * maxTilt);
    pointerX.set(px * 100);
    pointerY.set(py * 100);
    spotOpacity.set(1);
  }

  function handlePointerLeave() {
    rawRotateX.set(0);
    rawRotateY.set(0);
    spotOpacity.set(0);
  }

  if (shouldReduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div style={{ perspective: 950 }} className="h-full">
      <motion.div
        ref={cardRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          rotateX,
          rotateY,
          transformStyle: "preserve-3d",
          willChange: "transform",
        }}
        className={`relative h-full ${className}`}
      >
        <motion.div
          aria-hidden="true"
          style={{ background: spotlight, opacity: spotOpacity }}
          className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] transition-opacity duration-200"
        />
        {children}
      </motion.div>
    </div>
  );
}

interface AmbientGridBackdropProps {
  className?: string;
}

/**
 * Ultra-lightweight SVG dot-matrix + subtle radial depth backdrop for entry & showcase pages.
 */
export function AmbientGridBackdrop({ className = "" }: AmbientGridBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      <svg
        className="h-full w-full text-slate-400/20 dark:text-slate-600/25 [mask-image:radial-gradient(65%_55%_at_50%_20%,black,transparent)]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="mabar-ambient-grid"
            width="28"
            height="28"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="1.5" cy="1.5" r="1.15" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#mabar-ambient-grid)" />
      </svg>
    </div>
  );
}

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
}

interface SegmentedTabsProps<T extends string> {
  items: SegmentedTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  className?: string;
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  layoutId,
  className = "",
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-[#0B0F19] p-1 ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              active
                ? "text-slate-950"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={TACTILE_SPRING}
                className="absolute inset-0 rounded-lg bg-amber-500 shadow-xs"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.icon}
              <span>{item.label}</span>
              {typeof item.count === "number" && (
                <span
                  className={`rounded-md px-1.5 py-0.2 text-[10px] font-mono font-bold ${
                    active
                      ? "bg-slate-950/15 text-slate-950"
                      : "bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {item.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function TactileButton({
  className = "",
  disabled,
  children,
  ...props
}: HTMLMotionProps<"button">) {
  return (
    <motion.button
      whileHover={disabled ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      transition={TACTILE_SPRING}
      disabled={disabled}
      className={className}
      {...props}
    >
      {children}
    </motion.button>
  );
}
