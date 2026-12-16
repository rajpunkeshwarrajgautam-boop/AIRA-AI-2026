import { motion } from "framer-motion";

interface ResearchProgressProps {
  phase: string;
  progress: number;
  label: string;
  isComplete?: boolean;
}

const PHASE_COLORS: Record<string, string> = {
  idle: "bg-claude-border-light",
  discovering: "bg-amber-500",
  analyzing: "bg-blue-500",
  synthesizing: "bg-purple-500",
  complete: "bg-emerald-500",
  error: "bg-red-500",
};

const PHASE_ICONS: Record<string, string> = {
  idle: "\u{1F680}",
  discovering: "🔍",
  analyzing: "📊",
  synthesizing: "⚙️",
  complete: "✅",
  error: "🔴",
};

export function ResearchProgress({ phase, progress, label, isComplete }: ResearchProgressProps) {
  const color = PHASE_COLORS[phase] || "bg-claude-border-light";
  return (
    <div className="mb-6 rounded-xl border border-claude-border-light bg-white p-5 dark:border-claude-border-dark dark:bg-stone-900"
      role="progressbar" aria-valuenow={progress} aria-valuemin={0}
    >
      <div className="mb-3 flex items-center gap-2">
        {isComplete ? (
          <span className="text-lg" aria-hidden="true">{"✅"}</span>
        ) : (
          <motion.span animate={phase !== "complete" ? { rotate: [0, 360] } : undefined}
            transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
            className="text-lg" aria-hidden="true">
            {PHASE_ICONS[phase] || PHASE_ICONS.idle}
          </motion.span>
        )}
        <span className="text-sm font-medium text-claude-text-light dark:text-white">{label}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-claude-surface2-light dark:bg-stone-800">
        <motion.div
          className={"h-full rounded-full " + color}
          initial={{ width: "0%" }}
          animate={{ width: progress + "%" }}
          transition={{ duration: 0.5, ease: "easeOut" }}
        />
      </div>
    </div>
  );
}
