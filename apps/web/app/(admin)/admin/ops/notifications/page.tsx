import { BellDot, BarChart3, Skull } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AdminBadge } from "@/components/admin/admin-badge";
import { requireAdmin } from "@/lib/auth/guards";
import { getAlertCountByLevel, getAlertTypes, getNotificationStats, getNotificationBySource } from "@/lib/api/admin";
import { serverFetch } from "@/lib/api/client";
import { NotificationsToolbar } from "./_components/notifications-toolbar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  await requireAdmin();
  const [countRes, typesRes, alertsRes, notifStatsRes, notifSourceRes] = await Promise.all([
    getAlertCountByLevel(),
    getAlertTypes(),
    serverFetch<any>("/api/admin/alerts"),
    getNotificationStats(),
    getNotificationBySource(),
  ]);

  const counts = Array.isArray((countRes as any)?.summary) ? (countRes as any).summary : [];
  const types = Array.isArray((typesRes as any)?.types) ? (typesRes as any).types : Array.isArray(typesRes) ? typesRes : [];
  const alerts = Array.isArray((alertsRes as any)?.alerts) ? (alertsRes as any).alerts : [];
  const notifStats = Array.isArray((notifStatsRes as any)?.stats) ? (notifStatsRes as any).stats : [];
  const bySource = Array.isArray((notifSourceRes as any)?.bySource) ? (notifSourceRes as any).bySource : [];
  const deadLetter = notifStats.find((s: any) => s.status === "dead_letter");
  const failedCount = notifStats.find((s: any) => s.status === "failed");

  const notifStatus = (deadLetter?.count ?? 0) > 0
    ? `🔴 ${deadLetter.count} dead letter · perlu requeue`
    : (failedCount?.count ?? 0) > 0
      ? `🟡 ${failedCount.count} notification gagal`
      : `🟢 Semua notification running · ${alerts.length} alerts tracked`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <BellDot className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Notifications</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Notifications
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{notifStatus}</p>
        </div>
        <Badge variant="outline">{alerts.length} alerts</Badge>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara monitor notification stats"
        steps={[
          {
            emoji: "1",
            title: "Cek counts by level (critical/warning/info)",
            description: "KPI di atas nunjukin distribusi alert by level. Critical tinggi = ada sistemik issue.",
          },
          {
            emoji: "2",
            title: "Lihat dead letter & failed delivery",
            description: "Card merah = ada notifikasi yang gagal kirim atau masuk dead letter. Investigasi.",
          },
          {
            emoji: "3",
            title: "Cross-check dengan Settings",
            description: "Cek Settings page untuk lihat notification preferences. Mungkin ada yang disabled.",
          },
        ]}
        tips={[
          "Notification rate = (sent / cron_runs) * 100. Biasanya > 95% kalau backend sehat.",
          "Gagal kirim biasanya = network issue atau token expired. Cek Credentials page.",
          "Untuk individual alert detail, ke Alerts page (lebih lengkap).",
        ]}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {counts.map((c: any) => (
          <Card key={c.level ?? "unknown"}>
            <CardContent className="p-4 text-center">
              <p className="text-2xl font-bold">{String(c.count ?? 0)}</p>
              <p className="text-xs text-muted-foreground capitalize">{c.level}</p>
            </CardContent>
          </Card>
        ))}
        {counts.length === 0 && (
          <Card className="md:col-span-4">
            <CardContent className="p-4 text-center text-sm text-muted-foreground">
              No notification data yet
            </CardContent>
          </Card>
        )}
      </div>

      {(deadLetter || failedCount) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Skull className="size-4" />
              Dead Letter Queue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {notifStats.map((s: any) => (
                <div key={s.status} className="text-center p-3 border rounded-md">
                  <p className="text-2xl font-bold">{String(s.count ?? 0)}</p>
                  <p className="text-xs text-muted-foreground capitalize">{s.status.replace("_", " ")}</p>
                </div>
              ))}
            </div>
            {bySource.length > 0 && (
              <div className="mt-3 border-t pt-3">
                <p className="text-xs text-muted-foreground mb-2">By source</p>
                <div className="space-y-1 text-xs">
                  {bySource.slice(0, 8).map((s: any, i: number) => (
                    <div key={i} className="flex items-center justify-between">
                      <span>{s.client_name ?? "system"}</span>
                      <div className="flex gap-2">
                        <AdminBadge tone={s.status === "dead_letter" ? "red" : s.status === "failed" ? "amber" : "slate"} label={s.status} />
                        <Badge variant="secondary">{s.count}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {types.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <BarChart3 className="size-4" />
              Alert Types
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {types.map((t: any, i: number) => (
                <div key={i} className="flex items-center justify-between border rounded-md p-2 text-xs">
                  <span className="truncate">{t.event_type ?? t.type ?? t.alertType ?? "—"}</span>
                  <Badge variant="secondary" className="ml-1 shrink-0">{t.count ?? 0}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <NotificationsToolbar alerts={alerts} />
    </div>
  );
}
