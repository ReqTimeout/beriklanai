"use client";

import { useMemo, useState } from "react";
import {
  Keyboard,
  Command,
  Search,
  HelpCircle,
  BookOpen,
  Brain,
  Cpu,
  Wrench,
  MessageCircle,
  FileText,
  Workflow,
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  ExternalLink,
  Sparkles,
  ChevronRight,
  Phone,
  Send,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AdminBadge,
  EmptyState,
  HeroKpi,
  PageHeader,
} from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { cn } from "@/lib/utils";

type TabKey =
  | "quickref"
  | "workflows"
  | "ai"
  | "troubleshoot"
  | "docs"
  | "contact";

const TABS: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
  { key: "quickref", label: "Quick Reference", icon: <Keyboard className="size-3.5" /> },
  { key: "workflows", label: "Workflows", icon: <Workflow className="size-3.5" /> },
  { key: "ai", label: "AI OpenClaw", icon: <Brain className="size-3.5" /> },
  { key: "troubleshoot", label: "Troubleshooting", icon: <Wrench className="size-3.5" /> },
  { key: "docs", label: "Docs", icon: <FileText className="size-3.5" /> },
  { key: "contact", label: "Contact", icon: <MessageCircle className="size-3.5" /> },
];

const SHORTCUT_GROUPS = [
  {
    title: "Navigasi Global",
    shortcuts: [
      { keys: ["Ctrl", "K"], label: "Buka command palette / pencarian global" },
      { keys: ["⌘", "K"], label: "Buka command palette (macOS)" },
      { keys: ["?"], label: "Buka halaman Help ini" },
      { keys: ["Esc"], label: "Tutup dialog / dropdown" },
    ],
  },
  {
    title: "Navigasi Halaman (via command palette)",
    shortcuts: [
      { keys: ["G", "W"], label: "Dashboard" },
      { keys: ["C"], label: "Clients" },
      { keys: ["Q"], label: "Queues" },
      { keys: ["W"], label: "Workers" },
      { keys: ["N"], label: "Notifications" },
      { keys: ["1"], label: "Google Ads" },
      { keys: ["2"], label: "SEO" },
      { keys: ["3"], label: "Meta Ads" },
    ],
  },
  {
    title: "Di halaman Queues",
    shortcuts: [
      { keys: ["A"], label: "Approve item selected" },
      { keys: ["R"], label: "Reject item selected" },
      { keys: ["→"], label: "Item berikutnya" },
      { keys: ["←"], label: "Item sebelumnya" },
    ],
  },
];

const COMMAND_SECTIONS = [
  {
    title: "Monitoring (6)",
    items: "Dashboard, Queues, Alerts, Workers, Activity, Dead Letter",
  },
  {
    title: "Master Data (4)",
    items: "Clients, Teams, Reports, Invoicing",
  },
  {
    title: "Intel (4)",
    items: "Keyword Miner, Strategy Brain, Playbooks, Learnings",
  },
  {
    title: "Division (6)",
    items: "OpenClaw Brain, Google Ads, Meta Ads, SEO, Analytics, Outbound",
  },
  {
    title: "Ops (8)",
    items: "Schedules, Jobs, Ops, Credentials, Integrations, Webhooks, Tags, Data",
  },
  {
    title: "Client (2)",
    items: "Onboarding Wizard, Client Feedback",
  },
  {
    title: "System (4)",
    items: "Database, Services, Logs, Settings",
  },
];

interface WorkflowCard {
  id: string;
  title: string;
  emoji: string;
  division: string;
  href?: string;
  steps: Array<{ title: string; description: string }>;
  tips?: string[];
}

