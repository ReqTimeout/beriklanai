import {
  Send,
  PhoneCall,
  CheckCircle2,
  XCircle,
  Activity,
  AlertTriangle,
  Phone,
  PhoneOff,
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
import type { ChannelWhatsappSummaryResponse } from "@/lib/api/types";

export interface WhatsappShellProps {
  summary: ChannelWhatsappSummaryResponse | null;
}

export function WhatsappShell({ summary }: WhatsappShellProps) {
  const kpi = summary?.kpi ?? {};
  const clients = summary?.client_breakdown ?? [];
  const alerts = summary?.alerts ?? [];
  const note = summary?.note ?? "";

  const gatewayConnected = Boolean(kpi.gateway_connected);
  const totalClients = Number(kpi.total_clients ?? 0);
  const configuredClients = Number(kpi.configured_clients ?? 0);
  const notifSent = Number(kpi.notif_sent ?? 0);
  const notifPending = Number(kpi.notif_pending ?? 0);
  const notifFailed = Number(kpi.notif_failed ?? 0);
  const dispatcherEnabled = Boolean(kpi.dispatcher_cron_enabled);
  const transportMode = String(kpi.transport_mode ?? "telegram-fallback");

  const clientTableRows: React.ReactNode[][] = clients.map((c) => [
    <div key="n">
      <p className="font-medium">{c.client_name ?? c.client_id ?? "—"}</p>
      <p className="text-muted-foreground text-xs">{c.client_id ?? "—"}</p>
    </div>,
    <span key="p" className="font-mono text-xs">{c.phone ?? "—"}</span>,
    <AdminBadge
      key="s"
      tone={c.status === "configured" ? "emerald" : "amber"}
      label={c.status === "configured" ? "Configured" : "Unconfigured"}
    />,
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="WhatsApp"
        description="WA gateway status & notification transport (saat ini via Telegram fallback)."
        breadcrumbs={[
          { label: "Channels", href: "/admin/channels" },
          { label: "WhatsApp" },
        ]}
        lastUpdated={summary?.generated_at ?? null}
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara monitor WhatsApp channel"
        steps={[
          {
            emoji: "1",
            title: "Cek Gateway Status di KPI",
            description: "Connected = WA gateway aktif. Disconnected = perlu restart gateway atau cek WA-Gateway-Health cron.",
          },
          {
            emoji: "2",
            title: "Lihat message stats (sent/delivered/read)",
            description: "Read rate > 70% = bagus. Compare antar client untuk tau siapa yang paling aktif.",
          },
          {
            emoji: "3",
            title: "Untuk troubleshoot",
            description: "Gateway disconnected? Cek Worker page untuk wa-gateway-health. Atau restart manual via Schedules.",
          },
        ]}
        tips={[
          "WA Gateway pakai WACLI di belakang. Cek status di Schedules page > wa-gateway-health.",
          "Message rate limit: jangan blast semua client sekaligus. Gateway bisa throttle.",
          "Template message harus approved Meta. Cek WhatsApp Business Manager kalau ada error.",
        ]}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="Gateway Status"
          value={gatewayConnected ? "Connected" : "Disconnected"}
          icon={gatewayConnected ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />}
          sub={gatewayConnected ? "WA gateway aktif" : "Gateway offline"}
          hint={transportMode}
          tone={gatewayConnected ? "ok" : "warn"}
        />
        <HeroKpi
          label="Configured Clients"
          value={`${configuredClients} / ${totalClients}`}
          icon={<PhoneCall className="size-5" />}
          sub={totalClients > 0 ? `${Math.round((configuredClients / totalClients) * 100)}% registered` : "None yet"}
          hint="Dari total client aktif"
          tone={configuredClients === totalClients && totalClients > 0 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="Notif Sent"
          value={notifSent.toLocaleString("id-ID")}
          icon={<Send className="size-5" />}
          sub={`${notifPending} pending · ${notifFailed} failed`}
          hint="Akumulasi via WA channel"
          tone="neutral"
        />
        <HeroKpi
          label="Dispatcher Cron"
          value={dispatcherEnabled ? "Enabled" : "Disabled"}
          icon={<Activity className="size-5" />}
          sub={dispatcherEnabled ? "Running" : "Off"}
          hint="notification-dispatcher"
          tone={dispatcherEnabled ? "ok" : "warn"}
        />
      </div>

      {note && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Transport Note</CardTitle>
                <CardDescription className="mt-0.5">
                  Informasi mode transport saat ini
                </CardDescription>
              </div>
              <AlertTriangle className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-foreground/90 text-sm">{note}</p>
          </CardContent>
        </Card>
      )}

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
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Client WhatsApp Configuration</CardTitle>
              <CardDescription className="mt-0.5">
                {clients.length} client aktif · status nomor WhatsApp
              </CardDescription>
            </div>
            <Phone className="text-muted-foreground size-4" />
          </div>
        </CardHeader>
        <CardContent>
          {clients.length === 0 ? (
            <EmptyState
              icon={<PhoneOff className="size-10" />}
              title="No active clients yet"
              description="Activate at least one client at /admin/clients to start sending WhatsApp notifications."
            />
          ) : (
            <AdminTable
              headers={["Client", "Nomor WhatsApp", "Status"]}
              rows={clientTableRows}
              searchKeys={[0, 1]}
              pageSize={10}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}