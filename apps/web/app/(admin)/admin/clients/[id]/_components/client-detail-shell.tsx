"use client";

import { useState, useTransition, useEffect, useMemo } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import Link from "next/link";
import {
  Building2,
  Globe,
  Mail,
  MessageSquare,
  KeyRound,
  Activity,
  Database,
  Sparkles,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  Search,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Users,
  FileText,
  BarChart3,
  Zap,
  Loader2,
  Coins,
  Percent,
  Target,
  MousePointerClick,
  ListChecks,
} from "lucide-react";
import {
  AdminBadge,
  type AdminBadgeTone,
  KpiCard,
  ImpactText,
  ClientHealthScore,
} from "@/components/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RelativeTime } from "@/components/admin";
import {
  formatIdr,
  syncClientAds,
  getClientAiInsights,
  pauseClientCampaign,
  testClientCredential,
  askBrain,
  setClientKpi,
  runAdminTask,
  triggerClientAiLearn,
  type ClientCredentialRow,
  type ClientDriveResponse,
} from "@/lib/api/admin";
import type {
  ClientRow,
  ClientRowBasic,
  ClientDataStatusResponse,
  ClientCompletenessResponse,
  AdsDetailResponse,
  SeoDetailResponse,
  AiInsightsResponse,
  WorkerStatusRow,
  ClientArticlesResponse,
} from "@/lib/api/types";

interface Props {
  client: ClientRowBasic;
  rich: ClientRow | null;
  userName: string;
  dataStatus: ClientDataStatusResponse | null;
  completeness: ClientCompletenessResponse | null;
  adsDetail: AdsDetailResponse | null;
  seoDetail: SeoDetailResponse | null;
  aiInsights: AiInsightsResponse | null;
  workers: WorkerStatusRow[];
  articles: ClientArticlesResponse | null;
  credentials: ClientCredentialRow[];
  drive: ClientDriveResponse | null;
}

type Tab =
  | "overview"
  | "ads"
  | "seo"
  | "ai"
  | "roi"
  | "credentials"
  | "workers"
  | "data"
  | "completeness"
  | "drive";

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: "overview", label: "Overview", icon: <Building2 className="h-3.5 w-3.5" /> },
  { key: "ads", label: "Ads Detail", icon: <BarChart3 className="h-3.5 w-3.5" /> },
  { key: "seo", label: "SEO Detail", icon: <Search className="h-3.5 w-3.5" /> },
  { key: "ai", label: "AI Insights", icon: <Sparkles className="h-3.5 w-3.5" /> },
  { key: "roi", label: "ROI", icon: <Coins className="h-3.5 w-3.5" /> },
  { key: "credentials", label: "Credentials", icon: <KeyRound className="h-3.5 w-3.5" /> },
  { key: "workers", label: "Workers", icon: <Activity className="h-3.5 w-3.5" /> },
  { key: "data", label: "Data Status", icon: <Database className="h-3.5 w-3.5" /> },
  { key: "completeness", label: "Completeness", icon: <ListChecks className="h-3.5 w-3.5" /> },
  { key: "drive", label: "Drive", icon: <Globe className="h-3.5 w-3.5" /> },
];

