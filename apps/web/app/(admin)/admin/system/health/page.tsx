import { HeartPulse, Activity, Cpu, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { requireAdmin } from "@/lib/auth/guards";
import { getHealthSummary } from "@/lib/api/admin";
import { serverFetch } from "@/lib/api/client";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "System Health" };

export default async function SystemHealthPage() {
  await requireAdmin();
  const [healthRes, supervisionRes] = await Promise.all([
    getHealthSummary(),
    serverFetch<any>("/api/admin/supervision").catch(() => null),
  ]);

  const health = healthRes as any;
  const supervision = supervisionRes as any;

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Health"
        description="Runtime health — PM2, cron, worker status, system metrics."
        breadcrumbs={[{ label: "System", href: "/admin/system" }, { label: "Health" }]}
        actions={
          <>
            <Button size="sm" variant="outline" disabled>
              <RefreshCw className="size-3.5 mr-1" />
              Self-Heal
            </Button>
          </>
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara baca System Health"
        steps={[
          {
            emoji: "1",
            title: "Cek KPI di atas (Health Score/Clients/Alerts/Cron)",
            description: "Health Score < 80 = ada masalah sistemik. Open Alerts > 0 = perlu triage.",
          },
          {
            emoji: "2",
            title: "Lihat service-by-service status",
            description: "PM2, cron, worker, DB. Masing-masing punya health indicator (green/yellow/red).",
          },
          {
            emoji: "3",
            title: "Gunakan 'Self-Heal' kalau ada",
            description: "Tombol ini trigger system untuk restart service yang down. Log akan terlihat di Activity.",
          },
        ]}
        tips={[
          "System Health = low-level metrics. Untuk user-facing issue, ke Dashboard / Workers.",
          "Cron 'stale' = bisa karena Linux cron daemon down. Restart cron service: `service cron restart`.",
          "Untuk deep dive, SSH ke server dan run `pm2 ls` langsung.",
        ]}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4 text-center">
            <HeartPulse className="size-5 mx-auto mb-1 text-success" />
            <p className="text-2xl font-bold">{health?.agency_health_score ?? health?.overall_health ?? "—"}</p>
            <p className="text-xs text-muted-foreground">Health Score</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Activity className="size-5 mx-auto mb-1 text-blue-500" />
            <p className="text-2xl font-bold">{health?.active_clients ?? health?.total_clients ?? "—"}</p>
            <p className="text-xs text-muted-foreground">Active Clients</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Cpu className="size-5 mx-auto mb-1 text-warning" />
            <p className="text-2xl font-bold">{health?.open_alerts ?? health?.critical_alerts ?? 0}</p>
            <p className="text-xs text-muted-foreground">Open Alerts</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <RefreshCw className="size-5 mx-auto mb-1 text-violet-500" />
            <p className="text-2xl font-bold">{health?.worker_count ?? supervision?.workers?.length ?? "—"}</p>
            <p className="text-xs text-muted-foreground">Workers</p>
          </CardContent>
        </Card>
      </div>

      {supervision && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Supervision</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="pb-2 font-medium">Component</th>
                    <th className="pb-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: "PM2", status: supervision.pm2_online },
                    { label: "Cron", status: supervision.cron_ok },
                    { label: "DB", status: supervision.db_ok },
                  ].map((c) => (
                    <tr key={c.label} className="border-b last:border-0">
                      <td className="py-2">{c.label}</td>
                      <td className="py-2">
                        <AdminBadge
                          tone={c.status ? "emerald" : "red"}
                          label={c.status ? "OK" : "FAIL"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {!health && !supervision && (
        <Card>
          <CardContent className="p-6 text-center text-sm text-muted-foreground">
            System health data belum tersedia. Pastikan backend running.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
