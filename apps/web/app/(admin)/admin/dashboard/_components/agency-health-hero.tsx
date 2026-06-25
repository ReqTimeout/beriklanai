"use client";

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { HeartPulse } from "lucide-react";

export function AgencyHealthHero({
  healthScore,
  healthBg,
  healthText,
  healthLabel,
  workerCounts,
}: {
  healthScore: number;
  healthBg: string;
  healthText: string;
  healthLabel: string;
  workerCounts: { success: number; stale: number; error: number };
}) {
  const circumference = 2 * Math.PI * 34;
  return (
    <motion.div
      whileHover={{ scale: 1.005, y: -2 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={cn(
        "relative overflow-hidden rounded-2xl border p-5 lg:p-6 h-full",
        healthBg
      )}
    >
      <div className="absolute -right-12 -top-12 size-48 rounded-full bg-white/5 blur-2xl" />
      <div className="relative flex items-start justify-between gap-4 h-full">
        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <HeartPulse className={cn("size-3.5", healthText)} />
            Agency Health
            <span className="text-[10px]">💚</span>
          </div>
          <div className="flex items-baseline gap-2">
            <motion.span
              className={cn("text-5xl font-bold tabular-nums leading-none tracking-tight", healthText)}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, ease: "easeOut" }}
            >
              {healthScore}
            </motion.span>
            <span className="text-base font-medium text-muted-foreground">/ 100</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn("text-sm font-semibold", healthText)}>{healthLabel}</span>
            <span className="text-xs text-muted-foreground">
              · {healthScore >= 80 ? "Sistem sehat, gas terus!" : healthScore >= 60 ? "Ada yang perlu dicek" : "Perlu tindakan segera"}
            </span>
          </div>
          <div className="pt-2 flex items-center gap-3 text-xs flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-emerald-500" />
              <span className="text-muted-foreground">Workers</span>
              <span className="font-semibold tabular-nums">{workerCounts.success}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-amber-500" />
              <span className="text-muted-foreground">Stale</span>
              <span className="font-semibold tabular-nums">{workerCounts.stale}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-rose-500" />
              <span className="text-muted-foreground">Error</span>
              <span className="font-semibold tabular-nums">{workerCounts.error}</span>
            </div>
          </div>
        </div>
        <div className="shrink-0">
          <svg width="80" height="80" className="-rotate-90">
            <circle cx="40" cy="40" r="34" fill="none" stroke="currentColor" strokeWidth="6" className="text-muted/30" />
            <motion.circle
              cx="40"
              cy="40"
              r="34"
              fill="none"
              stroke={healthScore >= 80 ? "#22c55e" : healthScore >= 60 ? "#eab308" : "#ef4444"}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={{ strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: circumference * (1 - Math.min(healthScore, 100) / 100) }}
              transition={{ duration: 1.2, ease: "easeOut", delay: 0.3 }}
            />
          </svg>
        </div>
      </div>
    </motion.div>
  );
}