const WORKFLOW_CARDS: WorkflowCard[] = [
  {
    id: "ads",
    title: "Google Ads — Pause Ad Set",
    emoji: "📈",
    division: "Google Ads",
    href: "/admin/google-ads",
    steps: [
      { title: "Buka Google Ads dari sidebar", description: "Lihat semua campaign aktif + status." },
      { title: "Filter by client & campaign", description: "Pilih client yang perlu di-pause. Cari campaign overspend." },
      { title: "Klik Pause di card campaign", description: "Konfirmasi dialog. Status akan berubah ke PAUSED di dashboard." },
      { title: "Verify di alerts", description: "Pastikan alert 'ad paused' muncul di notification queue." },
    ],
    tips: [
      "Pause campaign = soft stop. Bisa di-resume kapan saja.",
      "Bulk pause via filter checkbox, max 10 per aksi.",
    ],
  },
  {
    id: "seo",
    title: "SEO — Approve Artikel Baru",
    emoji: "🔍",
    division: "SEO",
    href: "/admin/seo",
    steps: [
      { title: "Buka SEO → Article Queue", description: "Lihat artikel yang menunggu approval." },
      { title: "Review outline + draft", description: "Buka preview, cek keyword density & structure." },
      { title: "Approve atau reject", description: "Approve = publish ke WP. Reject = kasih alasan." },
      { title: "Cek status publication", description: "Artikel approved akan muncul di 'Published' dalam 5 menit." },
    ],
    tips: [
      "Artikel dengan confidence > 80% biasanya auto-approve eligible.",
      "Reject reason wajib diisi untuk feedback loop ke AI.",
    ],
  },
  {
    id: "meta",
    title: "Meta Ads — Creative Refresh",
    emoji: "📱",
    division: "Meta Ads",
    href: "/admin/meta-ads",
    steps: [
      { title: "Buka Meta Ads dashboard", description: "Lihat CTR/CVR per ad set." },
      { title: "Identify creative dengan CTR < 1%", description: "Tandai untuk refresh." },
      { title: "Submit new creative ke queue", description: "Upload image + copy. AI akan generate variants." },
      { title: "Monitor performance 48 jam", description: "Cek winning patterns di Intel → Winning." },
    ],
  },
  {
    id: "outbound",
    title: "Outbound — Trigger Pipeline",
    emoji: "📧",
    division: "Outbound",
    href: "/admin/outbound",
    steps: [
      { title: "Buka Outbound → Pipeline", description: "Lihat prospect database & scoring." },
      { title: "Pilih segment (hot/warm)", description: "Hot = score > 70. Warm = 40-70." },
      { title: "Trigger email blast", description: "Pilih template, confirm, jalankan." },
      { title: "Monitor reply rate", description: "Cek di dashboard 24 jam kemudian." },
    ],
    tips: [
      "Hot prospects = personal email. Warm = bulk template.",
      "Jangan blast > 50 email / hari untuk menghindari spam flag.",
    ],
  },
  {
    id: "analytics",
    title: "Analytics — Setup Conversion Goal",
    emoji: "📊",
    division: "Analytics",
    href: "/admin/analytics",
    steps: [
      { title: "Buka Analytics → Goals", description: "Lihat conversion goals existing." },
      { title: "Klik 'Add Goal'", description: "Pilih tipe: destination, duration, pages/screen." },
      { title: "Set value & funnel", description: "Beri monetary value untuk ROI tracking." },
      { title: "Verify di dashboard", description: "Goal baru live dalam 24 jam (GA4 processing)." },
    ],
  },
  {
    id: "client",
    title: "Onboarding — New Client",
    emoji: "🚀",
    division: "Master Data",
    href: "/admin/clients",
    steps: [
      { title: "Buka Clients → Onboarding", description: "Start wizard dengan input nama + domain." },
      { title: "Connect credentials", description: "Google Ads ID, Meta Account, GA4 Property, GSC URL." },
      { title: "Provision Drive folder", description: "Auto-create per-divisi folder structure." },
      { title: "Verify completeness", description: "Score harus > 80% sebelum status = active." },
    ],
    tips: [
      "Onboarding bisa di-resume. State tersimpan per-step.",
      "Drive provisioning butuh OAuth Drive scope di service account.",
    ],
  },
];

interface BrainTopic {
  id: string;
  q: string;
  a: string;
}

