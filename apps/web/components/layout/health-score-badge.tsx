"use client";

import { useState, useEffect } from "react";
import { HeartPulse, Database, Clock, Activity, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { getHealthScoreClient } from "@/lib/api/admin";
import type { HealthScoreResponse } from "@/lib/api/types";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";

function scoreColor(score: number): string {
  if (score >= 80) return "text-success/80";
  if (score >= 60) return "text-warning/80";
  return "text-destructive/80";
}

function scoreBg(score: number): string {
  if (score >= 80) return "bg-success/50/20 border-success/30";
  if (score >= 60) return "bg-warning/50/20 border-warning/30";
  return "bg-destructive/50/20 border-destructive/30";
}

function dimIcon(key: string) {
  switch (key) {
    case "data_freshness": return <Database className="size-3" />;
    case "queue_sla": return <Clock className="size-3" />;
    case "worker_health": return <Activity className="size-3" />;
    case "credential_validity": return <ShieldCheck className="size-3" />;
    default: return null;
  }
}

export function HealthScoreBadge() {
  const [data, setData] = useState<HealthScoreResponse | null>(null);
  const [expanded, setExpanded] = useState(false);
  const { ok: wsOk } = useWSStatus();

  useEffect(() => {
    let mounted = true;
    getHealthScoreClient().then(res => {
      if (mounted && res) setData(res);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!wsOk) {
      const interval = setInterval(async () => {
        const res = await getHealthScoreClient();
        if (res) setData(res);
      }, 120_000);
      return () => clearInterval(interval);
    }
  }, [wsOk]);

  useWSChannel("dashboard", (raw: unknown) => {
    const d = raw as { action?: string; healthScore?: number };
    if (d.action === "metrics-sync" && typeof d.healthScore === "number" && data) {
      setData({ ...data, overall: d.healthScore });
    }
  });

  if (!data) return null;

  const overall = data.overall ?? 0;
  const dims = data.dimensions ?? {};

  return (
    <div className="border-t border-sidebar-border/50 px-3 py-2">
      <button
        onClick={() => setExpanded((p) => !p)}
        className="flex w-full items-center gap-2 text-xs"
      >
        <HeartPulse className={cn("size-3.5", scoreColor(overall))} />
        <span className="font-medium text-sidebar-foreground/80">Health</span>
        <span className={cn("ml-auto font-bold tabular-nums", scoreColor(overall))}>
          {overall}
        </span>
      </button>

      {expanded && (
        <div className="mt-2 space-y-1.5 pl-5">
          {Object.entries(dims).map(([key, dim]) => (
            <div key={key} className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">{dimIcon(key)}</span>
              <span className="flex-1 truncate text-sidebar-foreground/60">{dim.label}</span>
              <div className="flex items-center gap-1">
                <div className={cn(
                  "h-1.5 w-12 rounded-full overflow-hidden bg-sidebar-border/30",
                )}>
                  <div
                    className={cn("h-full rounded-full transition-all", scoreColor(dim.score).replace("text-", "bg-"))}
                    style={{ width: `${dim.score}%` }}
                  />
                </div>
                <span className={cn("tabular-nums font-medium w-6 text-right", scoreColor(dim.score))}>
                  {dim.score}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
