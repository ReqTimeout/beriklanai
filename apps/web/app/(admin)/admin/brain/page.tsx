import {
  Brain,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  Info,
  Database,
  TrendingUp,
  Zap,
  MessageSquare,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getBrainStatus,
  getBrainInsights,
  getBrainMemory,
} from "@/lib/api/admin";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { BrainAskPanel } from "./_components/brain-ask-panel";
import { BrainMemoryViewer } from "./_components/brain-memory-viewer";
import { BrainInsightsList } from "./_components/brain-insights-list";
import { BrainLiveLearning } from "./_components/brain-live-learning";
import { BrainLearningInsights } from "./_components/brain-learning-insights";
import { BrainRecommendations } from "./_components/brain-recommendations";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const dynamic = "force-dynamic";
export const metadata = { title: "OpenClaw Brain" };

export default async function BrainPage() {
  await requireAdmin();
  const [status, insights, memory] = await Promise.all([
    getBrainStatus(),
    getBrainInsights(undefined, 10),
    getBrainMemory(),
  ]);

  const queue = status?.queue ?? {};
  const attention = status?.attention ?? [];
  const criticalAlerts = status?.criticalAlerts ?? [];
  const learning = status?.recentLearning ?? [];
  const activeClients = status?.activeClients ?? 0;

  const totalQueue = queue.totalAll ?? 0;
  const memoryTotal = memory?.total ?? 0;

  // Merge attention + critical alerts into one sorted list
  const mergedAttention = [
    ...criticalAlerts.map((a) => ({
      level: "critical" as const,
      type: a.event_type ?? "system",
      message: a.summary?.split("\n")[0] ?? "—",
    })),
    ...attention,
  ].sort((a, b) => {
    const rank = { critical: 0, action: 1, warning: 2, info: 3 };
    return (rank[a.level?.toLowerCase() as keyof typeof rank] ?? 99) -
           (rank[b.level?.toLowerCase() as keyof typeof rank] ?? 99);
  });

  const brainStatus = mergedAttention.length > 0
    ? `🟡 ${criticalAlerts.length} critical · ${attention.length} attention items`
    : memoryTotal > 0
      ? `🟢 Brain aktif · ${memoryTotal} memory entries · ${totalQueue} queue items`
      : `Belum ada data Brain`;

  return (
    <div className="space-y-6">
      {/* Premium Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Brain className="size-3.5" />
            <span>Intelligence</span>
            <span className="text-border">/</span>
            <span>Brain</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            OpenClaw Brain
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{brainStatus}</p>
        </div>
        <div className="flex items-center gap-2">
          <AdminBadge tone="violet" label="LIVE" icon={<Sparkles className="size-3" />} />
          <AdminBadge tone="slate" label="v2.0" />
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin/brain">
              <RefreshCw className="mr-1.5 size-3.5" />
              Refresh
            </Link>
          </Button>
        </div>
      </div>

      {/* Hero KPI row — 4 most relevant cards (Active Clients · Memory · Done Today · Stuck) */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <HeroKpi
          label="💼 Active Clients"
          value={activeClients}
          icon={<TrendingUp className="size-5" />}
          sub="Client dengan AI strategy aktif"
          hint="Brain menganalisa lintas client"
          tone="neutral"
          href="/admin/clients"
          variant="compact"
        />
        <HeroKpi
          label="🧠 Memory"
          value={memoryTotal}
          icon={<Brain className="size-5" />}
          sub="HOT/WARM/COLD + patterns"
          hint={`${totalQueue} queue · Bertambah setiap cycle`}
          tone="neutral"
          variant="compact"
        />
        <HeroKpi
          label="✅ Done Today"
          value={queue.doneToday ?? 0}
          icon={<Zap className="size-5" />}
          sub="Strategy actions selesai hari ini"
          hint="Eksekusi AI strategy queue"
          tone="ok"
          href="/admin/queues"
          variant="compact"
        />
        <HeroKpi
          label="⚠️ Stuck"
          value={queue.stuckRunning ?? 0}
          icon={<AlertCircle className="size-5" />}
          sub={`${queue.totalApprovedPending ?? 0} approved pending`}
          hint="Item stuck >30 menit"
          tone={(queue.stuckRunning ?? 0) > 0 ? "warn" : "ok"}
          href="/admin/queues?status=running"
          variant="compact"
        />
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai OpenClaw Brain"
        steps={[
          {
            emoji: "1",
            title: "Cek 'Perlu Perhatian' dulu",
            description: "Ini gabungan critical alerts + brain attention items. Handle yang critical dulu — biasanya worker error atau OAuth expired.",
          },
          {
            emoji: "2",
            title: "Gunakan 'Tanya Brain' untuk diagnostic",
            description: "Misal: 'Kenapa CPA Best Property tinggi?' Brain akan analisa lintas divisi (Ads + SEO + GA4) dan kasih jawaban spesifik.",
          },
          {
            emoji: "3",
            title: "Cek Memory entries (HOT/WARM/COLD)",
            description: "HOT = insight paling relevan. WARM = pattern dari beberapa cycle. COLD = historical. Brain pakai ini untuk rekomendasi.",
          },
          {
            emoji: "4",
            title: "Lihat Live Learning Activity",
            description: "Event real-time saat AI lagi belajar dari data. Berguna untuk monitoring apakah learning engine sehat.",
          },
        ]}
        tips={[
          "Pertanyaan bagus: 'kenapa X?', 'diagnostic penuh untuk Y', 'bandingkan Z dan W'.",
          "Memory bertambah setiap kali AI learn dari queue execution. Ini bukan magic — ada cron di belakang.",
          "Brain butuh data client yang fresh. Kalau data stale >24h, jawaban Brain mungkin kurang akurat.",
        ]}
      />

      {/* MERGED ATTENTION — single "Perlu Perhatian" list (prioritized: shown before AskPanel) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <AlertCircle className="text-warning size-4" />
                Perlu Perhatian
              </CardTitle>
              <CardDescription className="mt-0.5">
                {criticalAlerts.length} critical · {attention.length} attention item
              </CardDescription>
            </div>
            <AdminBadge tone="slate" label={`${mergedAttention.length} item`} />
          </div>
        </CardHeader>
        <CardContent>
          {mergedAttention.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">
              No attention needed.
            </p>
          ) : (
            <ul className="space-y-2">
              {mergedAttention.slice(0, 8).map((a, i) => {
                const icon =
                  a.level?.toLowerCase() === "critical" ? AlertCircle :
                  a.level?.toLowerCase() === "warning" || a.level?.toLowerCase() === "action" ? AlertTriangle :
                  Info;
                const tone =
                  a.level?.toLowerCase() === "critical" ? "rose" :
                  a.level?.toLowerCase() === "warning" || a.level?.toLowerCase() === "action" ? "amber" :
                  "blue";
                return (
                  <li
                    key={i}
                    className="border-border/60 flex items-start gap-3 rounded-md border px-3 py-2.5"
                  >
                    <div className="mt-0.5 shrink-0">
                      {icon === AlertCircle && <AlertCircle className="text-destructive size-4" />}
                      {icon === AlertTriangle && <AlertTriangle className="text-warning size-4" />}
                      {icon === Info && <Info className="text-info size-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <AdminBadge tone={tone} label={a.level ?? "info"} />
                        {a.type && <AdminBadge tone="slate" label={a.type} />}
                      </div>
                      <p className="mt-1 text-sm">{a.message}</p>
                    </div>
                  </li>
                );
              })}
              {mergedAttention.length > 8 && (
                <p className="text-muted-foreground pt-1 text-xs">
                  +{mergedAttention.length - 8} item lainnya
                </p>
              )}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ASK BRAIN — collapsible, closed by default */}
      <Collapsible defaultOpen={false}>
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="text-primary size-4" />
                <CardTitle className="text-base font-semibold">
                  Tanya Brain
                </CardTitle>
              </div>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <MessageSquare className="size-3.5" />
                  Buka Chat
                  <ChevronDown className="size-3" />
                </button>
              </CollapsibleTrigger>
            </div>
            <CardDescription className="mt-0.5">
              AI dapat menganalisa data lintas divisi dan memberi jawaban spesifik per client.
            </CardDescription>
          </CardHeader>
          <CollapsibleContent>
            <CardContent>
              <BrainAskPanel />
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* MEMORY + INSIGHTS (with prioritized top 3) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <BrainInsightsList insights={insights?.insights ?? []} />
        </div>
        <BrainMemoryViewer entries={memory?.entries ?? []} />
      </div>

      {/* LEARNING ACTIVITY — real-time via WebSocket with polling fallback */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">
                Live Learning Activity
              </CardTitle>
              <CardDescription className="mt-0.5">
                Event belajar AI real-time
              </CardDescription>
            </div>
            <AdminBadge tone="violet" label="LIVE" />
          </div>
        </CardHeader>
        <CardContent>
          <BrainLiveLearning />
          {learning.length > 0 && (
            <div className="mt-3 border-t border-border/40 pt-3">
              <p className="text-muted-foreground mb-2 text-xs font-medium uppercase tracking-wider">Recent History</p>
              <ul className="space-y-1.5">
                {learning.slice(0, 4).map((e, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                    <Zap className="mt-0.5 size-3 shrink-0 text-muted-foreground/50" />
                    <span className="truncate">{e.message ?? e.type ?? "—"}</span>
                    {e.client_name && <span className="shrink-0">{e.client_name}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* AI LEARNING INSIGHTS */}
      <BrainLearningInsights />

      {/* AI RECOMMENDATIONS */}
      <BrainRecommendations />
    </div>
  );
}