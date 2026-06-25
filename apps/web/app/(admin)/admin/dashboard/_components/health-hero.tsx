"use client";

import { motion } from "framer-motion";
import { HeartPulse } from "lucide-react";
import { HealthScoreRing } from "@/components/admin/v3-extras";
import { cn } from "@/lib/utils";

interface HealthHeroProps {
  healthScore: number;
  workerCounts: { success: number; stale: number; error: number };
}

export function HealthHero({ healthScore, workerCounts }: HealthHeroProps) {
  const healthStatus = healthScore >= 80 ? "sehat" : healthScore >= 60 ? "perhatian" : "kritis";
  const healthSubtext =
    healthStatus === "sehat"
      ? "Semua sistem sehat. Gas terus! 🚀"
      : healthStatus === "perhatian"
        ? "Ada yang perlu dicek. Yuk lihat."
        : "Perlu tindakan segera. Yuk prioritaskan.";

  return (
    <motion.div
      whileHover={{ scale: 1.005, y: -2 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={cn(
        "relative overflow-hidden rounded-2xl border-2 p-6 lg:p-7 h-full",
        healthStatus === "sehat" && "border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent",
        healthStatus === "perhatian" && "border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent",
        healthStatus === "kritis" && "border-rose-500/30 bg-gradient-to-br from-rose-500/10 via-rose-500/5 to-transparent",
      )}
    >
      <div className="absolute -right-16 -top-16 size-64 rounded-full bg-white/5 blur-3xl" />
      <div className="relative flex items-center justify-between gap-6">
        <div className="flex-1 space-y-3">
          <div className="flex items-center gap-2">
            <HeartPulse className={cn(
              "size-4",
              healthStatus === "sehat" && "text-emerald-600 dark:text-emerald-400",
              healthStatus === "perhatian" && "text-amber-600 dark:text-amber-400",
              healthStatus === "kritis" && "text-rose-600 dark:text-rose-400",
            )} />
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Agency Health</span>
          </div>
          <div>
            <div className="flex items-baseline gap-1.5">
              <motion.span
                className={cn(
                  "text-6xl font-bold tabular-nums leading-none tracking-tight",
                  healthStatus === "sehat" && "text-emerald-600 dark:text-emerald-400",
                  healthStatus === "perhatian" && "text-amber-600 dark:text-amber-400",
                  healthStatus === "kritis" && "text-rose-600 dark:text-rose-400",
                )}
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.5, ease: "easeOut" }}
              >
                {healthScore}
              </motion.span>
              <span className="text-base font-medium text-muted-foreground">/ 100</span>
            </div>
            <p className="mt-1 text-sm font-medium text-muted-foreground">
              {healthStatus === "sehat" && "💚 "}
              {healthStatus === "perhatian" && "💛 "}
              {healthStatus === "kritis" && "❤️ "}
              {healthSubtext}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-emerald-500" />
              <span className="text-muted-foreground">Aman</span>
              <span className="font-bold tabular-nums">{workerCounts.success}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-amber-500" />
              <span className="text-muted-foreground">Stale</span>
              <span className="font-bold tabular-nums">{workerCounts.stale}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-rose-500" />
              <span className="text-muted-foreground">Error</span>
              <span className="font-bold tabular-nums">{workerCounts.error}</span>
            </div>
          </div>
        </div>
        <HealthScoreRing score={healthScore} size={100} />
      </div>
    </motion.div>
  );
}

export function HealthHeroSkeleton() {
  return (
    <div className="rounded-2xl border p-6 lg:p-7 h-full">
      <div className="flex items-center gap-2 mb-4">
        <div className="size-4 rounded-full bg-muted animate-pulse" />
        <div className="h-4 w-32 bg-muted animate-pulse rounded" />
      </div>
      <div className="h-16 w-32 mb-2 bg-muted animate-pulse rounded" />
      <div className="h-5 w-64 mb-4 bg-muted animate-pulse rounded" />
      <div className="flex items-center gap-4">
        <div className="h-24 w-24 rounded-full bg-muted animate-pulse" />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-full bg-muted animate-pulse rounded" />
          <div className="h-4 w-3/4 bg-muted animate-pulse rounded" />
          <div className="h-4 w-2/3 bg-muted animate-pulse rounded" />
        </div>
      </div>
    </div>
  );
}
