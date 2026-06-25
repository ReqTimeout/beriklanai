"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Play,
  Pause,
  CheckCircle2,
  MailOpen,
  Reply,
  Send,
  Users,
  FileText,
  Ban,
  Server,
  Flame,
  ThermometerSun,
  Snowflake,
  TrendingUp,
  Sparkles,
  RefreshCw,
  ArrowRight,
  ChevronRight,
  ExternalLink,
  Eye,
} from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import { EmptyState } from "@/components/admin/empty-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AdminTable } from "@/components/admin/admin-table";
import { formatIDR } from "@/lib/utils";
import type {
  OutboundDashboardResponse,
  OutboundCampaign,
  OutboundProspect,
  OutboundEmail,
  OutboundTemplate,
  OutboundDncEntry,
  OutboundSmtpProfile,
} from "@/lib/api/types";

export interface OutboundShellProps {
  dashboard: OutboundDashboardResponse | null;
  campaigns: OutboundCampaign[];
  prospects: OutboundProspect[];
  emails: OutboundEmail[];
  templates: OutboundTemplate[];
  smtpProfiles: OutboundSmtpProfile[];
  dncItems: OutboundDncEntry[];
}

type Tab = "overview" | "performance" | "campaigns" | "prospects" | "emails" | "templates" | "smtp" | "dnc";

const TABS: { id: Tab; label: string; icon?: React.ReactNode }[] = [
  { id: "overview", label: "Overview" },
  { id: "performance", label: "Performance" },
  { id: "campaigns", label: "Campaigns" },
  { id: "prospects", label: "Prospects" },
  { id: "emails", label: "Emails" },
  { id: "templates", label: "Templates" },
  { id: "smtp", label: "SMTP" },
  { id: "dnc", label: "DNC" },
];

function CampaignStatusBadge({ status, approvalStatus }: { status?: string; approvalStatus?: string }) {
  const s = (status || "").toLowerCase();
  const ap = (approvalStatus || "").toLowerCase();
  if (s === "active" && ap !== "pending") {
    return <AdminBadge tone="emerald" label="🟢 Active" className="text-xs" />;
  }
  if (s === "paused") {
    return <AdminBadge tone="amber" label="⏸️ Paused" className="text-xs" />;
  }
  if (ap === "pending") {
    return <AdminBadge tone="amber" label="🟡 Approval Pending" className="text-xs" />;
  }
  if (s === "completed") {
    return <AdminBadge tone="emerald" label="✅ Completed" className="text-xs" />;
  }
  if (s === "draft") {
    return <AdminBadge tone="blue" label="📝 Draft" className="text-xs" />;
  }
  return <AdminBadge tone="slate" label={status || "—"} className="text-xs" />;
}

function ProspectScoreBadge({ row }: { row: OutboundProspect }) {
  const h = Number(row.score_hot ?? 0);
  const w = Number(row.score_warm ?? 0);
  const c = Number(row.score_cold ?? 0);
  const max = Math.max(h, w, c);
  if (max === 0) return <AdminBadge tone="slate" label="—" />;
  const tone = max === h ? "red" : max === w ? "amber" : "blue";
  const label = max === h ? `🔥 Hot ${max}` : max === w ? `🌡️ Warm ${max}` : `❄️ Cold ${max}`;
  return <AdminBadge tone={tone} label={label} className="text-xs" />;
}

function FunnelStep({
  label,
  value,
  total,
  tone,
  icon,
}: {
  label: string;
  value: number;
  total: number;
  tone: string;
  icon: React.ReactNode;
}) {
  const pct = total > 0 ? ((value / total) * 100).toFixed(1) : "0";
  return (
    <div className="flex items-center gap-3">
      <div className={`size-10 rounded-lg flex items-center justify-center shrink-0 bg-${tone}-100 dark:bg-${tone}-900/30`}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-sm font-semibold font-mono">{value.toLocaleString("id-ID")}</div>
        <div className="text-xs text-muted-foreground">{pct}% dari stage sebelumnya</div>
      </div>
    </div>
  );
}