const BRAIN_FAQ: BrainTopic[] = [
  {
    id: "what",
    q: "Apa itu OpenClaw Brain?",
    a: "OpenClaw adalah AI strategist yang menjalankan cross-divisional diagnostic. Trigger: pertanyaan performa (kenapa CPA tinggi, ROAS rendah, dll). Output: rekomendasi teknis spesifik (lokasi, device, bid, copy, LP).",
  },
  {
    id: "trigger",
    q: "Kapan OpenClaw dipanggil?",
    a: "Otomatis via cron openclaw-controller (setiap 4 jam) + on-demand dari pertanyaan user. Trigger keywords: kenapa tidak ada klik, CPA tinggi, ROAS rendah, konversi turun, diagnostic penuh.",
  },
  {
    id: "providers",
    q: "Provider LLM apa saja yang didukung?",
    a: "Default: Gemini 2.0 Flash (gratis). Alternatif: OpenRouter (multi-model), GPT-4, Claude. Switch via Settings → Brain Config. Cost tracking di Intel → LLM Brain.",
  },
  {
    id: "switch",
    q: "Cara ganti LLM provider?",
    a: "Buka Settings → AI Provider. Pilih provider + model. Set API key di env. Test ping harus return OK sebelum save. Restart controller jika perlu (biasanya hot-reload cukup).",
  },
  {
    id: "memory",
    q: "Bagaimana AI belajar dari data?",
    a: "AI Learning Engine menarik pattern dari ads_snapshots, GA4 events, GSC queries mingguan. Pattern disimpan di playbook_bank dengan confidence score. Status: learning → winning (3x wins) atau failed.",
  },
  {
    id: "cost",
    q: "Berapa biaya LLM per hari?",
    a: "Gemini 2.0 Flash gratis = $0. GPT-4 ~$0.01/call. Avg 50 calls/day = $0-2/hari. Track di Intel → LLM Brain → Cost Today.",
  },
];

interface TroubleItem {
  id: string;
  q: string;
  severity: "low" | "med" | "high";
  cause: string;
  fix: string;
}

const TROUBLESHOOTING: TroubleItem[] = [
  {
    id: "stale-ads",
    q: "Data Google Ads stale > 24 jam",
    severity: "high",
    cause: "Cron google-ads-sync gagal / API token expired / quota habis.",
    fix: "Cek credential_status di /admin/settings. Trigger manual: curl -X POST /api/admin/clients/{ID}/sync-ads. Lihat log di /admin/system/logs.",
  },
  {
    id: "queue-backlog",
    q: "Approval queue backlog > 50",
    severity: "med",
    cause: "AI generate terlalu banyak recommendation tanpa filter confidence.",
    fix: "Cek brain-config threshold. Biasanya confidence < 60% harus di-skip. Bulk approve low-risk dari Queues page.",
  },
  {
    id: "worker-stuck",
    q: "Worker stuck di 'running' > 1 jam",
    severity: "med",
    cause: "Deadlock / external API hang / memory leak.",
    fix: "Kill via PM2: pm2 delete agency-os lalu restart. Cek consecutive_failures di /admin/workers. Kalau recurring → buka issue.",
  },
  {
    id: "telegram-fail",
    q: "Notifikasi Telegram tidak terkirim",
    severity: "high",
    cause: "Bot token expired / chat_id salah / rate limit Telegram API.",
    fix: "Cek notification_queue status = failed. Test bot: curl https://api.telegram.org/bot{TOKEN}/getMe. Update token di .env lalu restart.",
  },
  {
    id: "credential-error",
    q: "Error 401/403 dari Google API",
    severity: "high",
    cause: "OAuth token expired atau scope kurang.",
    fix: "Re-authorize via /admin/credentials. Pastikan scope mencakup: adwords, analytics, drive.file, search-console, sheets.",
  },
  {
    id: "drive-empty",
    q: "Folder Drive kosong setelah provision",
    severity: "low",
    cause: "Service account belum di-share ke folder parent. Folder dibuat tapi tidak accessible.",
    fix: "Share parent folder ke service account email. Atau gunakan OAuth user flow agar folder muncul di 'My Drive'.",
  },
  {
    id: "report-missing",
    q: "Weekly report tidak terkirim ke client",
    severity: "med",
    cause: "Report approval queue belum di-approve Boss. Atau cron pdf-weekly-report gagal.",
    fix: "Cek /admin/reports → Approval Queue. Approve pending items. Cek log 'pdf-weekly-report-v2' untuk error.",
  },
  {
    id: "low-ctr",
    q: "CTR Google Ads turun drastis",
    severity: "med",
    cause: "Ad fatigue / quality score turun / competitor bid naik / LP broken.",
    fix: "Buka Intel → Strategy untuk diagnosis. Refresh creative. Cek LP dengan PageSpeed Insights. Adjust bid.",
  },
];

