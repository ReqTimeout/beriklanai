import { BrainCircuit, Database, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { EmptyState } from "@/components/admin/empty-state";
import { requireAdmin } from "@/lib/auth/guards";
import { getRagStatus } from "@/lib/api/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "RAG Management" };

export default async function RagPage() {
  await requireAdmin();
  const ragRes = await getRagStatus();
  const rag = ragRes as any;

  const pipelines = Array.isArray(rag?.pipelines) ? rag.pipelines : Array.isArray(rag?.indexes) ? rag.indexes : [];
  const memoryCount = rag?.memory_count ?? rag?.total_memories ?? 0;
  const lastSync = rag?.last_sync ?? rag?.last_indexed_at ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="RAG Management"
        description="Retrieval-Augmented Generation — memory indexing, pipeline status, knowledge base."
        breadcrumbs={[{ label: "System", href: "/admin/system" }, { label: "RAG" }]}
        actions={
          <>
            <Badge variant="outline">{memoryCount} memories</Badge>
            <Button size="sm" variant="outline">
              <RefreshCw className="size-3.5 mr-1" />
              Reindex
            </Button>
          </>
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage RAG knowledge base"
        steps={[
          {
            emoji: "1",
            title: "Cek 'Index Status' di KPI",
            description: "Status 'Ready' = RAG bisa digunakan. 'Error' = indexer gagal. Cek Worker page untuk diagnosa.",
          },
          {
            emoji: "2",
            title: "Lihat 'Memory Count' untuk size",
            description: "Total memori yang sudah ter-index. Bertambah setiap kali cron reindex jalan.",
          },
          {
            emoji: "3",
            title: "Klik 'Reindex' untuk force update",
            description: "Biasanya reindex dilakukan weekly oleh cron. Manual reindex = butuh 5-10 menit untuk 10K+ memories.",
          },
          {
            emoji: "4",
            title: "Monitor 'Pipeline' status",
            description: "Pipeline = source data yang di-index (conversations, docs, etc). Failed pipeline = ada data source yang down.",
          },
        ]}
        tips={[
          "RAG adalah foundation Brain. Kalau RAG down, jawaban Brain akan stale atau tidak akurat.",
          "Reindex biasanya dijalankan weekly oleh cron 'memory-indexer'. Cek Schedules page.",
          "Pertanyaan Brain yang spesifik per client = ambil dari memory RAG. Semakin banyak memory = semakin pintar Brain.",
        ]}
      />

      {rag ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Memory Count</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-bold">{String(memoryCount)}</p>
              {lastSync && <p className="text-xs text-muted-foreground mt-1">Last sync: {lastSync}</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Index Status</CardTitle>
            </CardHeader>
            <CardContent>
              <AdminBadge
                tone={rag?.status === "ready" || rag?.healthy ? "emerald" : rag?.status === "error" || rag?.status === "failed" ? "red" : "amber"}
                label={rag?.status ?? rag?.healthy ? "Ready" : "Unknown"}
              />
              {rag?.error && <p className="text-xs text-destructive mt-1">{rag.error}</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Pipeline</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm">{rag?.pipeline_status ?? rag?.indexer_status ?? "—"}</p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <EmptyState
          icon={<BrainCircuit className="size-10" />}
          title="RAG system not active yet"
          description="Indexer cron harus jalan untuk mengisi knowledge base."
        />
      )}

      {pipelines.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Database className="size-4" />
              Indexes / Pipelines
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              {pipelines.map((p: any, i: number) => (
                <div key={i} className="flex items-center justify-between border-b pb-2">
                  <span>{p.name ?? p.index_name ?? p.source ?? `Pipeline ${i + 1}`}</span>
                  <AdminBadge
                    tone={p.status === "completed" || p.status === "ready" ? "emerald" : p.status === "running" ? "amber" : p.status === "error" || p.status === "failed" ? "red" : "slate"}
                    label={p.status ?? "unknown"}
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
