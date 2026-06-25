"use client";

import { useCallback, useEffect, useState } from "react";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { Activity, CheckCircle2, XCircle, Zap, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ComponentErrorBoundary } from "@/components/admin";

interface ActivityEvent {
  id: string;
  type: "worker.success" | "queue.update" | "alert" | "notification";
  message: string;
  timestamp: number;
  icon: LucideIcon;
  color: string;
}

function buildEvent(data: unknown): ActivityEvent | null {
  const d = data as Record<string, unknown>;
  const action = String(d.action || d.event || "");
  const ts = Number(d.ts) || Date.now();

  if (action === "status-sync" && d.workers) {
    const workers = d.workers as Array<{ name: string; status: string }>;
    const failed = workers.filter((w) => w.status === "error");
    if (failed.length > 0) {
      return { id: `${ts}-wf`, type: "worker.success", message: `${failed[0].name} — error`, timestamp: ts, icon: XCircle, color: "text-destructive" };
    }
    return null;
  }

  if (action === "queue-processor-run") {
    return { id: `${ts}-qr`, type: "queue.update", message: `Queue processor: ${d.count ?? 0} items processed`, timestamp: ts, icon: Zap, color: "text-info" };
  }

  if (action === "queue-change" || (d.action && String(d.action).includes("approved"))) {
    return { id: `${ts}-qc`, type: "queue.update", message: `Queue ${d.action ?? "updated"} — item #${d.id ?? "?"}`, timestamp: ts, icon: Zap, color: "text-info" };
  }

  if (action === "alert-resolved") {
    return { id: `${ts}-ar`, type: "alert", message: `Alert #${d.id} resolved`, timestamp: ts, icon: CheckCircle2, color: "text-success" };
  }

  if (action === "new-notifications") {
    return { id: `${ts}-nn`, type: "notification", message: `${d.pendingCount ?? 0} pending notifications`, timestamp: ts, icon: Clock, color: "text-warning" };
  }

  if (action === "metrics-sync") {
    return null; // silently update dashboard, don't show in activity feed
  }

  return null;
}

const SEED: ActivityEvent[] = [
  { id: "s1", type: "worker.success", message: "queue-processor: 5 items dispatched", timestamp: Date.now() - 30_000, icon: CheckCircle2, color: "text-success" },
  { id: "s2", type: "queue.update", message: "Queue processor run — 12 items processed", timestamp: Date.now() - 120_000, icon: Zap, color: "text-info" },
  { id: "s3", type: "alert", message: "system health check — all clear", timestamp: Date.now() - 300_000, icon: Activity, color: "text-muted-foreground" },
];

export function LiveActivity() {
  const [events, setEvents] = useState<ActivityEvent[]>(SEED);
  const { label, color, ok } = useWSStatus();

  return (
    <ComponentErrorBoundary componentName="LiveActivity" compact>
      <LiveActivityInner />
    </ComponentErrorBoundary>
  );
}

function LiveActivityInner() {
  const wsStatus = useWSStatus();
  const [events, setEvents] = useState<ActivityEvent[]>(SEED);

  const ok = wsStatus.ok;
  const label = wsStatus.label;

  const onQueues = useCallback((data: unknown) => {
    const evt = buildEvent(data);
    if (!evt) return;
    setEvents((prev) => [evt, ...prev].slice(0, 50));
  }, []);

  const onDashboard = useCallback((data: unknown) => {
    const evt = buildEvent(data);
    if (!evt) return;
    setEvents((prev) => [evt, ...prev].slice(0, 50));
  }, []);

  const onNotifications = useCallback((data: unknown) => {
    const evt = buildEvent(data);
    if (!evt) return;
    setEvents((prev) => [evt, ...prev].slice(0, 50));
  }, []);

  useWSChannel("queues", onQueues);
  useWSChannel("dashboard", onDashboard);
  useWSChannel("notifications", onNotifications);

  return (
    <div className="space-y-1.5">
      <div className={cn("flex items-center gap-1.5 rounded border border-dashed px-2 py-1 text-xs", ok ? "text-success border-success/30 bg-success/5" : "text-muted-foreground")}>
        <span className={cn("inline-block size-1.5 rounded-full", ok ? "bg-green-500 animate-pulse" : "bg-destructive/50")} />
        <span>{label}</span>
      </div>
      {events.slice(0, 5).map((e) => (
        <div key={e.id} className="flex items-start gap-2 rounded-md border bg-card/50 px-2 py-1.5">
          <e.icon className={cn("mt-0.5 size-3 shrink-0", e.color)} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs">{e.message}</p>
            <p className="text-[9px] text-muted-foreground">
              {new Date(e.timestamp).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
            </p>
          </div>
        </div>
      ))}
      {events.length === 0 && (
        <p className="py-2 text-center text-xs text-muted-foreground">No activity yet</p>
      )}
    </div>
  );
}
