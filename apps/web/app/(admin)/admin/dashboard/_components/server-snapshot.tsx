import {
  Plug,
  KeyRound,
  GitCompareArrows,
  Activity,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { HealthScore } from "@/components/layout/health-score";
import type {
  ConnectivityInfo,
  ApiHealthInfo,
  ReconciliationHealth,
  BriefingChannel,
  WorkerStatus,
} from "@/lib/api/types";
import {
  summarizeConnectivity,
  summarizeApiHealth,
  summarizeReconciliation,
  summarizeBriefings,
  relativeTime,
} from "@/lib/api/admin";

interface ServerSnapshotProps {
  connectivity?: ConnectivityInfo;
  apiHealth?: ApiHealthInfo;
  reconciliation?: ReconciliationHealth;
  briefing?: BriefingChannel[];
  workers?: WorkerStatus[];
}

export function ServerSnapshot({
  connectivity,
  apiHealth,
  reconciliation,
  briefing,
  workers,
}: ServerSnapshotProps) {
  const conn = summarizeConnectivity(connectivity);
  const creds = summarizeApiHealth(apiHealth);
  const recon = summarizeReconciliation(reconciliation);
  const brief = summarizeBriefings(briefing);

  const healthyWorkers = (workers || []).filter(
    (w) => (w.status || "").toLowerCase() === "success",
  ).length;
  const totalWorkers = (workers || []).length;
  const workersPercent =
    totalWorkers > 0 ? Math.round((healthyWorkers / totalWorkers) * 100) : 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold">Runtime Snapshot</CardTitle>
          <Badge variant="muted" className="font-mono text-xs">
            agency-os · port 3000
          </Badge>
        </div>
        <CardDescription>
          Live data from /api/admin/dashboard
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Metric
            icon={Plug}
            label="Connectivity"
            value={
              conn.total > 0 ? `${conn.success}/${conn.total}` : "—"
            }
            sub={
              conn.total > 0
                ? `${conn.percent}% ok${conn.failed > 0 ? ` · ${conn.failed} down` : ""}`
                : "sheets · wa · sync"
            }
            score={conn.percent}
          />
          <Metric
            icon={KeyRound}
            label="API Credentials"
            value={creds.total > 0 ? `${creds.valid}/${creds.total}` : "—"}
            sub={
              creds.total > 0
                ? creds.errors[0]
                  ? `${creds.percent}% · ${creds.errors[0].slice(0, 28)}`
                  : `${creds.percent}% valid`
                : "google-ads · meta · ga4"
            }
            score={creds.percent}
          />
          <Metric
            icon={GitCompareArrows}
            label={`Recon ${recon.service}`}
            value={
              recon.checked > 0 ? `${recon.healthy}/${recon.checked}` : "—"
            }
            sub={
              recon.lastRunAt
                ? `mismatches ${recon.mismatches} · ${relativeTime(recon.lastRunAt)}`
                : "reconciliation status"
            }
            score={recon.percent}
          />
          <Metric
            icon={Activity}
            label="Workers"
            value={
              totalWorkers > 0 ? `${healthyWorkers}/${totalWorkers}` : "—"
            }
            sub={
              brief.sent + brief.failed > 0
                ? `brief: ${brief.sent} sent · ${brief.failed} failed`
                : `${workersPercent}% healthy`
            }
            score={workersPercent}
          />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 border-t pt-3 text-xs md:grid-cols-4">
          <Endpoint
            method="GET"
            path="/api/admin/dashboard"
            status={creds.total > 0 ? "200" : "—"}
          />
          <Endpoint
            method="GET"
            path="/api/admin/auth/status"
            status="200"
          />
          <Endpoint
            method="GET"
            path="/api/admin/workers/status"
            status={totalWorkers > 0 ? "200" : "—"}
          />
          <Endpoint
            method="GET"
            path="/api/admin/cron/status"
            status="200"
          />
        </div>
      </CardContent>
    </Card>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  sub,
  score,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub: string;
  score: number | null;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="text-xs uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
      </div>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      <p className="truncate text-xs text-muted-foreground" title={sub}>
        {sub}
      </p>
      <HealthScore score={score ?? 0} hideWhenUnknown={score == null} />
    </div>
  );
}

function Endpoint({
  method,
  path,
  status,
}: {
  method: string;
  path: string;
  status: string;
}) {
  const isOk = status === "200";
  return (
    <div className="flex items-center justify-between rounded border bg-card/50 px-2 py-1 font-mono text-xs">
      <span className="flex items-center gap-1.5 truncate">
        <Badge
          variant="muted"
          className="px-1 py-0 text-[9px] uppercase tracking-wider"
        >
          {method}
        </Badge>
        <span className="truncate text-foreground/80">{path}</span>
      </span>
      <span
        className={`tabular-nums ${isOk ? "text-success" : "text-muted-foreground"}`}
      >
        {status}
      </span>
    </div>
  );
}
