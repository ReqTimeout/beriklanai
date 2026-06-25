"use client";

import { Fragment, useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge, KpiCard, PageHeader, QuotaBar, type AdminBadgeTone } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OAuthReAuthDialog } from "@/components/admin/oauth-reauth-dialog";
import {
  Key,
  KeyRound,
  ShieldCheck,
  ShieldAlert,
  Activity,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Plug,
  Loader2,
  Wifi,
  WifiOff,
  Zap,
  RotateCw,
} from "lucide-react";
import type {
  CredentialRow,
  CredentialHealthCheck,
  CredentialStatusRow,
  CredentialsSummary,
} from "@/lib/api/types";
import { RelativeTime } from "@/components/admin";
import { testCredentialConnection, testAllCredentials, getCredentialQuota, refreshCredential } from "@/lib/api/admin";

interface CredentialsShellProps {
  credentials: CredentialRow[];
  healthChecks: CredentialHealthCheck[];
  credentialStatus: CredentialStatusRow[];
  summary: CredentialsSummary;
  timestamp: string;
  initialClientId: string;
  initialPlatform: string;
  initialStatus: string;
  initialLimit: number;
}

function ClientRelativeTime({ iso }: { iso: string | null | undefined }) {
  return <RelativeTime iso={iso} />;
}

const PLATFORM_TONE: Record<string, AdminBadgeTone> = {
  google_ads: "blue",
  ga4: "amber",
  gsc: "emerald",
  meta_ads: "violet",
  telegram: "cyan",
  openrouter: "purple",
  groq: "rose",
  google_service_account: "blue",
};

const OAUTH_PLATFORMS = new Set(["google_ads", "ga4", "gsc", "meta_ads", "drive", "sheets"]);

function PlatformBadge({ platform }: { platform: string }) {
  return (
    <AdminBadge
      label={platform}
      tone={PLATFORM_TONE[platform] ?? "slate"}
      className="text-xs font-mono"
    />
  );
}

function StatusBadge({ isValid }: { isValid: number }) {
  if (isValid === 1) {
    return (
      <AdminBadge
        label="Valid"
        tone="emerald"
        icon={<CheckCircle2 className="h-3 w-3" />}
        className="text-xs"
      />
    );
  }
  return (
    <AdminBadge
      label="Invalid"
      tone="red"
      icon={<XCircle className="h-3 w-3" />}
      className="text-xs"
    />
  );
}