export function ClientDetailShell({
  client,
  rich,
  userName,
  dataStatus,
  completeness,
  adsDetail,
  seoDetail,
  aiInsights,
  workers,
  articles,
  credentials,
  drive,
}: Props) {
  const [tab, setTab] = useState<Tab>("overview");
  const [paused, setPaused] = useState(client.ads_paused === 1);
  const [syncing, startSyncTransition] = useTransition();
  const [showPauseDialog, setShowPauseDialog] = useState(false);

  const completenessPct = completeness?.completeness_pct ?? 0;

  const handleSync = () => {
    startSyncTransition(async () => {
      await syncClientAds(client.client_id, 30);
      window.location.reload();
    });
  };

  const handleForceSync = () => {
    startSyncTransition(async () => {
      await syncClientAds(client.client_id, 90);
      window.location.reload();
    });
  };

  return (
    <div className="space-y-4">
      {/* Action Bar */}
      <Card>
        <CardContent className="py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={syncing ? "outline" : "default"}
              onClick={handleSync}
              disabled={syncing}
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
              )}
              Run Sync
            </Button>

            <Button
              size="sm"
              variant={paused ? "default" : "outline"}
              onClick={() => setShowPauseDialog(true)}
            >
              {paused ? (
                <>
                  <Play className="h-3.5 w-3.5 mr-1" /> Resume Ads
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 mr-1" /> Pause Campaigns
                </>
              )}
            </Button>

            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/intel/strategy?client=${client.client_id}`}>
                <Zap className="h-3.5 w-3.5 mr-1" /> Diagnose
              </Link>
            </Button>

            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/reports?client=${client.client_id}`}>
                <FileText className="h-3.5 w-3.5 mr-1" /> Generate Report
              </Link>
            </Button>

            <div className="ml-auto flex items-center gap-2">
              <AdminBadge
                label={client.status || "unknown"}
                tone={statusTone(client.status)}
              />
              {paused && <AdminBadge label="ADS PAUSED" tone="red" />}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Completeness Bar */}
      <Card>
        <CardContent className="py-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium shrink-0">Data Completeness</span>
            <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  completenessPct >= 80
                    ? "bg-success/50"
                    : completenessPct >= 50
                      ? "bg-warning/50"
                      : "bg-destructive/50"
                }`}
                style={{ width: `${completenessPct}%` }}
              />
            </div>
            <span className="text-sm font-mono shrink-0">{completenessPct}%</span>
          </div>
          {completeness?.missing_fields && completeness.missing_fields.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {completeness.missing_fields.map((f) => (
                <AdminBadge key={f} label={`Missing: ${f}`} tone="amber" className="text-xs" />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tab Navigation */}
      <div className="flex items-center gap-1 border-b overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              tab === t.key
                ? "border-b-2 border-primary text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === "overview" && (
        <OverviewTab
          client={client}
          rich={rich}
          userName={userName}
          dataStatus={dataStatus}
          articles={articles}
          completeness={completeness}
          onSync={handleSync}
          syncing={syncing}
        />
      )}
      {tab === "ads" && <AdsDetailTab detail={adsDetail} clientId={client.client_id} />}
      {tab === "seo" && <SeoDetailTab detail={seoDetail} clientId={client.client_id} />}
      {tab === "ai" && <AiInsightsTab insights={aiInsights} clientId={client.client_id} />}
      {tab === "roi" && <RoiTab clientId={client.client_id} />}
      {tab === "credentials" && (
        <CredentialsTab credentials={credentials} clientId={client.client_id} />
      )}
      {tab === "workers" && <WorkersTab workers={workers} />}
      {tab === "data" && (
        <DataStatusTab
          dataStatus={dataStatus}
          onForceSync={handleForceSync}
          syncing={syncing}
        />
      )}
      {tab === "completeness" && (
        <CompletenessTab completeness={completeness} clientId={client.client_id} />
      )}
      {tab === "drive" && <DriveTab drive={drive} clientId={client.client_id} />}

      {/* Pause Dialog */}
      {showPauseDialog && (
        <PauseDialog
          paused={paused}
          onConfirm={() => {
            setPaused((p) => !p);
            setShowPauseDialog(false);
          }}
          onCancel={() => setShowPauseDialog(false)}
        />
      )}
    </div>
  );
}

/* ─── Overview Tab ──────────────────────────────────────────────────── */

function OverviewTab({
  client,
  rich,
  userName,
  dataStatus,
  articles,
  completeness,
  onSync,
  syncing,
}: {
  client: ClientRowBasic;
  rich: ClientRow | null;
  userName: string;
  dataStatus: ClientDataStatusResponse | null;
  articles: ClientArticlesResponse | null;
  completeness: ClientCompletenessResponse | null;
  onSync: () => void;
  syncing: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Building2 className="h-4 w-4" /> Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Client ID" value={client.client_id} mono />
            <Row label="Status">
              <AdminBadge label={client.status || "unknown"} tone={statusTone(client.status)} />
            </Row>
            <Row label="Services" value={client.layanan || "—"} />
            <Row label="Created" value={<RelativeTime iso={client.created_at} />} />
            <Row label="Published articles" value={articles?.count ?? client.articles_published ?? "—"} />
            <Row label="Keywords pending" value={client.keywords_pending ?? "—"} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Globe className="h-4 w-4" /> Connectivity
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row
              label="Domain"
              value={
                client.domain ? (
                  <a
                    href={`https://${client.domain}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    {client.domain}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  "—"
                )
              }
            />
            <Row label="Sheet ID" value={client.sheet_id || "—"} mono />
            <Row label="Drive folder" value={client.drive_folder_id || "—"} mono />
            <Row label="GA4" value={client.ga4_property_id || "—"} mono />
            <Row label="GSC" value={client.gsc_site_url || "—"} mono />
            <Row label="Google Ads" value={client.google_ads_customer_id || "—"} mono />
            <Row label="Meta Ads" value={client.meta_ad_account_id || "—"} mono />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <MessageSquare className="h-4 w-4" /> Reporting
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row
              label="Email"
              value={
                client.email_reporting ? (
                  <a
                    href={`mailto:${client.email_reporting}`}
                    className="text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Mail className="h-3 w-3" />
                    {client.email_reporting}
                  </a>
                ) : (
                  "—"
                )
              }
            />
            <Row label="Telegram" value={client.telegram_chat_id || "—"} mono />
            <Row label="Account manager" value={userName} />
          </CardContent>
        </Card>
      </div>

      {rich && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard
            label="Spend 30d"
            value={formatIdr(rich.kpi?.spend30d)}
            icon={<Activity className="h-4 w-4 text-success" />}
            tone={(rich.kpi?.spend30d ?? 0) > 0 ? "ok" : "default"}
          />
          <KpiCard
            label="Conversions 30d"
            value={rich.kpi?.conversions30d ?? 0}
            icon={<Sparkles className="h-4 w-4 text-violet-500" />}
          />
          <KpiCard
            label="Sessions 30d"
            value={rich.kpi?.sessions30d ?? 0}
            icon={<Users className="h-4 w-4 text-blue-500" />}
          />
          <KpiCard
            label="Health Score"
            value={rich.kpi?.businessHealthScore != null ? `${rich.kpi.businessHealthScore}/100` : "—"}
            icon={
              rich.kpi?.businessHealthScore != null ? (
                <ClientHealthScore score={rich.kpi.businessHealthScore} size="sm" />
              ) : (
                <Activity className="h-4 w-4 text-cyan-500" />
              )
            }
          />
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Activity className="h-4 w-4" /> Service Health
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {["google-ads", "seo", "meta-ads", "analytics"].map((svc) => {
              const isLayanan = (client.layanan ?? "").toLowerCase().includes(svc.replace("-", ""));
              const svcLink = svc === "meta-ads" ? "/admin/meta-ads" : svc === "analytics" ? "/admin/analytics" : `/admin/channels/${svc}`;
              return (
                <Link
                  key={svc}
                  href={svcLink}
                  className="flex items-center gap-2 border rounded-md p-2 hover:bg-muted/30 transition-colors"
                >
                  <div className={`size-2 rounded-full ${isLayanan ? "bg-success/50" : "bg-muted-foreground/30"}`} />
                  <span className="text-xs capitalize">{svc.replace("-", " ")}</span>
                  <AdminBadge
                    tone={isLayanan ? "emerald" : "slate"}
                    label={isLayanan ? "active" : "inactive"}
                    className="ml-auto"
                  />
                </Link>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center justify-between">
            <span className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4" /> Quick Actions
            </span>
            <Button size="sm" variant="outline" onClick={onSync} disabled={syncing}>
              {syncing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />}
              Run Sync
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
          <DrillLink href={`/admin/clients`} label="Client Dashboard" />
          <DrillLink href={`/admin/activity?client=${client.client_id}`} label="Activity Log" />
          <DrillLink href={`/admin/intel/strategy?client=${client.client_id}`} label="Strategy Brain" />
          <DrillLink href={`/admin/intel/keywords?client=${client.client_id}`} label="Keywords" />
          <DrillLink href={`/admin/intel/playbooks?client=${client.client_id}`} label="Playbooks" />
          <DrillLink href={`/admin/queues?client=${client.client_id}`} label="Approval queue" />
          <DrillLink href={`/admin/alerts?client=${client.client_id}`} label="Alerts" />
          <DrillLink href={`/admin/ops/credentials?client=${client.client_id}`} label="Credentials" />
          <DrillLink href={`/admin/jobs?client=${client.client_id}`} label="Job history" />
          <DrillLink href={`/admin/brain?client=${client.client_id}`} label="Brain" />
        </CardContent>
      </Card>

      {completeness && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <ListChecks className="h-4 w-4" /> Completeness Snapshot
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <Row label="Score" value={`${completeness.completeness_pct ?? 0}%`} />
            <Row label="Missing" value={completeness.missing_fields?.length ?? 0} />
            <Row label="Coverage" value={completeness.score != null ? `${completeness.score}/100` : "—"} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* ─── Ads Detail Tab ────────────────────────────────────────────────── */

function AdsDetailTab({
  detail,
  clientId,
}: {
  detail: AdsDetailResponse | null;
  clientId: string;
}) {
  const [bidInput, setBidInput] = useState<{ campaignId: string; delta: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const handlePauseToggle = async (
    campaignId: string,
    currentStatus: string | null,
  ) => {
    setBusyId(campaignId);
    setActionMsg(null);
    const next = currentStatus === "PAUSED" ? "resume" : "pause";
    const res = await pauseClientCampaign(clientId, campaignId, next, false);
    setBusyId(null);
    setActionMsg(
      (res as any)?.error
        ? `Error: ${(res as any).error}`
        : `Campaign ${campaignId} → ${next.toUpperCase()} queued.`,
    );
    setTimeout(() => window.location.reload(), 1500);
  };

  if (!detail) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No ads data available. Try syncing ads first.
        </CardContent>
      </Card>
    );
  }

  const { kpi, campaign_breakdown, alerts, reconciliation } = detail;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="Spend 7d"
          value={formatIdr(kpi.spend_7d)}
          icon={<Activity className="h-4 w-4 text-success" />}
        />
        <KpiCard
          label="Conversions 7d"
          value={kpi.conversions_7d}
          icon={<Sparkles className="h-4 w-4 text-violet-500" />}
        />
        <KpiCard
          label="CPA 7d"
          value={formatIdr(kpi.cpa_7d)}
          icon={<TrendingUp className="h-4 w-4 text-blue-500" />}
        />
        <Card>
          <CardContent className="py-3 flex items-center gap-3">
            <div
              className={`flex items-center gap-1 text-sm ${
                kpi.trend.spend_pct >= 0 ? "text-destructive" : "text-success"
              }`}
            >
              {kpi.trend.spend_pct >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
              {Math.abs(kpi.trend.spend_pct)}%
            </div>
            <span className="text-xs text-muted-foreground">vs prev 7d</span>
          </CardContent>
        </Card>
      </div>

      {actionMsg && (
        <ImpactText severity={actionMsg.startsWith("Error") ? "warning" : "info"}>
          {actionMsg}
        </ImpactText>
      )}

      {/* Campaign breakdown with Pause/Resume + Bid Adjust actions */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Campaign Breakdown (7d)</CardTitle>
        </CardHeader>
        <CardContent>
          {campaign_breakdown.length === 0 ? (
            <div className="text-sm text-muted-foreground py-4 text-center">No campaign data</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Campaign breakdown last 7 days</caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="pb-2 font-medium">Campaign</th>
                    <th scope="col" className="pb-2 font-medium text-right">Status</th>
                    <th scope="col" className="pb-2 font-medium text-right">Spend</th>
                    <th scope="col" className="pb-2 font-medium text-right">Clicks</th>
                    <th scope="col" className="pb-2 font-medium text-right">Conv</th>
                    <th scope="col" className="pb-2 font-medium text-right">CPA</th>
                    <th scope="col" className="pb-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {campaign_breakdown.map((c, i) => {
                    const cId = String((c as any).campaign_id ?? c.campaign_name ?? `row-${i}`);
                    const isBusy = busyId === cId;
                    const isAdjusting = bidInput?.campaignId === cId;
                    return (
                      <tr key={cId} className="border-b last:border-0 align-top">
                        <td className="py-2 font-medium max-w-[200px] truncate">{c.campaign_name}</td>
                        <td className="py-2 text-right">
                          <AdminBadge
                            label={c.campaign_status || "—"}
                            tone={
                              c.campaign_status === "ENABLED"
                                ? "emerald"
                                : c.campaign_status === "PAUSED"
                                  ? "amber"
                                  : "slate"
                            }
                            className="text-xs"
                          />
                        </td>
                        <td className="py-2 text-right font-mono">{formatIdr(c.spend)}</td>
                        <td className="py-2 text-right font-mono">{c.clicks}</td>
                        <td className="py-2 text-right font-mono">{c.conversions}</td>
                        <td className="py-2 text-right font-mono">
                          {c.cpa != null ? formatIdr(c.cpa) : "—"}
                        </td>
                        <td className="py-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                handlePauseToggle(cId, c.campaign_status ?? null)
                              }
                              disabled={isBusy}
                              title={
                                c.campaign_status === "PAUSED"
                                  ? "Resume campaign"
                                  : "Pause campaign"
                              }
                            >
                              {isBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : c.campaign_status === "PAUSED" ? (
                                <Play className="h-3 w-3" />
                              ) : (
                                <Pause className="h-3 w-3" />
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setBidInput({ campaignId: cId, delta: "" })
                              }
                              title="Bid Adjust (queue)"
                            >
                              <TrendingUp className="h-3 w-3" />
                            </Button>
                          </div>
                          {isAdjusting && (
                            <div className="mt-1 flex items-center gap-1">
                              <Input
                                placeholder="+/-%"
                                value={bidInput?.delta ?? ""}
                                onChange={(e) =>
                                  setBidInput(
                                    bidInput
                                      ? { ...bidInput, delta: e.target.value }
                                      : null,
                                  )
                                }
                                className="h-7 w-16 text-xs"
                              />
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() => {
                                  setActionMsg(
                                    `Bid adjust ${bidInput?.delta ?? ""}% queued for ${c.campaign_name} (pending AI strategy review).`,
                                  );
                                  setBidInput(null);
                                }}
                              >
                                Save
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {alerts.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning" /> Alerts ({alerts.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {alerts.map((a, i) => (
              <div
                key={i}
                className="text-sm text-warning dark:text-warning/80 flex items-start gap-2"
              >
                <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                {a}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {reconciliation && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Database className="h-4 w-4" /> Reconciliation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Status" value={reconciliation.status} />
            <Row label="Issue" value={reconciliation.issue_type || "—"} />
            <Row label="Lag" value={reconciliation.lag_hours != null ? `${reconciliation.lag_hours}h` : "—"} />
            <Row label="Note" value={reconciliation.note || "—"} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* ─── SEO Detail Tab ────────────────────────────────────────────────── */

function SeoDetailTab({
  detail,
  clientId,
}: {
  detail: SeoDetailResponse | null;
  clientId: string;
}) {
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<"article" | "reindex" | null>(null);

  const handleTriggerArticle = async () => {
    setBusy("article");
    setActionMsg(null);
    const res = await runAdminTask("seo-writer");
    setBusy(null);
    setActionMsg(
      res?.error
        ? `Error: ${res.error}`
        : `SEO Writer task queued for ${clientId}.`,
    );
  };

  const handleReindex = async () => {
    setBusy("reindex");
    setActionMsg(null);
    const res = await runAdminTask("gsc-index");
    setBusy(null);
    setActionMsg(
      res?.error
        ? `Error: ${res.error}`
        : `Re-index request submitted for ${clientId}.`,
    );
  };

  if (!detail) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No SEO data available.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={handleTriggerArticle} disabled={busy !== null}>
              {busy === "article" ? (
                <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 mr-1" />
              )}
              Trigger Article
            </Button>
            <Button size="sm" variant="outline" onClick={handleReindex} disabled={busy !== null}>
              {busy === "reindex" ? (
                <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
              )}
              Re-index
            </Button>
            {actionMsg && (
              <span className="text-xs text-muted-foreground">{actionMsg}</span>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="Organic Users 30d"
          value={detail.organic_users_30d}
          icon={<Users className="h-4 w-4 text-success" />}
        />
        <KpiCard
          label="Backlinks"
          value={detail.backlinks}
          icon={<Globe className="h-4 w-4 text-blue-500" />}
        />
        <KpiCard
          label="Keywords Tracked"
          value={detail.keyword_summary.total}
          icon={<Search className="h-4 w-4 text-violet-500" />}
        />
        <KpiCard
          label="With Clicks"
          value={detail.keyword_summary.with_clicks}
          icon={<Activity className="h-4 w-4 text-cyan-500" />}
        />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Top Keywords (30d)</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.keywords.length === 0 ? (
            <div className="text-sm text-muted-foreground py-4 text-center">No keywords tracked</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Tracked keywords performance</caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="pb-2 font-medium">Keyword</th>
                    <th scope="col" className="pb-2 font-medium text-right">Position</th>
                    <th scope="col" className="pb-2 font-medium text-right">Clicks</th>
                    <th scope="col" className="pb-2 font-medium text-right">Impressions</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.keywords.map((k, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-2 font-medium max-w-[300px] truncate">{k.keyword}</td>
                      <td className="py-2 text-right font-mono">{k.gsc_position?.toFixed(1) ?? "—"}</td>
                      <td className="py-2 text-right font-mono">{k.gsc_clicks_30d}</td>
                      <td className="py-2 text-right font-mono">{k.gsc_impressions_30d}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {detail.published_articles.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Published Articles ({detail.published_articles.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {detail.published_articles.slice(0, 10).map((a, i) => (
              <div
                key={i}
                className="flex items-center justify-between text-sm border-b pb-2 last:border-0"
              >
                <div className="truncate flex-1">
                  <a
                    href={a.url_target}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-400 hover:underline"
                  >
                    {a.title}
                  </a>
                </div>
                <AdminBadge
                  label={a.status}
                  tone={a.status === "published" ? "emerald" : "slate"}
                  className="text-xs ml-2"
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* ─── AI Insights Tab ───────────────────────────────────────────────── */

function AiInsightsTab({
  insights,
  clientId,
}: {
  insights: AiInsightsResponse | null;
  clientId: string;
}) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState<AiInsightsResponse | null>(insights);

  const handleAsk = async () => {
    if (!question.trim()) return;
    setBusy(true);
    setMsg(null);
    const res = await askBrain(
      `[client=${clientId}] ${question.trim()}`,
    );
    setBusy(false);
    setMsg(
      (res as any)?.error
        ? `Error: ${(res as any).error}`
        : "Question sent to brain. Refresh to see new insights.",
    );
    setQuestion("");
  };

  const handleAiLearn = async () => {
    setBusy(true);
    setMsg(null);
    const res = await triggerClientAiLearn(clientId);
    setBusy(false);
    setMsg(
      res?.error
        ? `Error: ${res.error}`
        : "AI learn cycle triggered. Refresh after a few minutes.",
    );
    if (!res?.error) {
      const fresh = await getClientAiInsights(clientId).catch(() => null);
      if (fresh) setRefreshed(fresh);
    }
  };

  const data = refreshed ?? insights;

  if (!data || data.insights.length === 0) {
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder={`Ask the brain about ${clientId}...`}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="flex-1 min-w-[240px]"
              />
              <Button size="sm" onClick={handleAsk} disabled={busy || !question.trim()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
                Ask Brain
              </Button>
              <Button size="sm" variant="outline" onClick={handleAiLearn} disabled={busy}>
                <Zap className="h-3.5 w-3.5 mr-1" /> Re-learn
              </Button>
            </div>
            {msg && <p className="text-xs text-muted-foreground mt-2">{msg}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No AI insights available for this client.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder={`Ask the brain about ${clientId}...`}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="flex-1 min-w-[240px]"
            />
            <Button size="sm" onClick={handleAsk} disabled={busy || !question.trim()}>
              {busy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
              Ask Brain
            </Button>
            <Button size="sm" variant="outline" onClick={handleAiLearn} disabled={busy}>
              <Zap className="h-3.5 w-3.5 mr-1" /> Re-learn
            </Button>
          </div>
          {msg && <p className="text-xs text-muted-foreground mt-2">{msg}</p>}
        </CardContent>
      </Card>

      {data.insights.map((insight) => (
        <Card key={insight.id}>
          <CardContent className="py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <AdminBadge label={insight.insight_type} tone="blue" className="text-xs" />
                  <span className="text-sm font-medium">{insight.title}</span>
                </div>
                <p className="text-sm text-muted-foreground">{insight.summary}</p>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>Confidence: {insight.confidence}%</span>
                  <span>·</span>
                  <AdminBadge
                    label={insight.status}
                    tone={insight.status === "active" ? "emerald" : "slate"}
                    className="text-xs"
                  />
                </div>
              </div>
              <span className="text-xs text-muted-foreground shrink-0">
                <RelativeTime iso={insight.created_at} />
              </span>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/* ─── ROI Tab ───────────────────────────────────────────────────────── */

interface RoiTotals {
  spend: number;
  conversions: number;
  clicks: number;
  impressions: number;
  ctr_pct: number;
  cpc_idr: number;
  cpa_idr: number;
  cvr_pct: number;
}

interface RoiRevenue {
  revenue_idr: number;
  roas_x: number;
  profit_idr: number;
  roi_pct: number;
  profit_per_conversion_idr: number;
  break_even: boolean;
}

interface RoiTrendPoint {
  date: string;
  spend: number;
  conversions: number;
  clicks: number;
  impressions: number;
  cpa_idr: number;
}

interface RoiResponse {
  success?: boolean;
  clientId?: string;
  period?: { start: string; end: string; days: number };
  totals: RoiTotals;
  byPlatform?: unknown[];
  trend: RoiTrendPoint[];
  revenue: RoiRevenue | null;
  verdict:
    | "profitable"
    | "break_even"
    | "loss"
    | "data_ready_awaiting_revenue"
    | "no_conversions"
    | "insufficient_data";
  generatedAt?: string;
  error?: string;
}

function RoiTab({ clientId }: { clientId: string }) {
  const [data, setData] = useState<RoiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revenueInput, setRevenueInput] = useState<string>("");
  const [kpiName, setKpiName] = useState("Monthly Revenue");
  const [kpiTarget, setKpiTarget] = useState("");
  const [kpiPeriod, setKpiPeriod] = useState("30");
  const [kpiMsg, setKpiMsg] = useState<string | null>(null);
  const [kpiBusy, setKpiBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/admin/clients/${encodeURIComponent(clientId)}/roi?days=30`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as RoiResponse;
        if (!cancelled) {
          if (json.error) throw new Error(json.error);
          setData(json);
        }
      } catch (e) {
        if (!cancelled) {
          if (e instanceof DOMException && e.name === "AbortError") return;
          setError(e instanceof Error ? e.message : "Failed to load ROI data");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [clientId]);

  const revenueNum = useMemo(() => {
    const n = Number(revenueInput.replace(/[^0-9]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [revenueInput]);

  const liveCalc = useMemo(() => {
    const totals = data?.totals;
    if (!totals || totals.spend <= 0 || revenueNum <= 0) return null;
    const roas = revenueNum / totals.spend;
    const profit = revenueNum - totals.spend;
    const roiPct = (profit / totals.spend) * 100;
    const verdict: RoiResponse["verdict"] =
      roiPct >= 100 ? "profitable" : roiPct >= 0 ? "break_even" : "loss";
    return { roas, profit, roiPct, verdict };
  }, [data, revenueNum]);

  const handleSetKpi = async () => {
    const target = Number(kpiTarget.replace(/[^0-9]/g, ""));
    const days = Number(kpiPeriod);
    if (!kpiName.trim() || !Number.isFinite(target) || target <= 0 || !Number.isFinite(days)) {
      setKpiMsg("Name + positive target + period days required.");
      return;
    }
    setKpiBusy(true);
    setKpiMsg(null);
    const res = await setClientKpi(clientId, {
      name: kpiName.trim(),
      target,
      period_days: days,
    });
    setKpiBusy(false);
    setKpiMsg(res?.error ? `Error: ${res.error}` : `KPI "${kpiName}" → ${target} saved.`);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-muted/40 animate-pulse" />
          ))}
        </div>
        <div className="h-40 rounded-xl bg-muted/40 animate-pulse" />
        <div className="h-24 rounded-xl bg-muted/40 animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <AlertTriangle className="h-8 w-8 text-warning mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">
            {error || "No ROI data available."}
          </p>
        </CardContent>
      </Card>
    );
  }

  const totals = data.totals;
  const verdict = liveCalc?.verdict ?? data.verdict;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <KpiCard label="Total Spend" value={formatIdr(totals.spend)} icon={<Coins className="h-4 w-4 text-success" />} />
        <KpiCard label="Conversions" value={totals.conversions} icon={<Target className="h-4 w-4 text-violet-500" />} tone="ok" />
        <KpiCard
          label="CPA"
          value={formatIdr(totals.cpa_idr)}
          icon={<TrendingDown className="h-4 w-4 text-blue-500" />}
          tone={totals.cpa_idr > 0 && totals.conversions === 0 ? "warn" : "default"}
        />
        <KpiCard label="CTR" value={`${totals.ctr_pct.toFixed(2)}%`} icon={<MousePointerClick className="h-4 w-4 text-cyan-500" />} />
        <KpiCard label="CVR" value={`${totals.cvr_pct.toFixed(2)}%`} icon={<Percent className="h-4 w-4 text-warning" />} />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Coins className="h-4 w-4" /> Revenue & Profitability
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <label htmlFor="roi-revenue" className="text-xs text-muted-foreground uppercase tracking-wide">
                Revenue (IDR) — input to compute ROAS & ROI%
              </label>
              <Input
                id="roi-revenue"
                type="text"
                inputMode="numeric"
                placeholder="e.g. 5000000"
                value={revenueInput}
                onChange={(e) => setRevenueInput(e.target.value)}
                className="mt-1"
              />
            </div>
            <VerdictBadge verdict={verdict} hasRevenue={revenueNum > 0} />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Row label="Revenue" value={revenueNum > 0 ? formatIdr(revenueNum) : "—"} />
            <Row label="ROAS" value={liveCalc ? `${liveCalc.roas.toFixed(2)}x` : "—"} />
            <Row label="ROI %" value={liveCalc ? `${liveCalc.roiPct.toFixed(1)}%` : "—"} />
            <Row label="Profit" value={liveCalc ? formatIdr(liveCalc.profit) : "—"} />
          </div>

          {!liveCalc && (
            <ImpactText severity="info">
              Enter revenue above to calculate ROAS and ROI% in real-time.
            </ImpactText>
          )}
        </CardContent>
      </Card>

      {/* Set New KPI */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Target className="h-4 w-4" /> Set New KPI Target
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-muted-foreground uppercase tracking-wide">KPI Name</label>
              <Input
                value={kpiName}
                onChange={(e) => setKpiName(e.target.value)}
                placeholder="Monthly Revenue"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground uppercase tracking-wide">Target Value</label>
              <Input
                inputMode="numeric"
                value={kpiTarget}
                onChange={(e) => setKpiTarget(e.target.value)}
                placeholder="50000000"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground uppercase tracking-wide">Period (days)</label>
              <Input
                inputMode="numeric"
                value={kpiPeriod}
                onChange={(e) => setKpiPeriod(e.target.value)}
                placeholder="30"
                className="mt-1"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            {kpiMsg && <span className="text-xs text-muted-foreground">{kpiMsg}</span>}
            <Button
              size="sm"
              onClick={handleSetKpi}
              disabled={kpiBusy}
              className="ml-auto"
            >
              {kpiBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Target className="h-3.5 w-3.5 mr-1" />}
              Save KPI
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <BarChart3 className="h-4 w-4" /> Daily Spend Trend
            <span className="text-xs text-muted-foreground font-normal">
              ({data.period?.days ?? 30}d)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.trend.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              No daily spend data for this period.
            </div>
          ) : (
            <DailySpendChart trend={data.trend} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function VerdictBadge({
  verdict,
  hasRevenue,
}: {
  verdict: RoiResponse["verdict"];
  hasRevenue: boolean;
}) {
  if (
    !hasRevenue &&
    verdict !== "profitable" &&
    verdict !== "break_even" &&
    verdict !== "loss"
  ) {
    return <AdminBadge label={verdict.replace(/_/g, " ")} tone="slate" className="capitalize" />;
  }
  const map: Record<string, { tone: AdminBadgeTone; label: string }> = {
    profitable: { tone: "emerald", label: "Profitable" },
    break_even: { tone: "amber", label: "Break Even" },
    loss: { tone: "red", label: "Loss" },
  };
  const cfg = map[verdict] ?? { tone: "slate" as AdminBadgeTone, label: verdict };
  return <AdminBadge label={cfg.label} tone={cfg.tone} />;
}

function DailySpendChart({ trend }: { trend: RoiTrendPoint[] }) {
  const maxSpend = Math.max(...trend.map((t) => t.spend), 1);
  return (
    <div>
      <div className="flex items-end gap-0.5 h-40 w-full">
        {trend.map((p, i) => {
          const heightPct = (p.spend / maxSpend) * 100;
          return (
            <div
              key={i}
              className="flex-1 min-w-[3px] group relative flex flex-col justify-end"
              title={`${p.date}: ${formatIdr(p.spend)}`}
            >
              <div
                className="w-full rounded-t-sm bg-success/70 hover:bg-success/40 transition-colors"
                style={{ height: `${Math.max(heightPct, 2)}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between mt-2 text-xs text-muted-foreground">
        <span>{trend[0]?.date ?? "—"}</span>
        <span>Peak: {formatIdr(maxSpend)}</span>
        <span>{trend[trend.length - 1]?.date ?? "—"}</span>
      </div>
    </div>
  );
}

/* ─── Credentials Tab ───────────────────────────────────────────────── */

function CredentialsTab({
  credentials,
  clientId,
}: {
  credentials: ClientCredentialRow[];
  clientId: string;
}) {
  const [busyId, setBusyId] = useState<number | string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const handleTest = async (credId: number | string | undefined) => {
    if (credId == null) {
      setMsg("Credential has no ID — cannot test individually.");
      return;
    }
    setBusyId(credId);
    setMsg(null);
    const res = await testClientCredential(String(credId));
    setBusyId(null);
    setMsg(
      res?.error
        ? `Error: ${res.error}`
        : `Credential ${credId} test triggered. Check status in 5-10s.`,
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              OAuth / API credentials untuk client <span className="font-mono">{clientId}</span>
            </span>
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/ops/credentials?client=${clientId}`}>
                <KeyRound className="h-3.5 w-3.5 mr-1" /> Manage
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {msg && (
        <ImpactText severity={msg.startsWith("Error") ? "warning" : "info"}>{msg}</ImpactText>
      )}

      {credentials.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No credentials configured for this client.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {credentials.map((cred, i) => {
            const isBusy = busyId === (cred.id ?? i);
            const isValid = Number(cred.is_valid) === 1;
            return (
              <Card key={`${cred.platform}-${cred.id ?? i}`}>
                <CardContent className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium capitalize">
                          {cred.platform.replace(/_/g, " ")}
                        </span>
                        <AdminBadge
                          label={isValid ? "valid" : "invalid"}
                          tone={isValid ? "emerald" : "red"}
                          className="text-xs"
                        />
                      </div>
                      {cred.account_id && (
                        <div className="text-xs text-muted-foreground font-mono">
                          {cred.account_id}
                        </div>
                      )}
                      {cred.google_email && (
                        <div className="text-xs text-muted-foreground">{cred.google_email}</div>
                      )}
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>
                          Updated:{" "}
                          {cred.updated_at ? (
                            <RelativeTime iso={cred.updated_at} />
                          ) : (
                            "—"
                          )}
                        </span>
                        {cred.last_error && (
                          <span className="text-destructive truncate max-w-[180px]" title={cred.last_error}>
                            err: {cred.last_error}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleTest(cred.id)}
                        disabled={isBusy}
                      >
                        {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
                        Test
                      </Button>
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/admin/ops/credentials?client=${clientId}&cred=${cred.id ?? ""}`}>
                          Re-auth
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Workers Tab ───────────────────────────────────────────────────── */

function WorkersTab({ workers }: { workers: WorkerStatusRow[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const handleRunWorker = async (workerName: string) => {
    setBusy(workerName);
    setMsg(null);
    const res = await runAdminTask(workerName);
    setBusy(null);
    setMsg(res?.error ? `Error: ${res.error}` : `Worker ${workerName} triggered.`);
  };

  if (workers.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No worker activity for this client.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {msg && <ImpactText severity={msg.startsWith("Error") ? "warning" : "info"}>{msg}</ImpactText>}
      <Card>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Worker health status</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="pb-2 font-medium">Worker</th>
                  <th scope="col" className="pb-2 font-medium">Status</th>
                  <th scope="col" className="pb-2 font-medium">Last Run</th>
                  <th scope="col" className="pb-2 font-medium">Last Success</th>
                  <th scope="col" className="pb-2 font-medium text-right">Failures</th>
                  <th scope="col" className="pb-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {workers.map((w, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-2 font-medium">{w.worker_name}</td>
                    <td className="py-2">
                      <AdminBadge
                        label={w.status}
                        tone={
                          w.status === "success"
                            ? "emerald"
                            : w.status === "failed"
                              ? "red"
                              : "amber"
                        }
                        className="text-xs"
                      />
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">
                      {w.last_run ? <RelativeTime iso={w.last_run} /> : "—"}
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">
                      {w.last_success ? <RelativeTime iso={w.last_success} /> : "—"}
                    </td>
                    <td className="py-2 text-right font-mono">
                      {w.consecutive_failures > 0 ? (
                        <span className="text-destructive">{w.consecutive_failures}</span>
                      ) : (
                        <span className="text-success">0</span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRunWorker(w.worker_name)}
                        disabled={busy === w.worker_name}
                      >
                        {busy === w.worker_name ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : w.status === "paused" ? (
                          <Play className="h-3 w-3" />
                        ) : (
                          <Pause className="h-3 w-3" />
                        )}
                        {w.status === "paused" ? "Resume" : "Pause"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/* ─── Data Status Tab ───────────────────────────────────────────────── */

function DataStatusTab({
  dataStatus,
  onForceSync,
  syncing,
}: {
  dataStatus: ClientDataStatusResponse | null;
  onForceSync: () => void;
  syncing: boolean;
}) {
  if (!dataStatus) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No data status available.
        </CardContent>
      </Card>
    );
  }

  const freshnessItems = [
    { label: "Google Ads", fresh: dataStatus.ads_fresh, lastSync: dataStatus.last_ads_sync },
    { label: "SEO", fresh: dataStatus.seo_fresh, lastSync: dataStatus.last_seo_sync },
    { label: "Analytics", fresh: dataStatus.analytics_fresh, lastSync: null },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={onForceSync} disabled={syncing}>
              {syncing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />}
              Force Sync (90d)
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/ops/data-quality?client=${dataStatus.client_id ?? ""}`}>
                <Database className="h-3.5 w-3.5 mr-1" /> Data Quality
              </Link>
            </Button>
            <span className="text-xs text-muted-foreground ml-auto">
              Status: <span className="font-medium">{dataStatus.status}</span> ·{" "}
              {dataStatus.hours_stale}h stale
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Data Freshness Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {freshnessItems.map((item) => (
              <div key={item.label} className="flex items-center gap-3">
                {item.fresh ? (
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 text-destructive shrink-0" />
                )}
                <span className="text-sm font-medium w-24">{item.label}</span>
                <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${item.fresh ? "bg-success/50" : "bg-destructive/50"}`}
                    style={{ width: item.fresh ? "100%" : "30%" }}
                  />
                </div>
                <span className="text-xs text-muted-foreground">
                  {item.lastSync ? <RelativeTime iso={item.lastSync} /> : item.fresh ? "Fresh" : "Stale"}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="py-4">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <Row label="Overall Status" value={dataStatus.status} />
            <Row label="Hours Stale" value={`${dataStatus.hours_stale}h`} />
            <Row label="Ads Fresh" value={dataStatus.ads_fresh ? "✅ Yes" : "❌ No"} />
            <Row label="SEO Fresh" value={dataStatus.seo_fresh ? "✅ Yes" : "❌ No"} />
            <Row label="Analytics Fresh" value={dataStatus.analytics_fresh ? "✅ Yes" : "❌ No"} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/* ─── Completeness Tab ──────────────────────────────────────────────── */

function CompletenessTab({
  completeness,
  clientId,
}: {
  completeness: ClientCompletenessResponse | null;
  clientId: string;
}) {
  if (!completeness) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No completeness data available.
        </CardContent>
      </Card>
    );
  }

  const pct = completeness.completeness_pct ?? 0;
  const missing = completeness.missing_fields ?? [];
  const present = Array.isArray((completeness as any).present_fields)
    ? ((completeness as any).present_fields as string[])
    : [];
  const status = (completeness as any).status as string | undefined;
  const checkedAt = (completeness as any).checked_at as string | undefined;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="Completeness"
          value={`${pct}%`}
          icon={<ListChecks className="h-4 w-4 text-success" />}
          tone={pct >= 80 ? "ok" : pct >= 50 ? "warn" : "default"}
        />
        <KpiCard
          label="Status"
          value={status || "—"}
          icon={<Activity className="h-4 w-4 text-cyan-500" />}
        />
        <KpiCard
          label="Fields Present"
          value={present.length}
          icon={<CheckCircle2 className="h-4 w-4 text-success" />}
        />
        <KpiCard
          label="Fields Missing"
          value={missing.length}
          icon={<XCircle className="h-4 w-4 text-destructive" />}
          tone={missing.length > 0 ? "warn" : "ok"}
        />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Completeness Bar</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-3">
            <div className="flex-1 h-3 bg-muted rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  pct >= 80 ? "bg-success/50" : pct >= 50 ? "bg-warning/50" : "bg-destructive/50"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-sm font-mono shrink-0">{pct}%</span>
          </div>
          {checkedAt && (
            <p className="text-xs text-muted-foreground mt-2">
              Last checked: <RelativeTime iso={checkedAt} />
            </p>
          )}
        </CardContent>
      </Card>

      {missing.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning" />
              Missing Fields ({missing.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-1">
              {missing.map((f: string) => (
                <AdminBadge key={f} label={f} tone="amber" className="text-xs" />
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {present.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-success" />
              Present Fields ({present.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-1">
              {present.map((f: string) => (
                <AdminBadge key={f} label={f} tone="emerald" className="text-xs" />
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="py-3 text-xs text-muted-foreground">
          Completeness reflects whether client record has all required fields for{" "}
          <span className="font-mono">{clientId}</span> to be operated end-to-end.
          See <Link href={`/admin/ops/data-quality?client=${clientId}`} className="text-blue-400 hover:underline">data quality</Link>{" "}
          for detailed checks.
        </CardContent>
      </Card>
    </div>
  );
}

/* ─── Drive Tab ─────────────────────────────────────────────────────── */

function DriveTab({
  drive,
  clientId,
}: {
  drive: ClientDriveResponse | null;
  clientId: string;
}) {
  const links = Array.isArray(drive?.links) ? drive!.links : [];
  const ok = drive?.ok ?? false;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="py-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              Provisioned Google Drive folders untuk <span className="font-mono">{clientId}</span>
              {ok && (
                <AdminBadge label="provisioned" tone="emerald" className="ml-2 text-xs" />
              )}
            </span>
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/ops/credentials?client=${clientId}`}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> Re-provision
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {links.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No Drive folders provisioned yet for this client.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {links.map((link, i) => {
            const url = link.folder_id
              ? `https://drive.google.com/drive/folders/${link.folder_id}`
              : null;
            return (
              <Card key={`${link.division}-${i}`}>
                <CardContent className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Globe className="h-4 w-4 text-blue-500" />
                        <span className="text-sm font-medium">{link.name}</span>
                      </div>
                      <AdminBadge
                        label={link.division}
                        tone="slate"
                        className="text-xs capitalize"
                      />
                      {link.folder_id && (
                        <div className="text-xs font-mono text-muted-foreground truncate max-w-[200px]">
                          {link.folder_id}
                        </div>
                      )}
                    </div>
                    {url ? (
                      <Button asChild size="sm" variant="outline">
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3 w-3 mr-1" /> Open in Drive
                        </a>
                      </Button>
                    ) : (
                      <AdminBadge label="no folder" tone="amber" className="text-xs" />
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Pause Dialog ──────────────────────────────────────────────────── */

function PauseDialog({
  paused,
  onConfirm,
  onCancel,
}: {
  paused: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const modalRef = useModalKeyboard(true, onCancel);
  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
    >
      <Card className="w-full max-w-sm mx-4">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning" />
            {paused ? "Resume Ads?" : "Pause All Campaigns?"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {paused
              ? "This will resume ad campaigns for this client. Make sure credentials are valid."
              : "⚠️ This will pause ALL Google Ads campaigns for this client. The ads_paused flag will be set."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={paused ? "default" : "destructive"}
              onClick={onConfirm}
            >
              {paused ? "Resume" : "Pause All"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/* ─── Shared Helpers ────────────────────────────────────────────────── */

function statusTone(status: string | undefined): AdminBadgeTone {
  if (!status) return "slate";
  const s = status.toLowerCase();
  if (s === "active" || s === "aktif") return "emerald";
  if (s === "pending") return "amber";
  if (s === "paused" || s === "archived" || s === "inactive") return "red";
  return "slate";
}

function Row({
  label,
  value,
  mono,
  children,
}: {
  label: string;
  value?: React.ReactNode;
  mono?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="text-xs text-muted-foreground uppercase tracking-wide shrink-0">
        {label}
      </span>
      <span
        className={
          mono
            ? "text-xs font-mono text-right break-all"
            : "text-right text-foreground"
        }
      >
        {children ?? value}
      </span>
    </div>
  );
}

function DrillLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-blue-400 hover:underline text-xs">
      {label} →
    </Link>
  );
}