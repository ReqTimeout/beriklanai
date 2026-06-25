import { MonitorCheck, Files, BarChart3, Play } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { AdminTable } from "@/components/admin/admin-table";
import { EmptyState } from "@/components/admin/empty-state";
import { RelativeTime } from "@/components/admin/relative-time";
import { requireAdmin } from "@/lib/auth/guards";
import { getLpAuditSummary, getLpAuditPages, getLpAuditPipeline } from "@/lib/api/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "LP Audit" };

export default async function LpAuditPage() {
  await requireAdmin();
  const [summary, pagesRes, pipelineRes] = await Promise.all([
    getLpAuditSummary(),
    getLpAuditPages(),
    getLpAuditPipeline(),
  ]);

  const pages = Array.isArray((pagesRes as any)?.rows) ? (pagesRes as any).rows : [];
  const pipeline = Array.isArray((pipelineRes as any)?.items) ? (pipelineRes as any).items : [];

  const pageRows: React.ReactNode[][] = pages.map((p: any) => [
    <span key="u" className="font-mono text-xs truncate max-w-[200px]">{p.url ?? p.page_url ?? "—"}</span>,
    <AdminBadge
      key="s"
      tone={p.severity === "CRITICAL" || p.severity === "failed" ? "red" : p.severity === "WARNING" ? "amber" : "emerald"}
      label={p.severity ?? "pending"}
    />,
    <span key="sc" className="text-xs font-mono">{p.performance_score ?? p.bounce_pct != null ? `${p.bounce_pct}%` : "—"}</span>,
    <span key="d" className="text-xs text-muted-foreground"><RelativeTime iso={p.checked_at ?? p.audit_date} /></span>,
  ]);

  const lpStatus = ((summary as any)?.failed ?? 0) > 0
    ? `🔴 ${(summary as any).failed} LP gagal audit · perlu fix`
    : pages.length > 0
      ? `🟢 ${pages.length} LP audited · ${(summary as any)?.passed ?? 0} passed`
      : `Belum ada audit. Run Audit yuk!`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <MonitorCheck size={14} />
            <span>Operations</span>
            <span className="text-border">/</span>
            <span>LP Audit</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Landing Page Audit
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{lpStatus}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{pages.length} pages</Badge>
          <Button size="sm" variant="outline">
            <Play className="size-3.5 mr-1" />
            Run Audit
          </Button>
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara audit landing page"
        steps={[
          {
            emoji: "1",
            title: "Cek KPI di atas (Passed/Failed/Pending)",
            description: "Failed count > 0 = ada LP yang perlu fix. Biasanya bounce tinggi atau load time lambat.",
          },
          {
            emoji: "2",
            title: "Klik 'Run Audit' untuk scan semua LP",
            description: "Backend akan cek performance, mobile-friendly, SEO on-page, dan best practices. Hasil muncul di table.",
          },
          {
            emoji: "3",
            title: "Sort/filter table untuk fokus ke Failed",
            description: "Klik column header untuk sort. Filter 'failed' untuk lihat LP yang perlu immediate action.",
          },
          {
            emoji: "4",
            title: "Klik row → lihat detail audit",
            description: "Detail berisi: load time, bounce rate, conversion rate, SEO issues, mobile issues. Tiap issue punya recommended fix.",
          },
        ]}
        tips={[
          "LP audit biasanya dijalankan weekly. Cek schedule di Schedules page.",
          "Score < 50 = critical, perlu re-design. Score 50-70 = perlu optimasi. Score > 80 = good.",
          "Hasil audit bisa di-push ke Strategy Brain untuk auto-create optimization tasks.",
        ]}
      />

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: "Total Pages", value: (summary as any).total_pages ?? pages.length },
            { label: "Passed", value: (summary as any).passed ?? 0, tone: "emerald" as const },
            { label: "Failed", value: (summary as any).failed ?? 0, tone: "red" as const },
            { label: "Pending", value: (summary as any).pending ?? 0, tone: "amber" as const },
          ].map((k) => (
            <Card key={k.label}>
              <CardContent className="p-4 text-center">
                <p className="text-2xl font-bold">{String(k.value)}</p>
                <p className="text-xs text-muted-foreground">{k.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Files className="size-4" />
            Audited Pages
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pageRows.length === 0 ? (
            <EmptyState
              icon={<MonitorCheck className="size-10" />}
              title="No audit yet"
              description="LP audit belum dijalankan. Klik Run Audit untuk memulai."
            />
          ) : (
            <div className="overflow-x-auto">
            <AdminTable
              headers={["URL", "Status", "Score", "Checked"]}
              rows={pageRows}
              searchKeys={[0]}
              pageSize={10}
            />
            </div>
          )}
        </CardContent>
      </Card>

      {pipeline.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <BarChart3 className="size-4" />
              Pipeline
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-sm">
              {pipeline.map((p: any, i: number) => (
                <div key={i} className="flex items-center justify-between py-1 border-b last:border-0">
                  <span className="text-xs truncate max-w-[200px]">{p.page_url ?? "—"}</span>
                  <AdminBadge
                    tone={p.stage === "done" ? "emerald" : p.stage === "executing" ? "blue" : p.stage === "created" ? "amber" : "slate"}
                    label={p.stage ?? "audit"}
                  />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
