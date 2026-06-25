import {
  Plug,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  KeyRound,
  RefreshCw,
  ExternalLink,
} from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import type { BreadcrumbItem } from "@/components/admin/breadcrumbs";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/admin/empty-state";
import { RelativeTime } from "@/components/admin/relative-time";
import { OAuthReAuthDialog } from "@/components/admin/oauth-reauth-dialog";
import { requireAdmin } from "@/lib/auth/guards";
import { getIntegrations } from "@/lib/api/admin";
import type { IntegrationCredential } from "@/lib/api/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Integrations & OAuth" };

const SERVICE_META: Record<
  string,
  { name: string; tone: "red" | "amber" | "blue" | "violet" | "cyan" | "emerald"; description: string }
> = {
  google_ads: {
    name: "Google Ads",
    tone: "red",
    description: "Search, Display, Performance Max",
  },
  ga4: { name: "GA4", tone: "amber", description: "Google Analytics 4" },
  gsc: { name: "GSC", tone: "blue", description: "Google Search Console" },
  meta_ads: {
    name: "Meta Ads",
    tone: "cyan",
    description: "Facebook & Instagram",
  },
  drive: {
    name: "Google Drive",
    tone: "violet",
    description: "Folder & file storage",
  },
  sheets: {
    name: "Google Sheets",
    tone: "emerald",
    description: "Spreadsheet reports",
  },
  whatsapp: {
    name: "WhatsApp",
    tone: "emerald",
    description: "WA Business API",
  },
};

function getMeta(svc: string) {
  return SERVICE_META[svc] ?? { name: svc, tone: "slate", description: "Integration" };
}

function statusTone(status?: string): "emerald" | "amber" | "rose" | "slate" {
  switch (status) {
    case "connected":
      return "emerald";
    case "expiring":
      return "amber";
    case "expired":
    case "error":
      return "rose";
    default:
      return "slate";
  }
}

