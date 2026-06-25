"use client";

import { useCallback, useState, useEffect } from "react";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { Zap, Loader2, CheckCircle2, AlertCircle, Wifi, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { AdminBadge } from "@/components/admin/admin-badge";
import { clientFetch } from "@/lib/api/client";

interface LearningEvent {
  id: number;
  clientId: string;
  status: string;
  createdAt: string;
}

const STATUS_ICON: Record<string, typeof CheckCircle2> = {
  pending: Loader2,
  running: Loader2,
  success: CheckCircle2,
  error: AlertCircle,
};

const STATUS_COLOR: Record<string, string> = {
  pending: "text-warning",
  running: "text-info",
  success: "text-success",
  error: "text-destructive",
};

export function BrainLiveLearning() {
  const [events, setEvents] = useState<LearningEvent[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const { ok: wsOk } = useWSStatus();

  // Polling fallback when WS is dead
  useEffect(() => {
    if (wsOk) {
      setInitialLoading(false);
      return;
    }
    let mounted = true;
    const poll = async () => {
      try {
        const res = await clientFetch<{ jobs?: LearningEvent[] }>("/api/admin/brain/status");
        if (mounted && res?.jobs) {
          setEvents(res.jobs.slice(0, 10));
        }
      } catch {
        // silent
      } finally {
        if (mounted) setInitialLoading(false);
      }
    };
    poll();
    const interval = setInterval(poll, 30_000);
    return () => { mounted = false; clearInterval(interval); };
  }, [wsOk]);

  const onLearning = useCallback((data: unknown) => {
    const d = data as { action?: string; jobs?: LearningEvent[] };
    if (d.action === "learning-update" && d.jobs) {
      setEvents((prev) => {
        const merged = [...d.jobs!, ...prev];
        const seen = new Set<number>();
        return merged.filter((e) => {
          if (seen.has(e.id)) return false;
          seen.add(e.id);
          return true;
        }).slice(0, 20);
      });
    }
    if (d.action === "learning-triggered") {
      const job = data as { client_id?: string; ts?: number };
      setEvents((prev) => [{
        id: Date.now(),
        clientId: job.client_id ?? "?",
        status: "pending",
        createdAt: new Date().toISOString(),
      }, ...prev].slice(0, 20));
    }
  }, []);

  useWSChannel("learning", onLearning);

  if (initialLoading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        Loading learning events…
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {wsOk ? (
          <Wifi className="size-3 text-success" />
        ) : (
          <WifiOff className="size-3 text-warning" />
        )}
        <span className="text-xs text-muted-foreground">
          {wsOk ? "WebSocket terhubung" : "Fallback polling 30s"}
        </span>
      </div>
      {events.length === 0 ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Waiting for learning events…</span>
        </div>
      ) : (
        <div className="space-y-1.5">
          {events.slice(0, 5).map((e) => {
            const Icon = STATUS_ICON[e.status] || Zap;
            return (
              <div key={e.id} className="flex items-center gap-2 rounded-md border bg-card/50 px-2 py-1.5 text-xs">
                <Icon className={cn("size-3 shrink-0", STATUS_COLOR[e.status] || "text-muted-foreground", e.status === "pending" && "animate-pulse")} />
                <span className="font-medium">{e.clientId}</span>
                <AdminBadge tone={e.status === "success" ? "emerald" : e.status === "error" ? "red" : "amber"} label={e.status} />
                <span className="text-muted-foreground ml-auto">
                  {new Date(e.createdAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
