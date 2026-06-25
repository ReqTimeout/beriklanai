"use client";

import { motion } from "framer-motion";
import { AlertCircle, Clock, ArrowRight, Sparkles, ListTodo, AlertTriangle, HeartPulse } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AdminBadge, HeroKpi } from "@/components/admin";
import { HealthScoreRing } from "@/components/admin/v3-extras";

interface ActionBannerProps {
  criticalAlerts: number;
  stalePending: number;
  workerErrorCount: number;
  pendingApprovals: number;
  warningAlerts: number;
}

export function DashboardActionBanner({
  criticalAlerts,
  stalePending,
  workerErrorCount,
  pendingApprovals,
  warningAlerts,
}: ActionBannerProps) {
  if (criticalAlerts === 0 && stalePending === 0 && workerErrorCount === 0) return null;

  const isCritical = criticalAlerts > 0;
  const title = isCritical
    ? `${criticalAlerts} alert butuh aksi sekarang`
    : stalePending > 0
      ? `${stalePending} approval lewat SLA 24 jam`
      : `${workerErrorCount} worker error`;

  const description = isCritical
    ? "Triage dulu sebelum yang lain. Klik tombol di samping."
    : stalePending > 0
      ? "Item ini udah nunggu lebih dari 24 jam — SLA breach."
      : "Worker gagal, perlu restart atau fix konfigurasi.";

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "relative overflow-hidden rounded-2xl border-2 p-5",
        isCritical
          ? "border-rose-500/40 bg-gradient-to-br from-rose-500/10 via-rose-500/5 to-transparent"
          : "border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent",
      )}
    >
      <div className="absolute -right-12 -top-12 size-48 rounded-full bg-white/5 blur-2xl" />
      <div className="relative flex items-start gap-4">
        <motion.div
          animate={{ scale: [1, 1.1, 1] }}
          transition={{ duration: 2, repeat: Infinity }}
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl",
            isCritical ? "bg-rose-500/20 text-rose-600 dark:text-rose-400" : "bg-amber-500/20 text-amber-600 dark:text-amber-400",
          )}
        >
          {isCritical ? <AlertCircle className="size-6" /> : <Clock className="size-6" />}
        </motion.div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold">{title}</h2>
            <AdminBadge label={isCritical ? "KRITIS" : "WARNING"} tone={isCritical ? "red" : "amber"} />
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {isCritical && (
              <Button asChild size="sm" variant="destructive">
                <Link href="/admin/alerts?severity=critical">
                  Triage Alerts <ArrowRight className="ml-1 size-3" />
                </Link>
              </Button>
            )}
            {stalePending > 0 && (
              <Button asChild size="sm">
                <Link href="/admin/queues?status=pending&stale=1">
                  Review Approvals <ArrowRight className="ml-1 size-3" />
                </Link>
              </Button>
            )}
            {workerErrorCount > 0 && (
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/workers?status=error">
                  Inspect Workers <ArrowRight className="ml-1 size-3" />
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

interface HealthHeroProps {
  healthScore: number;
  workerCounts: { success: number; stale: number; error: number };
}

export function DashboardHealthHero({ healthScore, workerCounts }: HealthHeroProps) {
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
        "relative overflow-hidden rounded-2xl border-2 p-6 lg:p-8 h-full",
        healthStatus === "sehat" && "border-emerald-500/40 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent",
        healthStatus === "perhatian" && "border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent",
        healthStatus === "kritis" && "border-rose-500/40 bg-gradient-to-br from-rose-500/10 via-rose-500/5 to-transparent",
      )}
    >
      <div className="absolute -right-20 -top-20 size-80 rounded-full bg-white/5 blur-3xl" />
      <div className="relative grid grid-cols-1 gap-6 sm:grid-cols-[1fr_auto]">
        <div className="flex-1 space-y-4">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className={cn(
                "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
                healthStatus === "sehat" && "bg-emerald-400",
                healthStatus === "perhatian" && "bg-amber-400",
                healthStatus === "kritis" && "bg-rose-400",
              )}></span>
              <span className={cn(
                "relative inline-flex h-2 w-2 rounded-full",
                healthStatus === "sehat" && "bg-emerald-500",
                healthStatus === "perhatian" && "bg-amber-500",
                healthStatus === "kritis" && "bg-rose-500",
              )}></span>
            </span>
            <HeartPulse className={cn(
              "size-4",
              healthStatus === "sehat" && "text-emerald-600 dark:text-emerald-400",
              healthStatus === "perhatian" && "text-amber-600 dark:text-amber-400",
              healthStatus === "kritis" && "text-rose-600 dark:text-rose-400",
            )} />
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Agency Health Score</span>
          </div>
          <div>
            <div className="flex items-baseline gap-1.5">
              <motion.span
                className={cn(
                  "text-7xl font-bold tabular-nums leading-none tracking-tight",
                  healthStatus === "sehat" && "bg-gradient-to-br from-emerald-500 to-teal-500 bg-clip-text text-transparent",
                  healthStatus === "perhatian" && "bg-gradient-to-br from-amber-500 to-orange-500 bg-clip-text text-transparent",
                  healthStatus === "kritis" && "bg-gradient-to-br from-rose-500 to-red-600 bg-clip-text text-transparent",
                )}
                initial={{ opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.5, ease: "easeOut" }}
              >
                {healthScore}
              </motion.span>
              <span className="text-base font-medium text-muted-foreground">/ 100</span>
            </div>
            <p className="mt-1.5 text-sm font-medium text-muted-foreground">
              {healthStatus === "sehat" && "💚 "}
              {healthStatus === "perhatian" && "💛 "}
              {healthStatus === "kritis" && "❤️ "}
              {healthSubtext}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5 text-center">
              <div className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {workerCounts.success}
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                🟢 Healthy
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5 text-center">
              <div className="text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {workerCounts.stale}
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                🟡 Stale
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2.5 text-center">
              <div className="text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {workerCounts.error}
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                🔴 Error
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-center">
          <HealthScoreRing score={healthScore} size={140} label="Health" />
        </div>
      </div>
    </motion.div>
  );
}

export function DashboardQuickActions({ pendingApprovals, openAlerts }: { pendingApprovals: number; openAlerts: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed bg-muted/20 p-3">
      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick:</span>
      <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
        <Link href="/admin/queues?status=pending&risk=LOW">
          <span className="text-emerald-600">✓</span>
          Approve Low Risk
          {pendingApprovals > 0 && (
            <span className="ml-0.5 rounded bg-emerald-500/15 px-1 text-[10px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
              {pendingApprovals}
            </span>
          )}
        </Link>
      </Button>
      <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
        <Link href="/admin/workers">
          <span>↻</span>
          Sync Data
        </Link>
      </Button>
      <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
        <Link href="/admin/alerts">
          <AlertTriangle className="size-3" />
          Review Alerts
          {openAlerts > 0 && (
            <span className="ml-0.5 rounded bg-rose-500/15 px-1 text-[10px] font-bold tabular-nums text-rose-700 dark:text-rose-300">
              {openAlerts}
            </span>
          )}
        </Link>
      </Button>
      <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
        <Link href="/admin/brain">
          <Sparkles className="size-3 text-violet-500" />
          Tanya Brain
        </Link>
      </Button>
    </div>
  );
}
