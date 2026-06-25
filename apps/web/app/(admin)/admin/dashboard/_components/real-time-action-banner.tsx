"use client";

import { useWSChannel } from "@/components/providers/ws-provider";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, Clock, ArrowRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin";
import { cn } from "@/lib/utils";

interface ActionBannerProps {
  criticalAlerts: number;
  stalePending: number;
  workerErrorCount: number;
  pendingApprovals: number;
  warningAlerts: number;
}

export function RealTimeActionBanner({
  criticalAlerts: initialCritical,
  stalePending: initialStale,
  workerErrorCount: initialErrors,
  pendingApprovals: initialPending,
  warningAlerts: initialWarning,
}: ActionBannerProps) {
  const [data, setData] = useState({
    criticalAlerts: initialCritical,
    stalePending: initialStale,
    workerErrorCount: initialErrors,
    pendingApprovals: initialPending,
    warningAlerts: initialWarning,
  });

  // Real-time updates from WebSocket
  useWSChannel("dashboard", (update) => {
    const msg = update as any;
    if (msg.type === "dashboard-updated" && msg.data) {
      setData((prev) => ({
        ...prev,
        criticalAlerts: msg.data.criticalAlerts ?? prev.criticalAlerts,
        stalePending: msg.data.stalePending ?? prev.stalePending,
        workerErrorCount: msg.data.workerErrorCount ?? prev.workerErrorCount,
        pendingApprovals: msg.data.pendingApprovals ?? prev.pendingApprovals,
        warningAlerts: msg.data.warningAlerts ?? prev.warningAlerts,
      }));
    }
  });

  const { criticalAlerts, stalePending, workerErrorCount, pendingApprovals, warningAlerts } = data;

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
          {isCritical ? <AlertTriangle className="size-6" /> : <Clock className="size-6" />}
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
