"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Search,
  FileText,
  Globe,
  Target,
  Clock,
  RefreshCw,
  Edit3,
  Save,
  X,
  Building2,
  Hash,
  TrendingUp,
  Users,
  History,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { KpiCard } from "@/components/admin";
import { RelativeTime } from "@/components/admin";
import {
  extractBusinessType,
  extractCompetitors,
  extractGoalsKPIs,
  extractPrimaryKeywords,
  formatBytes,
  type MemoryFileMeta,
} from "@/lib/api/memory-extractors";
import { runOnboardingScraper } from "@/lib/api/admin";
import { clientFetch } from "@/lib/api/client";
import { toast } from "sonner";

interface ClientMemory {
  clientId: string;
  nama: string;
  domain: string;
  profile: string | null;
  context: string | null;
  goals: string | null;
  files: MemoryFileMeta[];
}

interface Stats {
  total: number;
  profiled: number;
}

type TabKey = "profile" | "context" | "goals" | "competitors" | "audit";

export function MarketResearchShell({
  clients,
  stats,
}: {
  clients: ClientMemory[];
  stats: Stats;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState<string>(
    clients.find((c) => c.profile)?.clientId ?? clients[0]?.clientId ?? "",
  );
  const [tab, setTab] = useState<TabKey>("profile");
  const [rescrapingMap, setRescrapingMap] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState(false);
  const [draftProfile, setDraftProfile] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const selected = useMemo(
    () => clients.find((c) => c.clientId === selectedId) ?? clients[0] ?? null,
    [clients, selectedId],
  );

  const businessType = useMemo(
    () => extractBusinessType(selected?.profile ?? null),
    [selected],
  );
  const primaryKeywords = useMemo(
    () => extractPrimaryKeywords(selected?.profile ?? null),
    [selected],
  );
  const goalsKpis = useMemo(
    () => extractGoalsKPIs(selected?.goals ?? null),
    [selected],
  );
  const competitors = useMemo(
    () => extractCompetitors(selected?.context ?? null),
    [selected],
  );
  const goalsSet = useMemo(
    () =>
      Object.values(goalsKpis).filter(
        (v) => v && v.toLowerCase() !== "tbd" && v.toLowerCase() !== "pending audit",
      ).length,
    [goalsKpis],
  );
  const lastUpdated = useMemo(() => {
    if (!selected) return null;
    const latest = selected.files[0];
    return latest?.updated_at ?? null;
  }, [selected]);

  async function handleRescrape(client: ClientMemory) {
    setRescrapingMap((p) => ({ ...p, [client.clientId]: true }));
    try {
      const res = await runOnboardingScraper(client.clientId, client.domain);
      if (res?.ok) {
        toast.success(`Re-scrape dijadwalkan untuk ${client.nama}`);
        startTransition(() => router.refresh());
      } else {
        toast.error(res?.error || "Re-scrape gagal");
      }
    } catch {
      toast.error("Re-scrape gagal");
    } finally {
      setRescrapingMap((p) => ({ ...p, [client.clientId]: false }));
    }
  }

  function openEdit() {
    if (!selected) return;
    setDraftProfile(selected.profile ?? "");
    setEditing(true);
  }

  async function handleSave() {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await clientFetch<{ ok?: boolean; error?: string }>(
        "/api/admin/memory/save",
        {
          method: "POST",
          body: {
            client_id: selected.clientId,
            filename: "profile.md",
            content: draftProfile,
          },
        },
      );
      if ((res as any)?.ok) {
        toast.success("Profile updated");
        setEditing(false);
        startTransition(() => router.refresh());
      } else {
        toast.error((res as any)?.error || "Save failed");
      }
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const subtitle =
    stats.profiled > 0
      ? `${stats.profiled}/${stats.total} clients profiled · read from memory/clients/*`
      : `Belum ada memory file. Trigger onboarding untuk generate.`;

  return (
    <div className="space-y-4">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Search className="size-3.5" />
            <span>Intel</span>
            <span className="text-border">/</span>
            <span>Market Research</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Market Research
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <ClientSelect
          clients={clients}
          value={selectedId}
          onChange={setSelectedId}
        />
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Market Research"
        steps={[
          {
            emoji: "1",
            title: "Pilih client dari dropdown",
            description:
              "Setiap client punya memory file di memory/clients/<domain>/. Pilih untuk lihat profile + scraped data.",
          },
          {
            emoji: "2",
            title: "Lihat 5 tab: Profile / Context / Goals / Competitors / Audit",
            description:
              "Profile = business model. Context = scraped website. Goals = KPI targets. Competitors = identified. Audit = file history.",
          },
          {
            emoji: "3",
            title: "Re-scrape atau Edit Profile",
            description:
              "Tombol Re-scrape trigger website scraper ulang. Edit Profile untuk adjust business info manual.",
          },
        ]}
        tips={[
          "Files di-generate otomatis oleh client-business-context.js saat onboarding.",
          "Re-scrape butuh domain valid. Kalau 403/timeout, file lama tetap dipakai.",
          "Goals adalah KPI target. Update setelah audit pertama selesai.",
        ]}
      />

      {/* HERO KPIs */}
      {selected && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard
            label="Business Type"
            value={businessType}
            sub="From profile.md"
            icon={<Building2 className="size-4 text-blue-500" />}
          />
          <KpiCard
            label="Primary Keywords"
            value={primaryKeywords.length}
            sub={primaryKeywords.slice(0, 3).join(", ") || "—"}
            icon={<Hash className="size-4 text-emerald-500" />}
          />
          <KpiCard
            label="Goals Set"
            value={goalsSet}
            sub={goalsSet > 0 ? "KPI targets defined" : "Pending audit"}
            icon={<Target className="size-4 text-purple-500" />}
            tone={goalsSet >= 3 ? "ok" : goalsSet > 0 ? "warn" : "default"}
          />
          <KpiCard
            label="Last Updated"
            value={lastUpdated ? "Recent" : "—"}
            sub={`${selected.files.length} files in memory`}
            icon={<Clock className="size-4 text-amber-500" />}
          />
          {lastUpdated && (
            <div className="-mt-2 text-[10px] text-muted-foreground">
              <RelativeTime iso={lastUpdated} />
            </div>
          )}
        </div>
      )}

      {/* CLIENT HEADER + ACTIONS */}
      {selected && (
        <Card>
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold truncate">{selected.nama}</h2>
                {selected.domain && (
                  <a
                    href={`https://${selected.domain}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                  >
                    {selected.domain}
                    <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {selected.files.length} files ·{" "}
                {selected.profile ? "✓ Profile" : "✗ No profile"} ·{" "}
                {selected.context ? "✓ Context" : "✗ No context"} ·{" "}
                {selected.goals ? "✓ Goals" : "✗ No goals"}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleRescrape(selected)}
                disabled={!!rescrapingMap[selected.clientId] || isPending}
              >
                {rescrapingMap[selected.clientId] ? (
                  <RefreshCw className="size-3.5 mr-1 animate-spin" />
                ) : (
                  <Globe className="size-3.5 mr-1" />
                )}
                Re-scrape Website
              </Button>
              <Button size="sm" variant="outline" onClick={openEdit}>
                <Edit3 className="size-3.5 mr-1" />
                Edit Profile
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* TABS */}
      {selected && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1 border-b border-border">
            <TabButton
              active={tab === "profile"}
              onClick={() => setTab("profile")}
              icon={<FileText className="size-3.5" />}
              label="Profile"
            />
            <TabButton
              active={tab === "context"}
              onClick={() => setTab("context")}
              icon={<Globe className="size-3.5" />}
              label="Business Context"
            />
            <TabButton
              active={tab === "goals"}
              onClick={() => setTab("goals")}
              icon={<Target className="size-3.5" />}
              label="Goals"
            />
            <TabButton
              active={tab === "competitors"}
              onClick={() => setTab("competitors")}
              icon={<Users className="size-3.5" />}
              label="Competitors"
              badge={competitors.length > 0 ? competitors.length : undefined}
            />
            <TabButton
              active={tab === "audit"}
              onClick={() => setTab("audit")}
              icon={<History className="size-3.5" />}
              label="Audit History"
            />
          </div>

          {tab === "profile" && (
            <MarkdownPanel
              title="Business Profile"
              content={selected.profile}
              emptyText="No profile.md yet. Re-scrape website to generate."
            />
          )}

          {tab === "context" && (
            <MarkdownPanel
              title="Business Context (Scraped)"
              content={selected.context}
              emptyText="No business_context.md yet. Auto-generated by client-business-context.js."
            />
          )}

          {tab === "goals" && (
            <>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Target className="size-4" /> KPI Targets
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {Object.keys(goalsKpis).length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {Object.entries(goalsKpis).map(([k, v]) => (
                        <div
                          key={k}
                          className="rounded-lg border border-border bg-muted/30 p-3"
                        >
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            {k.replace(/_/g, " ")}
                          </div>
                          <div className="mt-1 text-lg font-semibold">{v}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No KPI targets defined. Update goals.md to set conversion_rate, cpa, cpl, roas.
                    </p>
                  )}
                </CardContent>
              </Card>
              <div className="mt-3">
                <MarkdownPanel
                  title="Goals (raw)"
                  content={selected.goals}
                  emptyText="No goals.md yet."
                  compact
                />
              </div>
            </>
          )}

          {tab === "competitors" && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Users className="size-4" /> Identified Competitors
                </CardTitle>
              </CardHeader>
              <CardContent>
                {competitors.length > 0 ? (
                  <div className="space-y-1.5">
                    {competitors.map((c, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 rounded border border-border px-3 py-1.5 text-sm"
                      >
                        <TrendingUp className="size-3 text-muted-foreground" />
                        <span className="truncate">{c}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No competitors detected in scraped content yet. Add via the{" "}
                    <Link
                      href="/admin/intel/competitors"
                      className="text-primary underline"
                    >
                      Competitors
                    </Link>{" "}
                    page.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {tab === "audit" && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <History className="size-4" /> File Audit History
                </CardTitle>
              </CardHeader>
              <CardContent>
                {selected.files.length > 0 ? (
                  <div className="divide-y">
                    {selected.files.map((f) => (
                      <div
                        key={f.filename}
                        className="flex items-center justify-between py-2 text-sm"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="size-3.5 text-muted-foreground" />
                          <span className="font-medium">{f.filename}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {formatBytes(f.size)}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground shrink-0">
                          {f.updated_at ? (
                            <RelativeTime iso={f.updated_at} />
                          ) : (
                            "—"
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No files yet.</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* EMPTY STATE */}
      {!selected && (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            <Search className="size-8 mx-auto mb-2 opacity-40" />
            <p>No clients available.</p>
          </CardContent>
        </Card>
      )}

      {/* EDIT MODAL */}
      {editing && selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-2xl max-h-[90vh] flex flex-col">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm flex items-center gap-2">
                <Edit3 className="size-4" />
                Edit Profile — {selected.nama}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 flex-1 overflow-auto">
              <Label className="text-xs">profile.md (markdown)</Label>
              <textarea
                value={draftProfile}
                onChange={(e) => setDraftProfile(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs min-h-[400px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="# Business Profile..."
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Tip: pertahankan header <code>## Business Context</code> +{" "}
                <code>**Type**</code> agar extractor tetap bekerja.
              </p>
            </CardContent>
            <div className="flex items-center justify-end gap-2 border-t p-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                <X className="size-3.5 mr-1" /> Cancel
              </Button>
              <Button size="sm" onClick={handleSave} disabled={saving}>
                {saving ? (
                  <RefreshCw className="size-3.5 mr-1 animate-spin" />
                ) : (
                  <Save className="size-3.5 mr-1" />
                )}
                Save
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: number;
}) {
  return (
    <button
      onClick={onClick}
      className={
        "inline-flex items-center gap-1.5 rounded-t-md px-3 py-1.5 text-xs font-medium transition-colors " +
        (active
          ? "border-b-2 border-primary text-foreground bg-background"
          : "text-muted-foreground hover:text-foreground border-b-2 border-transparent")
      }
    >
      {icon}
      {label}
      {badge !== undefined && (
        <span className="ml-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
          {badge}
        </span>
      )}
    </button>
  );
}

function ClientSelect({
  clients,
  value,
  onChange,
}: {
  clients: ClientMemory[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Label className="text-xs text-muted-foreground whitespace-nowrap">
        Client
      </Label>
      <select
        className="rounded-md border border-input bg-background px-3 py-1.5 text-sm min-w-[200px]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {clients.map((c) => (
          <option key={c.clientId} value={c.clientId}>
            {c.nama}
            {c.profile ? " ✓" : " (no profile)"}
          </option>
        ))}
      </select>
    </div>
  );
}

function MarkdownPanel({
  title,
  content,
  emptyText,
  compact = false,
}: {
  title: string;
  content: string | null;
  emptyText: string;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(!compact);
  if (!content) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <FileText className="size-4" /> {title}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <AlertTriangle className="size-4 text-amber-500" />
            {emptyText}
          </div>
        </CardContent>
      </Card>
    );
  }

  const preview = compact && !expanded ? content.slice(0, 600) : content;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center justify-between">
          <span className="flex items-center gap-2">
            <FileText className="size-4" /> {title}
          </span>
          {compact && (
            <button
              onClick={() => setExpanded((e) => !e)}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              {expanded ? (
                <>
                  <ChevronDown className="size-3" /> Collapse
                </>
              ) : (
                <>
                  <ChevronRight className="size-3" /> Expand
                </>
              )}
            </button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="prose prose-sm prose-slate dark:prose-invert max-w-none rounded-md bg-muted/30 p-4 overflow-x-auto">
          <MarkdownRenderer content={preview} />
        </div>
        {compact && !expanded && content.length > 600 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {content.length - 600} chars hidden. Click Expand to see all.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Lightweight markdown renderer using regex. No external dependencies.
 * Handles: # / ## / ### headers, - bullets, **bold**, `code`, code blocks.
 */
function MarkdownRenderer({ content }: { content: string }) {
  const lines = content.split("\n");
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];
  let codeKey = 0;
  let listBuffer: React.ReactNode[] = [];
  let listKey = 0;

  function flushList() {
    if (listBuffer.length > 0) {
      elements.push(
        <ul key={`list-${listKey++}`} className="my-2 ml-5 list-disc space-y-1">
          {listBuffer}
        </ul>,
      );
      listBuffer = [];
    }
  }

  function inline(text: string): React.ReactNode {
    const parts: React.ReactNode[] = [];
    let remaining = text;
    let key = 0;
    // Match **bold**, `code`, then plain text
    const regex = /(\*\*(.+?)\*\*|`([^`]+)`)/g;
    let lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(remaining)) !== null) {
      if (m.index > lastIndex) {
        parts.push(remaining.slice(lastIndex, m.index));
      }
      if (m[2]) {
        parts.push(<strong key={`b-${key++}`}>{m[2]}</strong>);
      } else if (m[3]) {
        parts.push(
          <code
            key={`c-${key++}`}
            className="rounded bg-muted px-1 py-0.5 font-mono text-xs"
          >
            {m[3]}
          </code>,
        );
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < remaining.length) {
      parts.push(remaining.slice(lastIndex));
    }
    return parts;
  }

  lines.forEach((line, idx) => {
    if (line.startsWith("```")) {
      if (inCodeBlock) {
        flushList();
        elements.push(
          <pre
            key={`code-${codeKey++}`}
            className="my-2 overflow-x-auto rounded bg-slate-950 p-3 text-xs text-slate-100"
          >
            <code>{codeBuffer.join("\n")}</code>
          </pre>,
        );
        codeBuffer = [];
        inCodeBlock = false;
      } else {
        flushList();
        inCodeBlock = true;
      }
      return;
    }
    if (inCodeBlock) {
      codeBuffer.push(line);
      return;
    }

    const h1 = line.match(/^#\s+(.+)$/);
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    const bullet = line.match(/^[\-\*]\s+(.+)$/);
    const tableRow = line.match(/^\|(.+)\|$/);

    if (h1) {
      flushList();
      elements.push(
        <h1 key={idx} className="mt-2 mb-2 text-xl font-bold">
          {inline(h1[1])}
        </h1>,
      );
    } else if (h2) {
      flushList();
      elements.push(
        <h2 key={idx} className="mt-3 mb-1.5 text-base font-semibold">
          {inline(h2[1])}
        </h2>,
      );
    } else if (h3) {
      flushList();
      elements.push(
        <h3 key={idx} className="mt-2 mb-1 text-sm font-semibold">
          {inline(h3[1])}
        </h3>,
      );
    } else if (bullet) {
      listBuffer.push(<li key={`li-${idx}`}>{inline(bullet[1])}</li>);
    } else if (tableRow) {
      flushList();
      const cells = tableRow[1].split("|").map((c) => c.trim());
      // Skip separator rows like |---|---|
      if (cells.every((c) => /^:?-+:?$/.test(c))) return;
      elements.push(
        <div
          key={idx}
          className="my-1 grid grid-cols-[auto_1fr_auto] gap-2 text-xs"
        >
          {cells.map((c, ci) => (
            <span key={ci} className={ci === 0 ? "font-medium" : ""}>
              {inline(c)}
            </span>
          ))}
        </div>,
      );
    } else if (line.trim() === "") {
      flushList();
      elements.push(<div key={idx} className="h-1" />);
    } else if (line.trim().startsWith("*") && line.trim().endsWith("*")) {
      flushList();
      const inner = line.trim().slice(1, -1);
      elements.push(
        <p
          key={idx}
          className="my-1 text-xs italic text-muted-foreground"
        >
          {inline(inner)}
        </p>,
      );
    } else {
      flushList();
      elements.push(
        <p key={idx} className="my-1 leading-relaxed">
          {inline(line)}
        </p>,
      );
    }
  });
  flushList();
  if (inCodeBlock && codeBuffer.length > 0) {
    elements.push(
      <pre
        key={`code-final`}
        className="my-2 overflow-x-auto rounded bg-slate-950 p-3 text-xs text-slate-100"
      >
        <code>{codeBuffer.join("\n")}</code>
      </pre>,
    );
  }

  return <>{elements}</>;
}