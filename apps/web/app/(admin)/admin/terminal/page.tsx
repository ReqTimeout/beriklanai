import { Terminal, History, Send, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { EmptyState } from "@/components/admin/empty-state";
import { RelativeTime } from "@/components/admin/relative-time";
import { requireAdmin } from "@/lib/auth/guards";
import { getChatHistory } from "@/lib/api/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "Terminal" };

export default async function TerminalPage() {
  await requireAdmin();
  const historyRes = await getChatHistory();
  const history = Array.isArray(historyRes) ? historyRes : Array.isArray((historyRes as any)?.history) ? (historyRes as any).history : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Chat Terminal"
        description="Direct command interface to AI — send commands and view interaction history."
        breadcrumbs={[{ label: "Dashboard", href: "/admin/dashboard" }, { label: "Terminal" }]}
        actions={
          <>
            <Badge variant="outline">{history.length} commands</Badge>
            <Button size="sm" variant="outline" disabled>
              <Trash2 className="size-3.5 mr-1" />
              Clear
            </Button>
          </>
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Chat Terminal"
        steps={[
          {
            emoji: "1",
            title: "Pilih command atau ketik sendiri",
            description: "Gunakan command yang sudah ada di history, atau ketik perintah baru. Contoh: 'cek status client'.",
          },
          {
            emoji: "2",
            title: "Klik 'Send' untuk eksekusi",
            description: "AI akan proses command dan tampilkan response di history. Response biasanya 5-10 detik.",
          },
          {
            emoji: "3",
            title: "Lihat history untuk audit",
            description: "Semua command dan response tersimpan. Bisa di-scroll ke atas untuk lihat history lama.",
          },
        ]}
        tips={[
          "Command bersifat case-insensitive. 'Status' = 'status' = 'STATUS'.",
          "Untuk command yang kompleks, pakai natural language: 'kenapa ads Best Property tinggi?'",
          "Riwayat command otomatis di-archive setelah 30 hari. Export manual kalau perlu long-term storage.",
        ]}
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Terminal className="size-4" />
            Command Input
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <input
              readOnly
              placeholder="Ketik perintah di sini..."
              className="flex-1 h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
            />
            <Button size="sm" disabled>
              <Send className="size-3.5 mr-1" />
              Send
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            Terminal commands: check status, trigger actions, query data.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <History className="size-4" />
            Command History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <EmptyState
              icon={<Terminal className="size-10" />}
              title="No commands yet"
              description="Send commands through the terminal to see history."
            />
          ) : (
            <div className="space-y-2 text-sm font-mono">
              {history.map((h: any, i: number) => (
                <div key={h.id ?? i} className="border rounded-md p-3">
                  <div className="flex items-start justify-between">
                    <span className="text-foreground/90">{h.command ?? h.input ?? h.message ?? "—"}</span>
                    <AdminBadge
                      tone={h.status === "success" ? "emerald" : h.status === "failed" ? "red" : "slate"}
                      label={h.status ?? "done"}
                      className="shrink-0 ml-2"
                    />
                  </div>
                  {h.response && (
                    <p className="text-xs text-muted-foreground mt-1 border-t pt-1">
                      {typeof h.response === "string" ? h.response.slice(0, 200) : JSON.stringify(h.response).slice(0, 200)}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1"><RelativeTime iso={h.created_at} /></p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
