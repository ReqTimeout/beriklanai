import {
  Mail,
  Send,
  Eye,
  MousePointerClick,
  Reply,
  AlertTriangle,
  MailOpen,
} from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import { AdminTable } from "@/components/admin/admin-table";
import { EmptyState } from "@/components/admin/empty-state";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RelativeTime } from "@/components/admin/relative-time";
import type { ChannelEmailSummaryResponse } from "@/lib/api/types";

export interface EmailShellProps {
  summary: ChannelEmailSummaryResponse | null;
}

export function EmailShell({ summary }: EmailShellProps) {
  const kpi = summary?.kpi ?? {};
  const topRows = summary?.top_rows ?? [];
  const alerts = summary?.alerts ?? [];

  const sent30d = Number(kpi.sent_30d ?? 0);
  const opened30d = Number(kpi.opened_30d ?? 0);
  const clicked30d = Number(kpi.clicked_30d ?? 0);
  const replied30d = Number(kpi.replied_30d ?? 0);
  const bounced30d = Number(kpi.bounced_30d ?? 0);
  const openRate = Number(kpi.open_rate_pct ?? 0);
  const clickRate = Number(kpi.click_rate_pct ?? 0);
  const replyRate = Number(kpi.reply_rate_pct ?? 0);
  const bounceRate = Number(kpi.bounce_rate_pct ?? 0);
  const volumeTrend = Number(kpi.volume_trend_pct ?? 0);
  const templatesTotal = Number(kpi.templates_total ?? 0);
  const templatesActive = Number(kpi.templates_active ?? 0);
  const pendingActions = Number(kpi.pending_actions ?? 0);

  const recentRows: React.ReactNode[][] = topRows.map((r) => [
    <div key="s" className="max-w-md">
      <p className="truncate font-medium">{r.subject ?? "—"}</p>
      <p className="text-muted-foreground text-xs">{r.client_name ?? r.client_id ?? "—"}</p>
    </div>,
    <RelativeTime key="t" iso={r.sent_at ?? null} />,
    <AdminBadge
      key="o"
      tone={r.opened ? "emerald" : "slate"}
      label={r.opened ? "Opened" : "Unopened"}
    />,
    <AdminBadge
      key="c"
      tone={r.clicked ? "emerald" : "slate"}
      label={r.clicked ? "Clicked" : "—"}
    />,
    <AdminBadge
      key="r"
      tone={r.replied ? "emerald" : "slate"}
      label={r.replied ? "Replied" : "—"}
    />,
    <AdminBadge
      key="b"
      tone={r.bounced ? "rose" : "slate"}
      label={r.bounced ? "Bounced" : "OK"}
    />,
  ]);

  const hasData = sent30d > 0 || topRows.length > 0 || templatesTotal > 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Email"
        description="Outbound email performance lintas client · 30 hari terakhir."
        breadcrumbs={[
          { label: "Channels", href: "/admin/channels" },
          { label: "Email" },
        ]}
        lastUpdated={summary?.generated_at ?? null}
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara monitor email channel"
        steps={[
          {
            emoji: "1",
            title: "Cek KPI: sent/delivered/opened/clicked",
            description: "Open rate > 20% = bagus. Click rate > 3% = sangat bagus. Below = perlu subject/CTA optimization.",
          },
          {
            emoji: "2",
            title: "Lihat per-client breakdown",
            description: "Klik client untuk lihat email history, open rate trend, dan link yang paling banyak di-click.",
          },
          {
            emoji: "3",
            title: "Investigate low open rate",
            description: "Bounce tinggi = email list kotor. Spam folder = subject line issue. Engagement rendah = content tidak relevan.",
          },
        ]}
        tips={[
          "Email channel biasanya auto-run via cron. Untuk setup manual, gunakan Outbound page.",
          "Subject line pendek + emoji = lebih tinggi open rate. Test A/B untuk optimize.",
          "Hindari spam trigger: terlalu banyak link, kata-kata 'GRATIS!', atau ALL CAPS subject.",
        ]}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="Sent (30d)"
          value={sent30d.toLocaleString("id-ID")}
          icon={<Send className="size-5" />}
          sub={volumeTrend === 0 ? "Baseline" : `${volumeTrend > 0 ? "+" : ""}${volumeTrend}% vs prev 30d`}
          hint={`${templatesActive}/${templatesTotal} templates active`}
          tone={sent30d > 0 ? "neutral" : "warn"}
        />
        <HeroKpi
          label="Open Rate"
          value={`${openRate}%`}
          icon={<Eye className="size-5" />}
          sub={`${opened30d} dibuka`}
          hint="Industry avg 20-25%"
          tone={openRate >= 25 ? "ok" : openRate >= 10 ? "neutral" : sent30d > 0 ? "warn" : "neutral"}
        />
        <HeroKpi
          label="Reply Rate"
          value={`${replyRate}%`}
          icon={<Reply className="size-5" />}
          sub={`${replied30d} reply`}
          hint={`${clicked30d} clicks (${clickRate}%)`}
          tone={replyRate > 0 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="Bounce Rate"
          value={`${bounceRate}%`}
          icon={<AlertTriangle className="size-5" />}
          sub={`${bounced30d} bounced`}
          hint={bounceRate > 5 ? "Tinggi — cek email list" : "Wajar"}
          tone={bounceRate > 5 ? "bad" : "neutral"}
        />
      </div>

      {alerts.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Alerts</CardTitle>
                <CardDescription className="mt-0.5">
                  {alerts.length} sinyal butuh perhatian
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1.5 text-sm">
              {alerts.map((a, i) => (
                <li key={i} className="text-foreground/90 flex items-start gap-2">
                  <span className="text-warning mt-0.5">•</span>
                  <span>{a}</span>
                </li>
              ))}
            </ul>
            {pendingActions > 0 && (
              <p className="text-muted-foreground mt-3 text-xs">
                {pendingActions} strategy action email menunggu approval di /admin/queues.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Recent Emails</CardTitle>
              <CardDescription className="mt-0.5">
                {topRows.length} email terakhir lintas client
              </CardDescription>
            </div>
            <MailOpen className="text-muted-foreground size-4" />
          </div>
        </CardHeader>
        <CardContent>
          {topRows.length === 0 ? (
            <EmptyState
              icon={<Mail className="size-10" />}
              title="No emails sent yet"
              description="Outbound email pipeline belum menghasilkan kiriman. Trigger dari /admin/outbound atau tunggu cron."
            />
          ) : (
            <AdminTable
              headers={["Subject", "Sent", "Open", "Click", "Reply", "Bounce"]}
              rows={recentRows}
              searchKeys={[0]}
              pageSize={10}
            />
          )}
        </CardContent>
      </Card>

      {!hasData && (
        <AdminBadge tone="amber" label="No data" />
      )}
    </div>
  );
}