export default async function IntegrationsPage() {
  await requireAdmin();
  const data = await getIntegrations();

  const creds = data?.credentials ?? [];
  const total = data?.total ?? creds.length;
  const connected = data?.connected ?? 0;
  const expiring = data?.expiring ?? 0;
  const expired = data?.expired ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Integrations & OAuth"
        description="Self-service re-auth for Google Ads, GA4, GSC, Meta, Drive, Sheets tokens. No need to call an engineer."
        breadcrumbs={[{ label: "Dashboard", href: "/admin/dashboard" }, { label: "Ops", href: "/admin/ops" }, { label: "Integrations" }]}
        actions={
          <AdminBadge
            tone="violet"
            label="Self-service"
            icon={<KeyRound className="size-3" />}
          />
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage integrations"
        steps={[
          {
            emoji: "1",
            title: "Lihat KPI: total, connected, expired, failed",
            description: "KPI di atas nunjukin health semua integrations. 'Failed' biasanya = perlu re-auth.",
          },
          {
            emoji: "2",
            title: "Filter by client atau service",
            description: "Pakai filter untuk fokus. Misal filter 'Meta' untuk lihat semua Meta integrations.",
          },
          {
            emoji: "3",
            title: "Klik 'Re-authenticate' untuk expired",
            description: "OAuth expired = klik tombol dan ikuti flow OAuth. Butuh access ke akun Google/Meta.",
          },
          {
            emoji: "4",
            title: "Gunakan 'Test Connection' setelah re-auth",
            description: "Selalu test setelah re-auth. Kalau failed, cek permission OAuth scope di akun lo.",
          },
        ]}
        tips={[
          "Self-service re-auth = no need call engineer. Lo bisa handle sendiri.",
          "Integration 'failed' bukan berarti down. Biasanya permission issue. Re-test connection.",
          "OAuth tokens biasanya expire 7-14 hari. Set reminder untuk re-auth rutin.",
        ]}
      />

      {/* Hero KPI */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="Total Integrations"
          value={total}
          icon={<Plug className="size-5" />}
          sub={`${connected} connected`}
          hint="Semua client × semua service"
          tone="neutral"
        />
        <HeroKpi
          label="Connected"
          value={connected}
          icon={<CheckCircle2 className="size-5" />}
          sub="Token valid"
          hint="Siap dipakai"
          tone="ok"
        />
        <HeroKpi
          label="Expiring Soon"
          value={expiring}
          icon={<AlertTriangle className="size-5" />}
          sub="< 7 hari"
          hint="Perlu re-auth preventif"
          tone={expiring > 0 ? "warn" : "neutral"}
        />
        <HeroKpi
          label="Expired / Error"
          value={expired}
          icon={<XCircle className="size-5" />}
          sub="Token mati"
          hint="Re-auth required — ads may go down"
          tone={expired > 0 ? "bad" : "neutral"}
        />
      </div>

      {/* Credentials list */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">
                Status per Service
              </CardTitle>
              <CardDescription className="mt-0.5">
                {creds.length} credential terdaftar
              </CardDescription>
            </div>
            <RefreshCw className="text-muted-foreground size-4" />
          </div>
        </CardHeader>
        <CardContent>
          {creds.length === 0 ? (
            <EmptyState
              icon={<Plug className="size-10" />}
              title="No integrations yet"
              description="Add a client with Google Ads / Meta to get started. See /admin/clients."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5 text-left font-medium">
                      Service
                    </th>
                    <th className="px-3 py-2.5 text-left font-medium">
                      Client
                    </th>
                    <th className="px-3 py-2.5 text-left font-medium">
                      Status
                    </th>
                    <th className="px-3 py-2.5 text-left font-medium">
                      Account
                    </th>
                    <th className="px-3 py-2.5 text-left font-medium">
                      Last Check
                    </th>
                    <th className="px-3 py-2.5 text-right font-medium">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {creds.map((c, i) => {
                    const meta = getMeta(c.service ?? "");
                    const tone = statusTone(c.status);
                    return (
                      <tr
                        key={i}
                        className="border-b border-border/40 transition-colors last:border-0 hover:bg-muted/40"
                      >
                        <td className="px-4 py-3">
                          <div>
                            <p className="font-medium">{meta.name}</p>
                            <p className="text-muted-foreground text-xs">
                              {meta.description}
                            </p>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-sm">{c.client_name ?? c.client_id ?? "—"}</p>
                        </td>
                        <td className="px-3 py-3">
                          <AdminBadge tone={tone} label={c.status ?? "unknown"} />
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-muted-foreground font-mono text-xs">
                            {c.email ?? c.scope ?? "—"}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          {c.last_checked_at ? (
                            <RelativeTime iso={c.last_checked_at} />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <OAuthReAuthDialog
                            service={c.service ?? ""}
                            clientName={c.client_name ?? c.client_id}
                          />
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

      {/* How-to */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">
            Cara Re-Authenticate
          </CardTitle>
          <CardDescription className="mt-0.5">
            Token Google expired tiap ~1 jam (refresh token) sampai ~7 hari
            (access token). Re-auth kalau status Expired.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="text-muted-foreground space-y-2 text-sm leading-relaxed">
            <li>
              <span className="text-foreground font-medium">1.</span> Klik tombol
              "Re-auth" di service yang expired
            </li>
            <li>
              <span className="text-foreground font-medium">2.</span> Login ke
              akun Google / Meta yang punya akses ke akun iklan / sheet client
            </li>
            <li>
              <span className="text-foreground font-medium">3.</span> Copy
              authorization code yang muncul
            </li>
            <li>
              <span className="text-foreground font-medium">4.</span> Paste di
              modal konfirmasi → sistem akan auto-exchange & simpan token baru
            </li>
            <li>
              <span className="text-foreground font-medium">5.</span> Worker
              patrol akan otomatis pakai token baru di siklus berikutnya
              (max 30 menit)
            </li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
// ReAuthButton removed — replaced by OAuthReAuthDialog (real OAuth wizard)