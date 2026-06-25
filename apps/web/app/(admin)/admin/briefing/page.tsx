import { FileText, Clock } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RelativeTime } from "@/components/admin/relative-time";
import { requireAdmin } from "@/lib/auth/guards";
import { getBriefing, getBriefingHistory, getClientsBasic } from "@/lib/api/admin";
import { SendBriefingDialog } from "./_components/send-briefing-dialog";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "Briefing" };

export default async function BriefingPage() {
  await requireAdmin();
  const [briefing, history, clients] = await Promise.all([
    getBriefing(),
    getBriefingHistory(),
    getClientsBasic(),
  ]);

  const current = briefing as any;
  const items = Array.isArray(history as any) ? (history as any[]) : Array.isArray((history as any)?.items) ? (history as any).items : [];
  const clientList = Array.isArray(clients) ? (clients as any[]) : [];

  const briefingStatus = items.length > 0
    ? `🟢 ${items.length} briefing terkirim · cron jalan 08:00 & 18:00`
    : `Belum ada briefing. Akan dibuat otomatis oleh AI.`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <FileText className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Briefing</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Client Briefing
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{briefingStatus}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{items.length} history</Badge>
          <SendBriefingDialog clients={clientList} />
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage client briefing"
        steps={[
          {
            emoji: "1",
            title: "Lihat 'Briefing Terkini' (auto-generated)",
            description: "Briefing dibuat otomatis oleh AI tiap pagi 08:00 dan sore 18:00 via cron.",
          },
          {
            emoji: "2",
            title: "Klik 'Send Briefing' untuk manual send",
            description: "Pilih client, customize message, kirim via WhatsApp/Email. Biasanya untuk urgent update.",
          },
          {
            emoji: "3",
            title: "Cek history untuk audit",
            description: "Semua briefing yang pernah terkirim ada di history. Bisa di-scroll untuk lihat old ones.",
          },
        ]}
        tips={[
          "Briefing biasanya sudah cukup untuk daily ops. Manual send hanya kalau ada urgent info.",
          "Untuk customize template briefing, hubungi tim untuk edit prompt AI.",
          "Briefing pagi = ringkasan kemarin + plan hari ini. Briefing sore = recap hari + plan besok.",
        ]}
      />

      {current && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="size-4" />
              Briefing Terkini
            </CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="text-sm whitespace-pre-wrap font-sans text-foreground/90 leading-relaxed max-h-[500px] overflow-y-auto">
              {typeof current === "string" ? current : JSON.stringify(current, null, 2)}
            </pre>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="size-4" />
            Briefing History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-muted-foreground text-sm py-4 text-center">
              No briefing history yet. Briefing pipeline runs via cron at 08:00 & 18:00.
            </p>
          ) : (
            <div className="space-y-2">
              {items.map((item: any, i: number) => (
                <div key={item.id ?? i} className="flex items-start justify-between border-b pb-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{item.title ?? item.client_id ?? "Briefing"}</p>
                    <p className="text-xs text-muted-foreground"><RelativeTime iso={item.created_at} fallback="—" /></p>
                  </div>
                  <Badge variant="outline" className="shrink-0 ml-2">
                    {item.status ?? "sent"}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