export function CredentialsShell({
  credentials,
  healthChecks,
  credentialStatus,
  summary,
  timestamp,
  initialClientId,
  initialPlatform,
  initialStatus,
  initialLimit,
}: CredentialsShellProps) {
  const router = useRouter();
  const [clientId, setClientId] = useState(initialClientId);
  const [platform, setPlatform] = useState(initialPlatform);
  const [status, setStatus] = useState(initialStatus);
  const [tab, setTab] = useState<"credentials" | "health" | "status">("credentials");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [testingId, setTestingId] = useState<number | null>(null);
  const [testResults, setTestResults] = useState<Record<number, { ok: boolean; message: string }>>({});
  const [bulkTesting, setBulkTesting] = useState(false);
  const [bulkTestProgress, setBulkTestProgress] = useState({ tested: 0, total: 0 });
  const [isPending, startTransition] = useTransition();
  const [testingAll, setTestingAll] = useState(false);
  const [quotaData, setQuotaData] = useState<any[]>([]);
  const [refreshingId, setRefreshingId] = useState<number | null>(null);

  useEffect(() => {
    async function loadQuota() {
      try {
        const result = await getCredentialQuota();
        if (Array.isArray(result)) {
          setQuotaData(result);
        }
      } catch (err) {
        console.error("Failed to load quota data:", err);
      }
    }
    loadQuota();
  }, []);

  function applyFilters() {
    const params = new URLSearchParams();
    if (clientId) params.set("client_id", clientId);
    if (platform) params.set("platform", platform);
    if (status) params.set("status", status);
    params.set("limit", String(initialLimit));
    router.push(`/admin/ops/credentials?${params.toString()}`);
  }

  function clearFilters() {
    setClientId("");
    setPlatform("");
    setStatus("");
    router.push(`/admin/ops/credentials?limit=${initialLimit}`);
  }

  function toggleExpand(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleTestConnection(credentialId: number, platform: string) {
    setTestingId(credentialId);
    try {
      const result = await testCredentialConnection(platform);
      setTestResults((prev) => ({
        ...prev,
        [credentialId]: {
          ok: result?.ok ?? false,
          message: result?.message ?? result?.error ?? "Unknown result",
        },
      }));
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [credentialId]: { ok: false, message: "Test failed" },
      }));
    }
    setTestingId(null);
  }

  async function handleTestAll() {
    setTestingAll(true);
    try {
      await testAllCredentials();
      startTransition(() => router.refresh());
    } catch (err) {
      console.error("Test all failed:", err);
    } finally {
      setTestingAll(false);
    }
  }

  async function handleRefresh(credentialId: number) {
    setRefreshingId(credentialId);
    try {
      await refreshCredential(String(credentialId));
      startTransition(() => router.refresh());
    } catch (err) {
      console.error("Refresh failed:", err);
    } finally {
      setRefreshingId(null);
    }
  }

  const platformOptions = Array.from(
    new Set([
      ...Object.keys(summary.by_platform || {}),
      ...credentials.map((c) => c.platform).filter(Boolean),
    ])
  ).sort();

  const tabs: Array<{ k: "credentials" | "health" | "status"; label: string; count: number }> = [
    { k: "credentials", label: "Credentials", count: credentials.length },
    { k: "health", label: "Health Checks", count: healthChecks.length },
    { k: "status", label: "Global Status", count: credentialStatus.length },
  ];

  const credStatus = (summary.credential_invalid ?? 0) > 0
    ? `🔴 ${summary.credential_invalid} credential invalid · perlu refresh`
    : `🟢 ${summary.credential_total} credentials · ${summary.credential_valid} valid`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Key className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Credentials</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Credentials & API Keys
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{credStatus}</p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard
          label="Total Credentials"
          value={summary.credential_total}
          icon={<KeyRound className="h-3.5 w-3.5" />}
          tone="default"
        />
        <KpiCard
          label="Valid"
          value={`${summary.credential_valid} (${summary.credential_valid_pct}%)`}
          icon={<ShieldCheck className="h-3.5 w-3.5" />}
          tone={summary.credential_valid_pct >= 80 ? "ok" : summary.credential_valid_pct >= 50 ? "warn" : "bad"}
        />
        <KpiCard
          label="Invalid"
          value={summary.credential_invalid}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
          tone={summary.credential_invalid === 0 ? "ok" : "bad"}
        />
        <KpiCard
          label="Status Health"
          value={`${summary.status_all_valid ? "100%" : `${summary.status_total - summary.status_invalid.length}/${summary.status_total}`}`}
          icon={<Activity className="h-3.5 w-3.5" />}
          tone={summary.status_all_valid ? "ok" : summary.status_invalid.length >= 3 ? "bad" : "warn"}
        />
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs uppercase tracking-wide text-muted-foreground">Client ID</label>
            <Input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="e.g. client_1774638038094"
              className="h-8 w-64 text-xs font-mono"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs uppercase tracking-wide text-muted-foreground">Platform</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">All platforms</option>
              {platformOptions.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs uppercase tracking-wide text-muted-foreground">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">All</option>
              <option value="valid">Valid only</option>
              <option value="invalid">Invalid only</option>
            </select>
          </div>
          <Button size="sm" onClick={applyFilters} className="h-8">
            Apply
          </Button>
          <Button size="sm" variant="outline" onClick={clearFilters} className="h-8">
            Clear
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            onClick={async () => {
              const invalid = credentials.filter(c => !c.is_valid);
              if (invalid.length === 0) return;
              setBulkTesting(true);
              setBulkTestProgress({ tested: 0, total: invalid.length });
              for (const c of invalid) {
                await handleTestConnection(c.id, c.platform);
                setBulkTestProgress(prev => ({ ...prev, tested: prev.tested + 1 }));
              }
              setBulkTesting(false);
            }}
            disabled={bulkTesting || !credentials.some(c => !c.is_valid)}
          >
            {bulkTesting
              ? `Testing ${bulkTestProgress.tested}/${bulkTestProgress.total}...`
              : "Test All Invalid"}
          </Button>
          <Button
            size="sm"
            variant="default"
            className="h-8"
            onClick={handleTestAll}
            disabled={testingAll}
          >
            {testingAll ? (
              <>
                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                Testing All...
              </>
            ) : (
              <>
                <Zap className="h-3 w-3 mr-1" />
                Test All Connections
              </>
            )}
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => router.refresh()}>
            <RefreshCw className="h-3 w-3 mr-1" />
            Refresh
          </Button>
          <div className="ml-auto text-xs text-muted-foreground">
            {summary.unique_clients} clients · {summary.credential_with_own_token} with own token
          </div>
        </CardContent>
      </Card>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage credentials"
        steps={[
          {
            emoji: "1",
            title: "Cek status 'Invalid' dulu",
            description: "Credential invalid biasanya = OAuth expired atau token revoked. Klik 'Re-authenticate' untuk refresh.",
          },
          {
            emoji: "2",
            title: "Gunakan 'Test All Invalid' untuk bulk check",
            description: "Hemat waktu. Sistem akan test semua invalid credentials satu per satu dan report hasilnya.",
          },
          {
            emoji: "3",
            title: "Filter by client/platform/status",
            description: "Pakai filter di atas untuk fokus. Misal: filter 'Google Ads' + 'Invalid' untuk lihat semua OAuth Google Ads yang perlu refresh.",
          },
          {
            emoji: "4",
            title: "Quota bar nunjukin usage",
            description: "Kalau quota >80%, kurangi API call frequency. Lihat Settings page untuk adjust schedule.",
          },
        ]}
        tips={[
          "OAuth Google Ads perlu refresh setiap ~7 hari. Set reminder di kalender.",
          "Quota tinggi biasanya karena ada worker yang loop terus. Cek Workers page.",
          "Credential 'valid' tapi ada di 'status_invalid' = ada error runtime. Re-test connection.",
        ]}
      />

      {/* Status alerts */}
      {summary.status_invalid.length > 0 && (
        <Card className="ring-amber-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-warning dark:text-warning/80">
              <AlertTriangle className="h-4 w-4" />
              {summary.status_invalid.length} global credential(s) need attention
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            {summary.status_invalid.map((s) => (
              <div key={s.key} className="flex items-start justify-between gap-3 rounded-md border border-warning/20 bg-warning/5 p-2">
                <div className="flex-1">
                  <span className="font-mono font-semibold">{s.credential_name}</span>
                  {s.error && (
                    <p className="text-muted-foreground">{s.error}</p>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  <ClientRelativeTime iso={s.checked_at} />
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Tab switcher */}
      <div role="tablist" aria-label="Credential sections" className="flex gap-1 border-b">
        {tabs.map((t) => (
          <button
            key={t.k}
            role="tab"
            aria-selected={tab === t.k}
            onClick={() => setTab(t.k)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
              e.preventDefault();
              const idx = tabs.findIndex((x) => x.k === tab);
              let next = idx;
              if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
              else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = tabs.length - 1;
              setTab(tabs[next].k);
            }}
            className={`px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === t.k
                ? "border-b-2 border-foreground text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
            <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Credentials tab */}
      {tab === "credentials" && (
        <Card>
          <CardContent className="p-0">
            {credentials.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                No credentials match the current filter.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Client</th>
                    <th className="px-3 py-2 text-left">Platform</th>
                    <th className="px-3 py-2 text-left">Account</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Own Token</th>
                    <th className="px-3 py-2 text-left">Last Checked</th>
                    <th className="px-3 py-2 text-left">Last Error</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {credentials.map((c) => {
                    const key = `cred-${c.id}`;
                    const isOpen = expanded.has(key);
                    const testResult = testResults[c.id];
                    const isTesting = testingId === c.id;
                    const isOAuth = OAUTH_PLATFORMS.has(c.platform);
                    const quota = quotaData.find((q: any) => q.id === c.id || q.credential_id === c.id);

                    return (
                      <Fragment key={key}>
                        <tr
                          className="border-b hover:bg-muted/30 cursor-pointer"
                          onClick={() => toggleExpand(key)}
                        >
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1">
                              {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                              <div>
                                <div className="text-xs font-medium">{c.client_name || c.client_id}</div>
                                {c.client_name && (
                                  <div className="text-xs text-muted-foreground font-mono">{c.client_id}</div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2"><PlatformBadge platform={c.platform} /></td>
                          <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                            {c.account_id || "—"}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <StatusBadge isValid={c.is_valid} />
                              {testResult && (
                                <AdminBadge
                                  label={testResult.ok ? "Tested OK" : "Test Failed"}
                                  tone={testResult.ok ? "emerald" : "red"}
                                  className="text-xs"
                                />
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-xs">
                            {c.has_own_token === 1 ? (
                              <AdminBadge label="Yes" tone="blue" className="text-xs" />
                            ) : (
                              <span className="text-muted-foreground">Inherited</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            <ClientRelativeTime iso={c.last_checked_at} />
                          </td>
                          <td className="px-3 py-2 max-w-xs truncate text-xs text-destructive dark:text-destructive/80" title={c.last_error || ""}>
                            {c.last_error || "—"}
                          </td>
                          <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-xs"
                                onClick={() => handleTestConnection(c.id, c.platform)}
                                disabled={isTesting}
                                title="Test connection"
                              >
                                {isTesting ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plug className="h-3 w-3" />
                                )}
                                <span className="hidden sm:inline ml-1">Test</span>
                              </Button>
                              {isOAuth && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-xs"
                                  onClick={() => handleRefresh(c.id)}
                                  disabled={refreshingId === c.id}
                                  title="Refresh OAuth token"
                                >
                                  {refreshingId === c.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <RotateCw className="h-3 w-3" />
                                  )}
                                  <span className="hidden sm:inline ml-1">Refresh</span>
                                </Button>
                              )}
                              {isOAuth && (
                                <OAuthReAuthDialog
                                  service={c.platform}
                                  clientName={c.client_name || c.client_id}
                                  onSuccess={() => router.refresh()}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="border-b bg-muted/20">
                            <td colSpan={8} className="px-3 py-2 text-xs">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                <div>
                                  <span className="text-xs text-muted-foreground uppercase">Client ID</span>
                                  <div className="font-mono">{c.client_id}</div>
                                </div>
                                <div>
                                  <span className="text-xs text-muted-foreground uppercase">Platform</span>
                                  <div>{c.platform}</div>
                                </div>
                                <div>
                                  <span className="text-xs text-muted-foreground uppercase">Has Secret</span>
                                  <div>{c.has_secret === 1 ? "Yes" : "No"}</div>
                                </div>
                                <div>
                                  <span className="text-xs text-muted-foreground uppercase">Last Data</span>
                                  <div><ClientRelativeTime iso={c.last_data_at} /></div>
                                </div>
                              </div>
                              {c.notes && (
                                <div className="mt-2">
                                  <span className="font-semibold">Notes: </span>
                                  <span className="text-muted-foreground">{c.notes}</span>
                                </div>
                              )}
                              {c.google_email && (
                                <div className="mt-1">
                                  <span className="font-semibold">Email: </span>
                                  <span className="font-mono text-muted-foreground">{c.google_email}</span>
                                </div>
                              )}
                              {testResult && (
                                <div className={`mt-2 p-2 rounded text-xs ${testResult.ok ? "bg-success/5 dark:bg-success/20 text-success dark:text-success/80" : "bg-destructive/5 dark:bg-destructive/20 text-destructive dark:text-destructive/80"}`}>
                                  Test result: {testResult.message}
                                </div>
                              )}
                              {quota && (
                                <div className="mt-2">
                                  <QuotaBar
                                    used={quota.used ?? 0}
                                    total={quota.limit ?? quota.total ?? 0}
                                    label={`API Quota (${c.platform})`}
                                    className="mt-1"
                                  />
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Health Checks tab */}
      {tab === "health" && (
        <Card>
          <CardContent className="p-0">
            {healthChecks.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                No health checks recorded yet.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Platform</th>
                    <th className="px-3 py-2 text-left">Scope</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Response (ms)</th>
                    <th className="px-3 py-2 text-left">Checked</th>
                    <th className="px-3 py-2 text-left">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {healthChecks.map((h) => (
                    <tr key={`chk-${h.id}`} className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2"><PlatformBadge platform={h.platform} /></td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{h.scope || "—"}</td>
                      <td className="px-3 py-2"><StatusBadge isValid={h.is_valid} /></td>
                      <td className="px-3 py-2 font-mono text-xs">{h.response_ms ?? "—"}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        <ClientRelativeTime iso={h.checked_at} />
                      </td>
                      <td className="px-3 py-2 max-w-xs truncate text-xs text-destructive dark:text-destructive/80" title={h.error_message || ""}>
                        {h.error_message || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Global Status tab */}
      {tab === "status" && (
        <Card>
          <CardContent className="p-0">
            {credentialStatus.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                No global credential status entries.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Key</th>
                    <th className="px-3 py-2 text-left">Credential Name</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Last Checked</th>
                    <th className="px-3 py-2 text-left">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {credentialStatus.map((s) => (
                    <tr key={`status-${s.key}`} className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2 font-mono text-xs">{s.key}</td>
                      <td className="px-3 py-2 text-xs font-medium">{s.credential_name}</td>
                      <td className="px-3 py-2"><StatusBadge isValid={s.is_valid} /></td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        <ClientRelativeTime iso={s.checked_at} />
                      </td>
                      <td className="px-3 py-2 max-w-md truncate text-xs text-destructive dark:text-destructive/80" title={s.error || ""}>
                        {s.error || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Per-platform summary */}
      {Object.keys(summary.by_platform).length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Per-Platform Breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {Object.entries(summary.by_platform)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([p, c]) => {
                  const pct = c.total > 0 ? Math.round((c.valid / c.total) * 100) : 0;
                  return (
                    <div key={p} className="rounded-md border bg-muted/20 p-2">
                      <div className="flex items-center justify-between">
                        <PlatformBadge platform={p} />
                        <span className="text-xs text-muted-foreground">
                          {c.valid}/{c.total} valid
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className={`h-full rounded-full ${pct >= 80 ? "bg-success/50" : pct >= 50 ? "bg-warning/50" : "bg-destructive/50"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground text-right">{pct}%</div>
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="text-right text-xs text-muted-foreground">
        <RefreshCw className="mr-1 inline h-3 w-3" />
        Data source: <code className="font-mono">/api/admin/credentials/rich</code>
      </div>
    </div>
  );
}