const DOCS_INDEX: Array<{ name: string; description: string; tags: string[] }> = [
  { name: "AGENCY-OS-COMPLETE-ARCHITECTURE-AUDIT-2026-04-27.md", description: "Full architecture audit", tags: ["architecture"] },
  { name: "AGENCY_OS_OPERATIONAL_BLUEPRINT.md", description: "Operational blueprint", tags: ["ops"] },
  { name: "APPROVAL_SYSTEM_SPEC.md", description: "Approval queue specification", tags: ["queue", "approval"] },
  { name: "STRATEGY-ACTION-QUEUE-SOP.md", description: "Strategy queue SOP", tags: ["queue", "strategy"] },
  { name: "SOP-GOOGLE-ADS-DIVISION.md", description: "Google Ads division SOP", tags: ["ads", "sop"] },
  { name: "SOP-GOOGLE-ADS-DIVISION-UPGRADE.md", description: "Google Ads upgrade guide", tags: ["ads", "upgrade"] },
  { name: "SOP-GOOGLE-ADS-DAILY-CHECKPOINT.md", description: "Daily checkpoint for Ads", tags: ["ads", "checkpoint"] },
  { name: "SOP-CLIENT-DIAGNOSIS-SYSTEM.md", description: "Client diagnosis framework", tags: ["client", "diagnosis"] },
  { name: "SOP-BRIEFING-SYSTEM-UPGRADE.md", description: "Briefing system upgrade notes", tags: ["briefing"] },
  { name: "TELEGRAM-NOTIFICATIONS-INVENTORY.md", description: "Telegram notification inventory", tags: ["telegram"] },
  { name: "NOTIFICATION-MONITORING-SOP.md", description: "Notification monitoring SOP", tags: ["notification", "ops"] },
  { name: "NOTIFICATION-CONSOLIDATION-PLAN.md", description: "Notification consolidation plan", tags: ["notification"] },
  { name: "UI-UX-AUDIT-ADMIN-2026-05-04.md", description: "Admin UI/UX audit", tags: ["ui", "ux", "audit"] },
  { name: "BACKEND_TO_FRONTEND_CONTRACT.md", description: "Backend ↔ Frontend contract", tags: ["contract", "dev"] },
  { name: "TASK-2-3-QUEUES-CRITICAL.md", description: "Critical queue tasks", tags: ["queue"] },
  { name: "TEMPLATE_KEPUTUSAN_APPROVE_REJECT.md", description: "Approval decision template", tags: ["template", "approval"] },
];