export function OutboundShell({
  dashboard,
  campaigns,
  prospects,
  emails,
  templates,
  smtpProfiles,
  dncItems,
}: OutboundShellProps) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [isPending, startTransition] = useTransition();

  const dashProspects = dashboard?.totalProspects ?? prospects.length;
  const hot = dashboard?.hot ?? (prospects ?? []).filter((p) => (p.score_hot ?? 0) > 0).length;
  const warm = dashboard?.warm ?? (prospects ?? []).filter((p) => (p.score_warm ?? 0) > 0).length;
  const cold = dashboard?.cold ?? (prospects ?? []).filter((p) => (p.score_cold ?? 0) > 0).length;
  const emailsSent = dashboard?.emailsSent7d ?? emails.length;
  const opened = dashboard?.openRate ? Math.round(dashboard.openRate * emailsSent) : 0;
  const replied = dashboard?.replyRate ? Math.round(dashboard.replyRate * emailsSent) : 0;
  const openRate = dashboard?.openRate ?? (emailsSent > 0 ? emails.filter((e) => e.opened).length / emailsSent : 0);
  const replyRate =
    dashboard?.replyRate ?? (emailsSent > 0 ? emails.filter((e) => e.replied).length / emailsSent : 0);
  const bounceRate =
    dashboard?.bounceRate ?? (emailsSent > 0 ? emails.filter((e) => e.bounced).length / emailsSent : 0);

  const activeCampaigns = campaigns.filter((c) => (c.status || "").toLowerCase() === "active").length;
  const pausedCampaigns = campaigns.filter((c) => (c.status || "").toLowerCase() === "paused").length;
  const pendingCampaigns = campaigns.filter((c) => (c.approval_status || "").toLowerCase() === "pending").length;

  function handlePipelineRun(step?: string) {
    startTransition(async () => {
      try {
        const resp = await fetch("/api/admin/outbound/pipeline/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: step || "orchestrator", dryRun: false }),
        });
        if (!resp.ok) throw new Error("Failed");
        const data = await resp.json();
        alert(data.message || "Pipeline triggered.");
      } catch (e) {
        alert("Failed to trigger pipeline: " + (e as Error).message);
      }
    });
  }

  const prospectRows = prospects.map((r, i) => [
    <div key="n">
      <p className="font-medium">{r.contact_name ?? r.business_name ?? "—"}</p>
      <p className="text-muted-foreground text-xs">{r.business_name ?? ""}</p>
    </div>,
    <span key="e" className="text-muted-foreground font-mono text-xs truncate max-w-[200px]">
      {r.email ?? "—"}
    </span>,
    <ProspectScoreBadge key="s" row={r} />,
    <AdminBadge key="src" tone="slate" label={r.source ?? "—"} className="text-xs" />,
    <span key="d" className="text-muted-foreground text-xs">
      {r.created_at?.slice(0, 10) ?? "—"}
    </span>,
    r.email ? (
      <a key="act" href={`mailto:${r.email}`} className="text-primary hover:underline text-xs font-medium whitespace-nowrap">
        Contact
      </a>
    ) : (
      <span key="act" className="text-muted-foreground text-xs">—</span>
    ),
  ]);

  const campaignRows = campaigns.map((r, i) => [
    <div key="n">
      <p className="font-medium truncate max-w-[300px]">{r.campaign_name ?? "—"}</p>
      <p className="text-muted-foreground text-xs">{r.target_count ? `${r.sent_count ?? 0}/${r.target_count} sent` : ""}</p>
    </div>,
    <CampaignStatusBadge key="st" status={r.status} approvalStatus={r.approval_status} />,
    <span key="sr" className="text-xs text-muted-foreground font-mono">
      {r.open_rate != null ? `${(r.open_rate * 100).toFixed(0)}%` : "—"} open
    </span>,
    <span key="rr" className="text-xs text-muted-foreground font-mono">
      {r.reply_rate != null ? `${(r.reply_rate * 100).toFixed(0)}%` : "—"} reply
    </span>,
  ]);

  const emailRows = emails.map((r, i) => [
    <span key="t" className="font-mono text-xs truncate max-w-[180px]">
      {r.to_email ?? r.business_name ?? "—"}
    </span>,
    <p key="s" className="max-w-[280px] truncate text-xs">
      {r.subject ?? "—"}
    </p>,
    <div key="eng" className="flex gap-1">
      {r.bounced ? <AdminBadge tone="red" label="bounced" className="text-xs" /> : r.replied ? <AdminBadge tone="emerald" label="replied" className="text-xs" /> : r.opened ? <AdminBadge tone="blue" label="opened" className="text-xs" /> : <AdminBadge tone="slate" label="sent" className="text-xs" />}
    </div>,
    <span key="d" className="text-muted-foreground text-xs">
      {(r.sent_at ?? "").slice(0, 10) ?? "—"}
    </span>,
  ]);

  const outboundStatus = dashProspects > 0
    ? `🟢 ${dashProspects} prospects · pipeline running`
    : `Belum ada prospects. Trigger pipeline yuk!`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Send className="size-3.5" />
            <span>Divisions</span>
            <span className="text-border">/</span>
            <span>Outbound</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Outbound Pipeline
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{outboundStatus}</p>
        </div>
        <div className="flex items-center gap-2">
          <AdminBadge tone="amber" label="Hot lead funnel" icon={<Flame className="size-3" />} />
          <Button size="sm" variant="outline" onClick={() => router.refresh()}>
            <RefreshCw className={`mr-1.5 size-3.5`} />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="default"
            onClick={() => handlePipelineRun("orchestrator")}
            disabled={isPending}
          >
            <Play className={`mr-1.5 size-3.5 ${isPending ? "animate-spin" : ""}`} />
            {isPending ? "Running..." : "Trigger Pipeline"}
          </Button>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
              tab === t.id
                ? "border-b-2 border-primary text-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {tab === "overview" && (
        <div className="space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <HeroKpi
              label="Total Prospects"
              value={dashProspects.toLocaleString("id-ID")}
              icon={<Users className="size-5" />}
              sub={
                <>
                  <span className="inline-flex items-center gap-1">
                    <Flame className="text-destructive size-3" />
                    <span className="text-destructive font-semibold">{hot} hot</span>
                  </span>
                  <span className="text-muted-foreground"> · </span>
                  <span className="text-warning font-semibold">{warm} warm</span>
                  <span className="text-muted-foreground"> · </span>
                  <span className="text-info font-semibold">{cold} cold</span>
                </>
              }
              hint="Hasil scraping Maps"
              tone="neutral"
            />
            <HeroKpi
              label="Emails Sent (7d)"
              value={emailsSent.toLocaleString("id-ID")}
              icon={<MailOpen className="size-5" />}
              sub={emailsSent > 0 ? "Active sending" : "None yet"}
              hint="Outreach volume"
              tone="neutral"
            />
            <HeroKpi
              label="Open Rate"
              value={`${(openRate * 100).toFixed(1)}%`}
              icon={<TrendingUp className="size-5" />}
              sub={openRate > 0.2 ? "Bagus" : "Perlu optimasi subject"}
              hint="Dibuka / dikirim"
              tone={openRate > 0.2 ? "ok" : "warn"}
            />
            <HeroKpi
              label="Reply Rate"
              value={`${(replyRate * 100).toFixed(1)}%`}
              icon={<Reply className="size-5" />}
              sub={`Bounce: ${(bounceRate * 100).toFixed(1)}%`}
              hint="Reply / delivered"
              tone={replyRate > 0.05 ? "ok" : "warn"}
            />
          </div>

          {/* Lead Scoring Pipeline */}
          <Card>
            <CardHeader>
              <CardTitle>🎯 Lead Scoring Pipeline</CardTitle>
              <CardDescription>Track prospects through qualification stages</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {[
                  { stage: "Cold Leads", value: cold, color: "bg-blue-500", icon: "❄️", description: "Initial contact stage" },
                  { stage: "Warm Leads", value: warm, color: "bg-warning/50", icon: "🔥", description: "Showing interest" },
                  { stage: "Hot Leads", value: hot, color: "bg-destructive/50", icon: "🌟", description: "Ready to convert" },
                  { stage: "Converted", value: campaigns.reduce((sum, c) => sum + (c.converted_count ?? 0), 0), color: "bg-success/50", icon: "✅", description: "Successfully closed" },
                ].map((stage, idx, arr) => {
                  const maxValue = arr[0].value || 1;
                  const widthPercent = Math.max((stage.value / maxValue) * 100, 10);
                  const conversionRate = idx > 0 && arr[idx - 1].value > 0 ? ((stage.value / arr[idx - 1].value) * 100).toFixed(1) : "100";
                  
                  return (
                    <div key={stage.stage} className="space-y-1 group">
                      <div className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2">
                          <span className="text-lg">{stage.icon}</span>
                          <div>
                            <div className="font-medium">{stage.stage}</div>
                            <div className="text-xs text-muted-foreground">{stage.description}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono tabular-nums text-lg font-bold">{stage.value.toLocaleString()}</span>
                          {idx > 0 && (
                            <AdminBadge 
                              tone={parseFloat(conversionRate) > 30 ? "emerald" : parseFloat(conversionRate) > 15 ? "amber" : "red"} 
                              label={`${conversionRate}%`} 
                            />
                          )}
                        </div>
                      </div>
                      <div className="h-4 bg-muted rounded-full overflow-hidden">
                        <div 
                          className={`h-full ${stage.color} transition-all duration-500 ease-out relative overflow-hidden`}
                          style={{ width: `${widthPercent}%` }}
                        >
                          <div className="absolute inset-0 bg-gradient-to-r from-white/0 via-white/20 to-white/0 animate-pulse" />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              
              {/* Pipeline insights */}
              <div className="mt-6 pt-6 border-t space-y-2">
                <div className="text-sm font-medium">💡 Pipeline Insights</div>
                <div className="space-y-1 text-sm text-muted-foreground">
                  <div>• Overall conversion rate: <span className="font-mono text-foreground">{dashProspects > 0 ? ((campaigns.reduce((sum, c) => sum + (c.converted_count ?? 0), 0) / dashProspects) * 100).toFixed(2) : "0"}%</span></div>
                  <div>• Hot leads needing attention: <span className="font-mono text-foreground">{Math.floor(hot * 0.3)}</span></div>
                  <div>• Optimization tip: Focus on converting warm leads to hot leads</div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Top Prospects */}
          <Card>
            <CardHeader>
              <CardTitle>🏆 Top Prospects</CardTitle>
              <CardDescription>Highest scoring prospects ready for outreach</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {prospects.length === 0 ? (
                  <div className="col-span-full">
                    <EmptyState
                      icon={<Users className="size-10" />}
                      title="No prospects yet"
                      description="Start your first campaign to generate leads"
                    />
                  </div>
                ) : (
                  prospects
                    .sort((a, b) => Math.max(b.score_hot ?? 0, b.score_warm ?? 0, b.score_cold ?? 0) - Math.max(a.score_hot ?? 0, a.score_warm ?? 0, a.score_cold ?? 0))
                    .slice(0, 6)
                    .map((prospect, idx) => {
                      const score = Math.max(prospect.score_hot ?? 0, prospect.score_warm ?? 0, prospect.score_cold ?? 0);
                      const scoreColor = score >= 80 ? "text-success" : score >= 60 ? "text-warning" : "text-destructive";
                      const scoreEmoji = score >= 80 ? "🌟" : score >= 60 ? "🔥" : "❄️";
                      const statusLabel = (prospect.score_hot ?? 0) > 0 ? "hot" : (prospect.score_warm ?? 0) > 0 ? "warm" : "cold";
                      
                      return (
                        <div key={idx} className="flex items-center gap-3 p-3 rounded-lg border hover:border-primary/50 transition-colors">
                          <div className={`text-3xl font-bold font-mono tabular-nums ${scoreColor}`}>
                            {score}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium truncate">{prospect.contact_name || prospect.business_name || "Unknown"}</div>
                            <div className="text-xs text-muted-foreground truncate">{prospect.email || "No email"}</div>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            <span className="text-xl">{scoreEmoji}</span>
                            <AdminBadge 
                              tone={statusLabel === "hot" ? "red" : statusLabel === "warm" ? "amber" : "blue"} 
                              label={statusLabel} 
                            />
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            </CardContent>
          </Card>

          {/* Pipeline Funnel */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Pipeline Funnel</CardTitle>
                  <CardDescription className="mt-0.5">
                    Prospek → Emailed → Opened → Replied
                  </CardDescription>
                </div>
                <Send className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-4 gap-4">
                <FunnelStep
                  label="Total Prospects"
                  value={dashProspects}
                  total={dashProspects}
                  tone="blue"
                  icon={<Users className="size-5 text-blue-600" />}
                />
                <div className="flex items-center justify-center">
                  <ArrowRight className="text-muted-foreground size-4" />
                </div>
                <FunnelStep
                  label="Emailed"
                  value={emailsSent}
                  total={dashProspects}
                  tone="violet"
                  icon={<Send className="size-5 text-violet-600" />}
                />
                <div className="flex items-center justify-center">
                  <ArrowRight className="text-muted-foreground size-4" />
                </div>
                <FunnelStep
                  label="Opened"
                  value={opened}
                  total={emailsSent}
                  tone="amber"
                  icon={<Eye className="size-5 text-warning" />}
                />
                <div className="flex items-center justify-center">
                  <ArrowRight className="text-muted-foreground size-4" />
                </div>
                <FunnelStep
                  label="Replied"
                  value={replied}
                  total={emailsSent}
                  tone="emerald"
                  icon={<Reply className="size-5 text-success" />}
                />
              </div>
            </CardContent>
          </Card>

          {/* Campaigns Overview */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Campaigns</CardTitle>
                  <CardDescription className="mt-0.5">
                    {campaigns.length} total · 🟢 {activeCampaigns} active · ⏸️ {pausedCampaigns} paused · 🟡 {pendingCampaigns} pending
                  </CardDescription>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setTab("campaigns")}>
                  Lihat Semua <ChevronRight className="ml-1 size-3" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {campaigns.length === 0 ? (
                <EmptyState
                  icon={<Send className="size-10" />}
                  title="No campaigns yet"
                  description="Trigger pipeline untuk mulai outbound."
                />
              ) : (
                <div className="space-y-2">
                  {campaigns.slice(0, 5).map((r, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60 hover:bg-muted/30"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{r.campaign_name ?? "—"}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.sent_count ?? 0}/{r.target_count ?? 0} sent
                        </div>
                      </div>
                      <CampaignStatusBadge status={r.status} approvalStatus={r.approval_status} />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Quick Stats Row: Campaigns + DNC + Templates + SMTP */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold">DNC</CardTitle>
                  <Ban className="text-muted-foreground size-3.5" />
                </div>
                <CardDescription className="text-xs">{dncItems.length} blocked</CardDescription>
              </CardHeader>
              <CardContent>
                {dncItems.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No DNC entries</p>
                ) : (
                  <ul className="space-y-1">
                    {dncItems.slice(0, 5).map((d, i) => (
                      <li key={i} className="flex items-center justify-between text-xs">
                        <span className="truncate max-w-[160px]">{d.email ?? "—"}</span>
                        <AdminBadge tone="slate" label={d.reason ?? "blocked"} className="text-[9px]" />
                      </li>
                    ))}
                    {dncItems.length > 5 && (
                      <li className="text-xs text-muted-foreground pt-1">
                        +{dncItems.length - 5} more
                        <button onClick={() => setTab("dnc")} className="text-primary ml-1 underline">
                          view all
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold">Templates</CardTitle>
                  <FileText className="text-muted-foreground size-3.5" />
                </div>
                <CardDescription className="text-xs">{templates.length} templates</CardDescription>
              </CardHeader>
              <CardContent>
                {templates.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No templates yet</p>
                ) : (
                  <ul className="space-y-1">
                    {templates.slice(0, 5).map((t, i) => (
                      <li key={i} className="flex items-center justify-between text-xs">
                        <span className="truncate max-w-[160px]">{t.name ?? t.subject ?? "—"}</span>
                        <AdminBadge
                          tone={t.is_active ? "emerald" : "slate"}
                          label={t.is_active ? "active" : "inactive"}
                          className="text-[9px]"
                        />
                      </li>
                    ))}
                    {templates.length > 5 && (
                      <li className="text-xs text-muted-foreground pt-1">
                        +{templates.length - 5} more
                        <button onClick={() => setTab("templates")} className="text-primary ml-1 underline">
                          view all
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold">SMTP</CardTitle>
                  <Server className="text-muted-foreground size-3.5" />
                </div>
                <CardDescription className="text-xs">{smtpProfiles.length} configured</CardDescription>
              </CardHeader>
              <CardContent>
                {smtpProfiles.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No profiles yet</p>
                ) : (
                  <ul className="space-y-1">
                    {smtpProfiles.slice(0, 5).map((p, i) => (
                      <li key={i} className="flex items-center justify-between text-xs">
                        <div className="min-w-0">
                          <p className="font-medium truncate max-w-[140px]">{p.name ?? "—"}</p>
                          <p className="text-muted-foreground truncate">{p.from_email ?? p.host ?? "—"}</p>
                        </div>
                        <AdminBadge
                          tone={p.is_active ? "emerald" : "slate"}
                          label={p.is_active ? "active" : "inactive"}
                          className="text-[9px]"
                        />
                      </li>
                    ))}
                    {smtpProfiles.length > 5 && (
                      <li className="text-xs text-muted-foreground pt-1">
                        +{smtpProfiles.length - 5} more
                        <button onClick={() => setTab("smtp")} className="text-primary ml-1 underline">
                          view all
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* PERFORMANCE TAB */}
      {tab === "performance" && (
        <div className="space-y-4">
          {/* Engagement Metrics */}
          <Card>
            <CardHeader>
              <CardTitle>📈 Engagement Metrics</CardTitle>
              <CardDescription>Track how prospects interact with your campaigns</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: "Email Open Rate", value: openRate, format: "percent", icon: "📧", target: 25 },
                  { label: "Click-Through Rate", value: 0, format: "percent", icon: "🖱️", target: 5 },
                  { label: "Reply Rate", value: replyRate, format: "percent", icon: "💬", target: 10 },
                  { label: "Conversion Rate", value: dashboard?.conversionRate ?? 0, format: "percent", icon: "🎯", target: 3 },
                ].map(metric => {
                  const displayValue = metric.format === "percent" ? (metric.value * 100).toFixed(1) : metric.value.toLocaleString();
                  const isAboveTarget = (metric.value * 100) >= metric.target;
                  
                  return (
                    <div key={metric.label} className="text-center p-4 rounded-lg border hover:border-primary/50 transition-colors">
                      <div className="text-2xl mb-2">{metric.icon}</div>
                      <div className="text-2xl font-bold font-mono tabular-nums">
                        {displayValue}%
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">{metric.label}</div>
                      <div className={`text-xs mt-2 ${isAboveTarget ? "text-success" : "text-warning"}`}>
                        {isAboveTarget ? "✅ Above target" : `⚠️ Target: ${metric.target}%`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Campaign Performance */}
          <Card>
            <CardHeader>
              <CardTitle>🚀 Campaign Performance</CardTitle>
              <CardDescription>Detailed breakdown by campaign</CardDescription>
            </CardHeader>
            <CardContent>
              {campaigns.length === 0 ? (
                <EmptyState
                  icon={<Send className="size-10" />}
                  title="No campaigns yet"
                  description="Create your first campaign to see performance metrics"
                />
              ) : (
                <div className="space-y-3">
                  {campaigns.map((c, i) => {
                    const openRateCampaign = (c.open_rate ?? 0) * 100;
                    const replyRateCampaign = (c.reply_rate ?? 0) * 100;
                    const isOpenGood = openRateCampaign >= 25;
                    const isReplyGood = replyRateCampaign >= 10;
                    
                    return (
                      <div key={i} className="p-4 rounded-lg border space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="font-medium">{c.campaign_name ?? "—"}</div>
                          <CampaignStatusBadge status={c.status} approvalStatus={c.approval_status} />
                        </div>
                        <div className="grid grid-cols-3 gap-4 text-sm">
                          <div>
                            <div className="text-xs text-muted-foreground">Open Rate</div>
                            <div className={`font-mono font-bold ${isOpenGood ? "text-success" : "text-warning"}`}>
                              {openRateCampaign.toFixed(1)}%
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Reply Rate</div>
                            <div className={`font-mono font-bold ${isReplyGood ? "text-success" : "text-warning"}`}>
                              {replyRateCampaign.toFixed(1)}%
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Sent</div>
                            <div className="font-mono font-bold">
                              {c.sent_count ?? 0}/{c.target_count ?? 0}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* CAMPAIGNS TAB */}
      {tab === "campaigns" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Campaigns</CardTitle>
                <CardDescription className="mt-0.5">
                  {campaigns.length} campaign · manage status & targeting
                </CardDescription>
              </div>
              <Send className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {campaigns.length === 0 ? (
              <EmptyState
                icon={<Send className="size-10" />}
                title="No outbound campaigns yet"
                description="Trigger pipeline via tombol Trigger Pipeline."
              />
            ) : (
              <div className="space-y-2">
                {campaigns.map((r, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60 hover:bg-muted/30"
                  >
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{r.campaign_name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.target_count ? `${r.sent_count ?? 0}/${r.target_count} sent` : "No target"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground font-mono">
                        {r.open_rate != null ? `${(r.open_rate * 100).toFixed(0)}%` : "—"} open
                      </span>
                      <CampaignStatusBadge status={r.status} approvalStatus={r.approval_status} />
                      <Link
                        href={`/admin/clients?search=${encodeURIComponent(r.campaign_name || "")}`}
                        className="text-muted-foreground hover:text-foreground p-1"
                        title="View campaign"
                      >
                        <Eye className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* PROSPECTS TAB */}
      {tab === "prospects" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Prospects</CardTitle>
                <CardDescription className="mt-0.5">
                  {prospects.length} prospects · 🥵 {hot} hot · 🌡️ {warm} warm · ❄️ {cold} cold
                </CardDescription>
              </div>
              <Users className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {prospects.length === 0 ? (
              <EmptyState
                icon={<Users className="size-10" />}
                title="No prospects yet"
                description="Jalankan scraper Maps: Trigger Pipeline → maps_scrape"
              />
            ) : (
              <AdminTable
                headers={["Contact", "Email", "Score", "Source", "Created", "Action"]}
                rows={prospectRows}
                searchKeys={[0, 1, 2]}
                pageSize={20}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* EMAILS TAB */}
      {tab === "emails" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Emails</CardTitle>
                <CardDescription className="mt-0.5">
                  {emails.length} emails · engagement tracking
                </CardDescription>
              </div>
              <MailOpen className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {emails.length === 0 ? (
              <EmptyState
                icon={<MailOpen className="size-10" />}
                title="No emails sent yet"
                description="Outbound pipeline has not run yet or no email activity."
              />
            ) : (
              <AdminTable
                headers={["Recipient", "Subject", "Engagement", "Sent"]}
                rows={emailRows}
                searchKeys={[0, 1]}
                pageSize={20}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* TEMPLATES TAB */}
      {tab === "templates" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Email Templates</CardTitle>
                <CardDescription className="mt-0.5">{templates.length} templates</CardDescription>
              </div>
              <FileText className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {templates.length === 0 ? (
              <p className="text-muted-foreground text-center text-sm py-6">No templates yet</p>
            ) : (
              <ul className="space-y-2">
                {templates.map((t, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{t.name ?? t.subject ?? "—"}</p>
                      <p className="text-xs text-muted-foreground truncate max-w-[500px]">{t.body_preview ?? ""}</p>
                      {t.category && (
                        <AdminBadge tone="slate" label={t.category} className="text-[9px] mt-1" />
                      )}
                    </div>
                    <AdminBadge
                      tone={t.is_active ? "emerald" : "slate"}
                      label={t.is_active ? "active" : "inactive"}
                      className="text-xs"
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* SMTP TAB */}
      {tab === "smtp" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">SMTP Profiles</CardTitle>
                <CardDescription className="mt-0.5">{smtpProfiles.length} configured</CardDescription>
              </div>
              <Server className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {smtpProfiles.length === 0 ? (
              <p className="text-muted-foreground text-center text-sm py-6">No SMTP profiles configured</p>
            ) : (
              <ul className="space-y-2">
                {smtpProfiles.map((p, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{p.name ?? "—"}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.from_email ?? p.username ?? "—"} @ {p.host}:{p.port}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.last_tested_at && (
                        <span className="text-xs text-muted-foreground">
                          Tested: {p.last_tested_at.slice(0, 10)}
                        </span>
                      )}
                      <AdminBadge
                        tone={p.is_active ? "emerald" : "slate"}
                        label={p.is_active ? "active" : "inactive"}
                        className="text-xs"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* DNC TAB */}
      {tab === "dnc" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Do Not Contact</CardTitle>
                <CardDescription className="mt-0.5">
                  {dncItems.length} entries · emails yang diblokir dari outreach
                </CardDescription>
              </div>
              <Ban className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {dncItems.length === 0 ? (
              <p className="text-muted-foreground text-center text-sm py-6">No DNC entries</p>
            ) : (
              <ul className="space-y-1">
                {dncItems.map((d, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium font-mono">{d.email ?? "—"}</p>
                      {d.reason && <p className="text-xs text-muted-foreground">{d.reason}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <AdminBadge tone="slate" label={d.source ?? "—"} className="text-xs" />
                      <span className="text-xs text-muted-foreground">{d.blocked_at?.slice(0, 10)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
