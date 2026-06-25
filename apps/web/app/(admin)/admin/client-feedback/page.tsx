import { MessageSquareText, ThumbsUp, Frown } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { EmptyState } from "@/components/admin/empty-state";
import { RelativeTime } from "@/components/admin/relative-time";
import { requireAdmin } from "@/lib/auth/guards";
import { getClientFeedback } from "@/lib/api/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "Client Feedback" };

export default async function ClientFeedbackPage() {
  await requireAdmin();
  const feedbackRes = await getClientFeedback();
  const feedback = Array.isArray(feedbackRes) ? feedbackRes : Array.isArray((feedbackRes as any)?.items) ? (feedbackRes as any).items : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Client Feedback"
        description="Feedback dan rating dari client — kepuasan layanan, follow-up, dan resolusi."
        breadcrumbs={[{ label: "Dashboard", href: "/admin/dashboard" }, { label: "Feedback" }]}
        actions={
          <Badge variant="outline">{feedback.length} entries</Badge>
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara handle client feedback"
        steps={[
          {
            emoji: "1",
            title: "Cek rating & sentiment",
            description: "Rating 4-5 = happy client. Rating 1-2 = perlu immediate follow-up. Sentiment 'negative' prioritas.",
          },
          {
            emoji: "2",
            title: "Klik 'Follow Up' untuk respond",
            description: "Setiap feedback yang belum di-follow up = risk churn. Respond dalam 24 jam.",
          },
          {
            emoji: "3",
            title: "Track pattern per client",
            description: "Lihat semua feedback dari 1 client untuk lihat trend kepuasan. Multiple negative = churn risk.",
          },
        ]}
        tips={[
          "Feedback biasanya datang via WhatsApp/email. Auto-tagged dengan sentiment analysis.",
          "Negative feedback = opportunity. Tunjukkan responsiveness untuk retain client.",
          "Positive feedback = bukti. Bisa quote di marketing materials (dengan permission).",
        ]}
      />

      {feedback.length === 0 ? (
        <EmptyState
          icon={<MessageSquareText className="size-10" />}
          title="No client feedback yet"
          description="Feedback akan muncul setelah client menerima laporan atau briefing."
        />
      ) : (
        <div className="space-y-3">
          {feedback.map((f: any, i: number) => (
            <Card key={f.id ?? i}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-medium text-sm">{f.client_name ?? f.client_id ?? "Client"}</span>
                      <AdminBadge
                        tone={f.sentiment === "positive" ? "emerald" : f.sentiment === "negative" ? "red" : "slate"}
                        label={f.sentiment ?? "neutral"}
                      />
                      {f.rating && (
                        <Badge variant="secondary" className="text-xs">{f.rating}/5</Badge>
                      )}
                    </div>
                    <p className="text-sm text-foreground/90">{f.message ?? f.feedback ?? "—"}</p>
                    <p className="text-xs text-muted-foreground mt-1"><RelativeTime iso={f.created_at} /></p>
                  </div>
                  <Button size="sm" variant="outline" className="h-7 text-xs shrink-0">
                    Follow Up
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