export default function HelpPage() {
  const [tab, setTab] = useState<TabKey>("quickref");
  const [query, setQuery] = useState("");

  const searchLower = query.trim().toLowerCase();

  const filteredShortcuts = useMemo(() => {
    if (!searchLower) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      shortcuts: g.shortcuts.filter(
        (s) =>
          s.label.toLowerCase().includes(searchLower) ||
          s.keys.some((k) => k.toLowerCase().includes(searchLower)),
      ),
    })).filter((g) => g.shortcuts.length > 0);
  }, [searchLower]);

  const filteredWorkflows = useMemo(() => {
    if (!searchLower) return WORKFLOW_CARDS;
    return WORKFLOW_CARDS.filter(
      (w) =>
        w.title.toLowerCase().includes(searchLower) ||
        w.division.toLowerCase().includes(searchLower) ||
        w.steps.some((s) => s.title.toLowerCase().includes(searchLower)),
    );
  }, [searchLower]);

  const filteredBrain = useMemo(() => {
    if (!searchLower) return BRAIN_FAQ;
    return BRAIN_FAQ.filter(
      (b) => b.q.toLowerCase().includes(searchLower) || b.a.toLowerCase().includes(searchLower),
    );
  }, [searchLower]);

  const filteredTrouble = useMemo(() => {
    if (!searchLower) return TROUBLESHOOTING;
    return TROUBLESHOOTING.filter(
      (t) => t.q.toLowerCase().includes(searchLower) || t.fix.toLowerCase().includes(searchLower),
    );
  }, [searchLower]);

  const filteredDocs = useMemo(() => {
    if (!searchLower) return DOCS_INDEX;
    return DOCS_INDEX.filter(
      (d) =>
        d.name.toLowerCase().includes(searchLower) ||
        d.description.toLowerCase().includes(searchLower) ||
        d.tags.some((t) => t.includes(searchLower)),
    );
  }, [searchLower]);

  const totalTopics =
    SHORTCUT_GROUPS.reduce((s, g) => s + g.shortcuts.length, 0) +
    WORKFLOW_CARDS.length +
    BRAIN_FAQ.length +
    TROUBLESHOOTING.length +
    DOCS_INDEX.length;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Help & Reference"
        description="Semua yang perlu lo tau untuk operate AgencyOS. Shortcut, workflow, AI brain, troubleshooting."
        icon={<HelpCircle className="text-muted-foreground size-5" />}
        breadcrumbs={[
          { label: "Dashboard", href: "/admin/dashboard" },
          { label: "Help" },
        ]}
        actions={
          <Badge variant="outline" className="font-mono">
            v1.0
          </Badge>
        }
      />

      {/* HERO KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <HeroKpi
          label="Total Topics"
          value={totalTopics}
          icon={<BookOpen className="size-5" />}
          sub="Across all help sections"
          hint="Search to filter"
          tone="neutral"
        />
        <HeroKpi
          label="Workflows"
          value={WORKFLOW_CARDS.length}
          icon={<Workflow className="size-5" />}
          sub="Per-division playbooks"
          hint="Step-by-step guides"
          tone="ok"
        />
        <HeroKpi
          label="Brain Topics"
          value={BRAIN_FAQ.length}
          icon={<Brain className="size-5" />}
          sub="AI OpenClaw Q&A"
          hint="How to use the brain"
tone="ok"
        />
        <HeroKpi
          label="Last Updated"
          value="2026-06-24"
          icon={<Sparkles className="size-5" />}
          sub="docs commit"
          hint="Sync with codebase"
          tone="neutral"
        />
      </div>

      {/* SEARCH BAR */}
      <Card>
        <CardContent className="p-3">
          <div className="relative">
            <Search className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search topics, shortcuts, errors, docs…"
              className="pl-10 h-10"
              autoFocus
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* WORKFLOW GUIDE */}
      {!query && (
        <WorkflowGuide
          title="Cara pakai Help"
          steps={[
            {
              emoji: "1",
              title: "Cari di search bar atas",
              description:
                "Ketik keyword (misal: 'ctr', 'telegram', 'credential'). Filter aktif di semua tab.",
            },
            {
              emoji: "2",
              title: "Pilih tab sesuai konteks",
              description:
                "Quickref = shortcut. Workflows = SOP per divisi. AI = brain. Troubleshoot = error. Docs = file markdown.",
            },
            {
              emoji: "3",
              title: "Bookmark /admin/help",
              description:
                "Halaman ini selalu up-to-date dengan codebase. Tekan '?' kapan saja untuk balik ke sini.",
            },
          ]}
          tips={[
            "Search fuzzy: 'kw' ketemu 'keyword'. Case-insensitive.",
            "Workflows cards punya link langsung ke halaman divisi terkait.",
            "Troubleshooting punya severity badge — high = urgent.",
          ]}
          defaultOpen
        />
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors border-b-2 whitespace-nowrap",
              tab === t.key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "quickref" && <QuickRefTab groups={filteredShortcuts} query={searchLower} />}
      {tab === "workflows" && <WorkflowsTab workflows={filteredWorkflows} />}
      {tab === "ai" && <AiTab topics={filteredBrain} />}
      {tab === "troubleshoot" && <TroubleshootTab items={filteredTrouble} />}
      {tab === "docs" && <DocsTab docs={filteredDocs} />}
      {tab === "contact" && <ContactTab />}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Quick Reference                                                      */
/* ────────────────────────────────────────────────────────────────────────── */

function QuickRefTab({
  groups,
  query,
}: {
  groups: typeof SHORTCUT_GROUPS;
  query: string;
}) {
  if (groups.length === 0) {
    return (
      <EmptyState
        icon={<Search className="size-10" />}
        title="No results"
        description={`Tidak ada shortcut matching "${query}".`}
      />
    );
  }

  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <Card key={group.title}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Keyboard className="size-4" />
              {group.title}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {group.shortcuts.map((s) => (
              <div
                key={s.keys.join("-") + s.label}
                className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
              >
                <span>{s.label}</span>
                <div className="flex items-center gap-1">
                  {s.keys.map((k) => (
                    <kbd
                      key={k}
                      className="inline-flex items-center rounded border bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground"
                    >
                      {k}
                    </kbd>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Command className="size-4" />
            Command Palette Sections
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-3">
            Tekan <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">Ctrl+K</kbd> untuk akses {COMMAND_SECTIONS.reduce((s, x) => s + Number(x.title.match(/\((\d+)\)/)?.[1] || 0), 0)} item navigasi:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {COMMAND_SECTIONS.map((s) => (
              <div key={s.title} className="rounded-md border p-2 text-xs">
                <div className="font-medium text-foreground">{s.title}</div>
                <p className="text-[11px] text-muted-foreground mt-0.5">{s.items}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Workflows                                                            */
/* ────────────────────────────────────────────────────────────────────────── */

function WorkflowsTab({ workflows }: { workflows: WorkflowCard[] }) {
  if (workflows.length === 0) {
    return (
      <EmptyState
        icon={<Workflow className="size-10" />}
        title="No workflows match"
        description="Coba keyword lain atau clear search."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {workflows.map((w) => (
        <Card key={w.id} className="overflow-hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 truncate">
                <span className="text-lg">{w.emoji}</span>
                <span className="truncate">{w.title}</span>
              </span>
              <AdminBadge tone="blue" label={w.division} className="text-[10px] shrink-0" />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ol className="space-y-2 text-xs">
              {w.steps.map((s, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-[10px] font-bold">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{s.title}</div>
                    <p className="text-muted-foreground">{s.description}</p>
                  </div>
                </li>
              ))}
            </ol>
            {w.tips && w.tips.length > 0 && (
              <div className="rounded-md border border-amber-500/20 bg-amber-500/5 p-2 text-[11px]">
                <div className="flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                  <Lightbulb className="size-3" />
                  Tips
                </div>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {w.tips.map((t, i) => (
                    <li key={i}>• {t}</li>
                  ))}
                </ul>
              </div>
            )}
            {w.href && (
              <Button asChild variant="outline" size="sm" className="w-full">
                <a href={w.href}>
                  Open {w.division}
                  <ChevronRight className="size-3.5" />
                </a>
              </Button>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: AI OpenClaw                                                          */
/* ────────────────────────────────────────────────────────────────────────── */

function AiTab({ topics }: { topics: BrainTopic[] }) {
  return (
    <div className="space-y-3">
      <Card className="border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent">
        <CardContent className="p-4">
          <div className="flex items-start gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-violet-500/15 text-violet-500">
              <Brain className="size-5" />
            </div>
            <div className="flex-1">
              <h3 className="text-sm font-semibold">Apa itu OpenClaw Brain?</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                OpenClaw adalah AI strategist cross-divisional yang menjalankan diagnostic engine.
                Trigger otomatis via cron (setiap 4 jam) atau on-demand saat Boss bertanya soal performa.
                Data sources: Google Ads, Meta Ads, GA4, GSC, SEO, Outbound.
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                <AdminBadge tone="violet" label="Cross-divisional" className="text-[10px]" />
                <AdminBadge tone="blue" label="Auto-trigger" className="text-[10px]" />
                <AdminBadge tone="emerald" label="Memory-backed" className="text-[10px]" />
                <AdminBadge tone="amber" label="Multi-provider LLM" className="text-[10px]" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Cpu className="size-4" />
            Supported LLM Providers
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-md border p-2">
              <div className="font-medium flex items-center gap-1">
                <CheckCircle2 className="size-3 text-emerald-500" />
                Gemini 2.0 Flash
              </div>
              <p className="text-muted-foreground mt-0.5">Free tier · default · low latency</p>
            </div>
            <div className="rounded-md border p-2">
              <div className="font-medium flex items-center gap-1">
                <CheckCircle2 className="size-3 text-emerald-500" />
                OpenRouter
              </div>
              <p className="text-muted-foreground mt-0.5">Multi-model · cost-aware routing</p>
            </div>
            <div className="rounded-md border p-2">
              <div className="font-medium flex items-center gap-1">
                <CheckCircle2 className="size-3 text-emerald-500" />
                GPT-4 / Claude
              </div>
              <p className="text-muted-foreground mt-0.5">Premium · advanced reasoning</p>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground pt-1 border-t">
            Switch via Settings → AI Provider. Cost tracking di Intel → LLM Brain.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <HelpCircle className="size-4" />
            Brain FAQ
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {topics.length === 0 ? (
            <EmptyState
              icon={<Search className="size-8" />}
              title="No matching topics"
              description="Coba keyword berbeda."
            />
          ) : (
            topics.map((t) => (
              <details key={t.id} className="rounded-md border p-3 text-sm group">
                <summary className="cursor-pointer font-medium flex items-center justify-between">
                  <span>{t.q}</span>
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" />
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">{t.a}</p>
              </details>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Troubleshooting                                                      */
/* ────────────────────────────────────────────────────────────────────────── */

function TroubleshootTab({ items }: { items: TroubleItem[] }) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={<Wrench className="size-10" />}
        title="No matching issues"
        description="Coba keyword lain atau clear search."
      />
    );
  }

  return (
    <div className="space-y-2">
      {items.map((t) => {
        const tone = t.severity === "high" ? "rose" : t.severity === "med" ? "amber" : "slate";
        return (
          <Card key={t.id}>
            <CardContent className="p-3">
              <div className="flex items-start gap-3">
                <div className="shrink-0 pt-0.5">
                  {t.severity === "high" ? (
                    <AlertTriangle className="size-5 text-rose-500" />
                  ) : t.severity === "med" ? (
                    <AlertTriangle className="size-5 text-amber-500" />
                  ) : (
                    <HelpCircle className="size-5 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-semibold">{t.q}</h4>
                    <AdminBadge tone={tone as any} label={t.severity.toUpperCase()} className="text-[10px] shrink-0" />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div>
                      <span className="font-medium text-muted-foreground">Penyebab:</span>{" "}
                      <span className="text-foreground">{t.cause}</span>
                    </div>
                    <div>
                      <span className="font-medium text-muted-foreground">Fix:</span>{" "}
                      <span className="text-foreground">{t.fix}</span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Docs                                                                 */
/* ────────────────────────────────────────────────────────────────────────── */

function DocsTab({ docs }: { docs: typeof DOCS_INDEX }) {
  if (docs.length === 0) {
    return (
      <EmptyState
        icon={<FileText className="size-10" />}
        title="No docs match"
        description="Coba keyword lain."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
      {docs.map((d) => (
        <a
          key={d.name}
          href={`/docs/${d.name}`}
          target="_blank"
          rel="noreferrer"
          className="group rounded-lg border p-3 text-sm transition-colors hover:bg-muted/40 hover:border-primary/40"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <FileText className="text-muted-foreground size-3.5 shrink-0" />
                <span className="font-medium truncate text-xs">{d.name.replace(".md", "")}</span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">{d.description}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {d.tags.map((t) => (
                  <span
                    key={t}
                    className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            </div>
            <ExternalLink className="text-muted-foreground size-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
        </a>
      ))}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Contact                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

function ContactTab() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <Card className="border-blue-500/20 bg-gradient-to-br from-blue-500/5 via-transparent to-transparent">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Send className="size-4 text-blue-500" />
            Telegram Boss Channel
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>
            Primary channel untuk alert urgent & approval. Bot otomatis kirim notif ke
            chat_id owner.
          </p>
          <ul className="space-y-1">
            <li>• <span className="text-foreground">Queue approval</span> → instant ping</li>
            <li>• <span className="text-foreground">Worker failure</span> → within 5 min</li>
            <li>• <span className="text-foreground">Daily briefing</span> → 08:00 & 18:00</li>
            <li>• <span className="text-foreground">Weekly report</span> → Senin pagi</li>
          </ul>
          <div className="pt-2 border-t">
            <span className="text-[10px]">Bot: </span>
            <code className="text-[10px] font-mono">@agencyos_bot</code>
          </div>
        </CardContent>
      </Card>

      <Card className="border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Brain className="size-4 text-violet-500" />
            AI OpenClaw Chat
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>
            Tanya performa atau minta diagnostic. Trigger keywords: kenapa, CPA, ROAS, konversi, diagnostic.
          </p>
          <ul className="space-y-1">
            <li>• <span className="text-foreground">"kenapa google ads tidak ada klik?"</span></li>
            <li>• <span className="text-foreground">"diagnostic penuh untuk Best Property"</span></li>
            <li>• <span className="text-foreground">"CPA sangat tinggi, kenapa?"</span></li>
          </ul>
          <Button asChild size="sm" variant="outline" className="mt-2">
            <a href="/admin/terminal">
              Open Terminal Chat
              <ChevronRight className="size-3.5" />
            </a>
          </Button>
        </CardContent>
      </Card>

      <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Phone className="size-4 text-emerald-500" />
            WhatsApp Client Reporting
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>
            Channel untuk report delivery ke end client. Setiap client punya nomor WA yang
            sudah di-setup di onboarding.
          </p>
          <ul className="space-y-1">
            <li>• <span className="text-foreground">Daily update</span> → 09:00</li>
            <li>• <span className="text-foreground">Weekly report</span> → Senin</li>
            <li>• <span className="text-foreground">Monthly report</span> → tgl 1</li>
          </ul>
          <Button asChild size="sm" variant="outline" className="mt-2">
            <a href="/admin/channels">
              Channels Config
              <ChevronRight className="size-3.5" />
            </a>
          </Button>
        </CardContent>
      </Card>

      <Card className="border-amber-500/20 bg-gradient-to-br from-amber-500/5 via-transparent to-transparent">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            Emergency Escalation
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>
            Untuk incident P0 (production down / data corruption / budget blown). Jangan pakai
            untuk task normal.
          </p>
          <ul className="space-y-1">
            <li>• <span className="text-foreground font-medium">First:</span> PM2 restart via SSH</li>
            <li>• <span className="text-foreground font-medium">Second:</span> Rollback git ke commit last-known-good</li>
            <li>• <span className="text-foreground font-medium">Third:</span> Restore DB dari backup</li>
            <li>• <span className="text-foreground font-medium">Always:</span> Log incident di /root/.openclaw/workspace/logs/</li>
          </ul>
          <div className="pt-2 border-t">
            <span className="text-[10px]">SOP: </span>
            <code className="text-[10px] font-mono">/docs/INCIDENT-RESPONSE-SOP.md</code>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}