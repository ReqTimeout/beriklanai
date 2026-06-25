"use client";

import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Activity, Inbox, Send, ShieldCheck, ShieldAlert, type LucideIcon } from "lucide-react";
import type { ControlPointItem } from "@/lib/api/types";

interface ControlPointsPanelProps {
  items: ControlPointItem[];
  overallStatus?: "green" | "yellow" | "red" | string;
  overallLabel?: string;
  generatedAt?: string;
  statusCounts?: { red?: number; yellow?: number; green?: number };
}

const ICON_MAP: Record<string, LucideIcon> = {
  workers: Activity,
  "strategy-queue": Inbox,
  "briefing-delivery": Send,
  "rollback-orchestrator": ShieldCheck,
  default: ShieldAlert,
};

function statusTone(s: string): "success" | "warning" | "destructive" | "secondary" {
  if (s === "green") return "success";
  if (s === "yellow") return "warning";
  if (s === "red") return "destructive";
  return "secondary";
}

function statusLabel(s: string): string {
  if (s === "green") return "HEALTHY";
  if (s === "yellow") return "WARNING";
  if (s === "red") return "CRITICAL";
  return "UNKNOWN";
}

export function ControlPointsPanel({
  items,
  overallStatus,
  overallLabel,
  generatedAt,
  statusCounts,
}: ControlPointsPanelProps) {
  const sorted = useMemo(
    () => [...items].sort((a, b) => {
      const order = { red: 0, yellow: 1, green: 2 } as Record<string, number>;
      return (order[a.status] ?? 3) - (order[b.status] ?? 3);
    }),
    [items],
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">Control Points</CardTitle>
            <CardDescription>
              {statusCounts
                ? `${statusCounts.red ?? 0} critical · ${statusCounts.yellow ?? 0} warning · ${statusCounts.green ?? 0} healthy`
                : `${items.length} subsystems`}
            </CardDescription>
          </div>
          {overallStatus && (
            <Badge variant={statusTone(overallStatus)} className="font-mono text-xs">
              {overallLabel ?? statusLabel(overallStatus)}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {sorted.length === 0 ? (
          <p className="text-muted-foreground text-sm">No control points reported.</p>
        ) : (
          <div className="space-y-2">
            {sorted.map((cp) => {
              const Icon = ICON_MAP[cp.key] ?? ICON_MAP.default;
              return (
                <div
                  key={cp.key}
                  className="flex items-start gap-3 rounded-md border border-border/40 p-2.5"
                >
                  <div
                    className={`mt-0.5 grid h-7 w-7 place-items-center rounded-md ${
                      cp.status === "green"
                        ? "bg-success/15 text-success"
                        : cp.status === "yellow"
                          ? "bg-warning/15 text-warning"
                          : "bg-destructive/15 text-destructive"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{cp.label}</span>
                      <Badge
                        variant={statusTone(cp.status)}
                        className="font-mono text-[9px] uppercase"
                      >
                        {statusLabel(cp.status)}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">
                      {cp.summary}
                    </p>
                    {cp.metrics && Object.keys(cp.metrics).length > 0 && (
                      <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs">
                        {Object.entries(cp.metrics)
                          .slice(0, 4)
                          .map(([k, v]) => (
                            <span key={k}>
                              <span className="opacity-60">{k}:</span> {String(v)}
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {generatedAt && (
              <p className="text-muted-foreground mt-2 text-right text-xs">
                Generated {new Date(generatedAt).toLocaleString("en-GB", { hour12: false })}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
