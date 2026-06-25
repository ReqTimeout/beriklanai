"use client";

import { useState } from "react";
import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  AlertTriangle,
  Target,
  TrendingUp,
  ChevronDown,
  ChevronRight,
  Clock,
  XCircle,
  ListChecks,
  Lightbulb,
} from "lucide-react";
import type {
  Playbook,
  PlaybookPattern,
  PlaybookApplication,
  PlaybooksSummary,
  PlaybookStrategy,
} from "@/lib/api/types";
import { PageHeader, RelativeTime } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

interface PlaybooksShellProps {
  playbooks: Playbook[];
  patterns: PlaybookPattern[];
  applications: PlaybookApplication[];
  summary: PlaybooksSummary;
  timestamp: string;
  initialNiche: string;
  initialPatternStatus: string;
}

export function PlaybooksShell({
  playbooks,
  patterns,
  applications,
  summary,
  timestamp,
  initialNiche,
  initialPatternStatus,
}: PlaybooksShellProps) {
  const router = useRouter();
  const [niche, setNiche] = useState(initialNiche);
  const [patternStatus, setPatternStatus] = useState(initialPatternStatus);
  const [tab, setTab] = useState<"playbooks" | "patterns" | "applications">("playbooks");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  function applyFilter() {
    const params = new URLSearchParams();
    if (niche) params.set("niche", niche);
    if (patternStatus) params.set("pattern_status", patternStatus);
    router.push(`/admin/intel/playbooks?${params.toString()}`);
  }

  function toggle(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const niches = summary.niches.map((n) => n.niche);
  const winRatePct = (rate: number) => `${Math.round(rate)}%`;

  const pbStatus = (summary.playbook_total ?? 0) > 0
    ? `🟢 ${summary.playbook_total} playbooks tersedia`
    : `Belum ada playbook. Buat yuk!`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <BookOpen className="size-3.5" />
            <span>Intelligence</span>
            <span className="text-border">/</span>
            <span>Playbooks</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Playbook Library
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{pbStatus}</p>
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Playbook Library"
        steps={[
          {
            emoji: "1",
            title: "Lihat KPI: total, winning, applied",
            description: "Total playbooks, berapa yang winning pattern, berapa yang sudah applied ke client.",
          },
          {
            emoji: "2",
            title: "Filter by niche atau pattern status",
            description: "Pilih niche (Property, Tourism, dll) atau status (winning/mixed/learning). Hemat waktu.",
          },
          {
            emoji: "3",
            title: "Klik playbook → lihat detail pattern",
            description: "Detail berisi: trigger, expected outcome, evidence, required data. Cek confidence score.",
          },
          {
            emoji: "4",
            title: "Apply ke client",
            description: "Pilih client, klik 'Apply'. System akan bikin queue items berdasarkan playbook ini.",
          },
        ]}
        tips={[
          "Winning pattern = sudah terbukti 3x di niche. Confidence tinggi.",
          "Learning pattern = baru 1-2x, masih eksperimen. Apply dengan monitoring ketat.",
          "Buat playbook baru: hubungi tim Brain untuk generate dari data existing.",
        ]}
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="Total playbooks"
          value={summary.playbook_total}
          icon={<BookOpen className="h-4 w-4 text-blue-500" />}
        />
        <KpiCard
          label="Winning patterns"
          value={summary.pattern_by_status.winning ?? 0}
          icon={<CheckCircle2 className="h-4 w-4 text-success" />}
          tone="ok"
        />
        <KpiCard
          label="Avg confidence"
          value={`${Math.round((summary.avg_confidence || 0) * 100)}%`}
          icon={<Target className="h-4 w-4 text-violet-500" />}
          tone={(summary.avg_confidence || 0) >= 0.7 ? "ok" : "warn"}
        />
        <KpiCard
          label="Learning patterns"
          value={summary.pattern_by_status.learning ?? 0}
          icon={<Brain className="h-4 w-4 text-warning" />}
        />
      </div>

      {/* Failure pattern (if any) */}
      {(summary.pattern_by_status.failed ?? 0) > 0 && (
        <Card className="border-destructive/30 dark:border-destructive/80/60">
          <CardHeader className="bg-destructive/5/50 dark:bg-destructive/10 py-3">
            <CardTitle className="text-sm flex items-center gap-2 text-destructive dark:text-destructive/80">
              <AlertTriangle className="h-4 w-4" />
              {summary.pattern_by_status.failed} failed patterns
            </CardTitle>
          </CardHeader>
        </Card>
      )}

      {/* Filter bar */}
      <Card>
        <CardContent className="p-3">
          <div className="flex flex-col gap-2">
            <div className="flex flex-col md:flex-row gap-2">
              <div className="relative flex-1">
                <Input
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && applyFilter()}
                  placeholder="Niche contains…"
                  className="h-8 text-sm"
                />
              </div>
              <div className="flex gap-1 flex-wrap items-center">
                <span className="text-xs text-muted-foreground uppercase">Pattern status:</span>
                {(["", "winning", "learning", "failed", "retired"] as const).map((s) => (
                  <Button
                    key={`ps-${s || "any"}`}
                    size="sm"
                    variant={patternStatus === s ? "default" : "outline"}
                    className="h-7 text-xs"
                    onClick={() => setPatternStatus(s)}
                  >
                    {s || "any"}
                  </Button>
                ))}
              </div>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={applyFilter}>
                Apply
              </Button>
            </div>
            {niches.length > 0 && (
              <div className="flex flex-wrap gap-1 items-center">
                <span className="text-xs text-muted-foreground uppercase">Quick niche:</span>
                {niches.map((n) => (
                  <Button
                    key={`niche-${n}`}
                    size="sm"
                    variant={niche === n ? "default" : "ghost"}
                    className="h-6 text-xs px-2 font-mono"
                    onClick={() => setNiche(niche === n ? "" : n)}
                  >
                    {n}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Tab switcher */}
      <div className="flex gap-1 border-b" role="tablist">
        {(
          [
            { k: "playbooks" as const, label: "Playbooks", count: playbooks.length, icon: BookOpen },
            { k: "patterns" as const, label: "Patterns", count: patterns.length, icon: Lightbulb },
            { k: "applications" as const, label: "Applications", count: applications.length, icon: ListChecks },
          ]
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.k}
              role="tab"
              aria-selected={tab === t.k}
              className={`px-3 py-2 text-sm flex items-center gap-1 border-b-2 -mb-px ${
                tab === t.k
                  ? "border-primary font-medium"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setTab(t.k)}
              onKeyDown={(e) => {
                const pbTabs = [
                  { k: "playbooks" as const },
                  { k: "patterns" as const },
                  { k: "applications" as const },
                ];
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
                e.preventDefault();
                const idx = pbTabs.findIndex((x) => x.k === tab);
                let next = idx;
                if (e.key === "ArrowRight") next = (idx + 1) % pbTabs.length;
                else if (e.key === "ArrowLeft") next = (idx - 1 + pbTabs.length) % pbTabs.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = pbTabs.length - 1;
                setTab(pbTabs[next].k);
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label} ({t.count})
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      {tab === "playbooks" && (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="px-2 py-2 w-8" />
                    <th className="px-3 py-2 font-medium">Niche</th>
                    <th className="px-3 py-2 font-medium">Title</th>
                    <th className="px-3 py-2 font-medium">Division</th>
                    <th className="px-3 py-2 font-medium text-right">Clients</th>
                    <th className="px-3 py-2 font-medium text-right">Win rate</th>
                    <th className="px-3 py-2 font-medium">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {playbooks.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-8 text-muted-foreground">
                        No playbooks match the current filter
                      </td>
                    </tr>
                  )}
                  {playbooks.map((p) => {
                    const isOpen = expanded.has(p.id);
                    let strategies: PlaybookStrategy[] = [];
                    let meta: Record<string, unknown> = {};
                    try {
                      strategies = JSON.parse(p.strategies_json || "[]");
                    } catch {
                      strategies = [];
                    }
                    try {
                      meta = JSON.parse(p.metadata_json || "{}");
                    } catch {
                      meta = {};
                    }
                    return (
                      <Fragment key={p.id}>
                        <tr
                          className="border-b last:border-0 cursor-pointer hover:bg-muted/30"
                          onClick={() => toggle(p.id)}
                        >
                          <td className="px-2 py-2 text-muted-foreground">
                            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant="secondary" className="text-xs font-mono">{p.niche}</Badge>
                          </td>
                          <td className="px-3 py-2 text-xs font-medium">{p.title}</td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">{p.division}</td>
                          <td className="px-3 py-2 text-xs text-right">{p.client_count}</td>
                          <td className="px-3 py-2 text-xs text-right">
                            <span
                              className={
                                p.win_rate >= 70
                                  ? "text-success dark:text-success/80 font-medium"
                                  : p.win_rate >= 40
                                    ? "text-warning dark:text-warning/80"
                                    : "text-muted-foreground"
                              }
                            >
                              {winRatePct(p.win_rate)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            <ClientRelativeTime iso={p.updated_at} />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={7} className="bg-muted/20 px-3 py-3">
                              <div className="space-y-3">
                                {Object.keys(meta).length > 0 && (
                                  <div>
                                    <div className="text-xs text-muted-foreground uppercase mb-1">Metadata</div>
                                    <pre className="text-xs font-mono bg-background rounded border p-2 overflow-x-auto max-h-32">
                                      {JSON.stringify(meta, null, 2)}
                                    </pre>
                                  </div>
                                )}
                                <div>
                                  <div className="text-xs text-muted-foreground uppercase mb-1">
                                    Strategies ({strategies.length})
                                  </div>
                                  {strategies.length === 0 && (
                                    <p className="text-xs text-muted-foreground">No strategies parsed</p>
                                  )}
                                  {strategies.map((s, idx) => (
                                    <div
                                      key={idx}
                                      className="rounded border bg-background p-2 mb-2 last:mb-0"
                                    >
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-medium text-sm">{s.name}</span>
                                        {s.channel && (
                                          <Badge variant="outline" className="text-xs">{s.channel}</Badge>
                                        )}
                                        {s.priority && (
                                          <Badge
                                            variant={s.priority === "high" ? "destructive" : "secondary"}
                                            className="text-xs"
                                          >
                                            {s.priority}
                                          </Badge>
                                        )}
                                        {s.timelineWeeks && (
                                          <span className="text-xs text-muted-foreground">
                                            ~{s.timelineWeeks} weeks
                                          </span>
                                        )}
                                      </div>
                                      {s.description && (
                                        <p className="text-xs text-muted-foreground mt-1">{s.description}</p>
                                      )}
                                      {s.recommendations && s.recommendations.length > 0 && (
                                        <ul className="mt-2 space-y-1">
                                          {s.recommendations.map((r, i) => (
                                            <li key={i} className="text-xs flex gap-1.5">
                                              <ListChecks className="h-3 w-3 mt-0.5 text-muted-foreground shrink-0" />
                                              <span>{r}</span>
                                            </li>
                                          ))}
                                        </ul>
                                      )}
                                      {s.kpis && s.kpis.length > 0 && (
                                        <div className="mt-2 flex flex-wrap gap-1">
                                          <span className="text-xs text-muted-foreground uppercase">KPIs:</span>
                                          {s.kpis.map((k) => (
                                            <Badge key={k} variant="secondary" className="text-xs font-mono">
                                              {k}
                                            </Badge>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "patterns" && (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="px-2 py-2 w-8" />
                    <th className="px-3 py-2 font-medium">Pattern</th>
                    <th className="px-3 py-2 font-medium">Client</th>
                    <th className="px-3 py-2 font-medium text-right">Confidence</th>
                    <th className="px-3 py-2 font-medium text-right">Reps</th>
                    <th className="px-3 py-2 font-medium text-right">Succ/Fail</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {patterns.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-8 text-muted-foreground">
                        No patterns match the current filter
                      </td>
                    </tr>
                  )}
                  {patterns.map((p) => {
                    const isOpen = expanded.has(p.id);
                    const confidencePct = Math.round((p.confidence || 0) * 100);
                    return (
                      <Fragment key={p.id}>
                        <tr
                          className="border-b last:border-0 cursor-pointer hover:bg-muted/30"
                          onClick={() => toggle(p.id)}
                        >
                          <td className="px-2 py-2 text-muted-foreground">
                            {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </td>
                          <td className="px-3 py-2 text-xs max-w-md">
                            <span className="line-clamp-2">{p.pattern_text}</span>
                          </td>
                          <td className="px-3 py-2 text-xs">{p.client_name ?? p.client_id ?? "—"}</td>
                          <td className="px-3 py-2 text-xs text-right">
                            <span
                              className={
                                confidencePct >= 80
                                  ? "text-success dark:text-success/80 font-medium"
                                  : confidencePct >= 50
                                    ? "text-warning dark:text-warning/80"
                                    : "text-muted-foreground"
                              }
                            >
                              {confidencePct}%
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-right font-mono">{p.evidence_count}</td>
                          <td className="px-3 py-2 text-xs text-right font-mono">
                            <span className="text-success dark:text-success/80">{p.success_count}</span>
                            <span className="text-muted-foreground">/</span>
                            <span className="text-destructive dark:text-destructive/80">{p.failure_count}</span>
                          </td>
                          <td className="px-3 py-2">
                            <PatternStatusBadge status={p.pattern_status} />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={7} className="bg-muted/20 px-3 py-3">
                              <div className="space-y-2">
                                <div className="text-xs text-muted-foreground uppercase">Full pattern text</div>
                                <pre className="text-xs whitespace-pre-wrap font-mono bg-background rounded border p-2 max-h-40 overflow-auto">
                                  {p.pattern_text}
                                </pre>
                                {p.evidence && (
                                  <div>
                                    <div className="text-xs text-muted-foreground uppercase">Evidence</div>
                                    <pre className="text-xs font-mono bg-background rounded border p-2 overflow-x-auto max-h-32">
                                      {p.evidence}
                                    </pre>
                                  </div>
                                )}
                                <div className="text-xs text-muted-foreground grid grid-cols-2 md:grid-cols-4 gap-2">
                                  <div>Confirmed: {p.confirmed_at ?? "—"}</div>
                                  <div>Synced: {p.synced_to_playbook_at ?? "—"}</div>
                                  <div>Playbook ID: {p.playbook_id ?? "—"}</div>
                                  <div>Repeated: {p.times_repeated}x</div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "applications" && (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="px-3 py-2 font-medium">Client</th>
                    <th className="px-3 py-2 font-medium">Playbook</th>
                    <th className="px-3 py-2 font-medium">Outcome</th>
                    <th className="px-3 py-2 font-medium">Applied</th>
                    <th className="px-3 py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-8 text-muted-foreground">
                        No applications yet
                      </td>
                    </tr>
                  )}
                  {applications.map((a) => (
                    <tr key={a.id} className="border-b last:border-0">
                      <td className="px-3 py-2 text-xs">{a.client_name ?? a.client_id ?? "—"}</td>
                      <td className="px-3 py-2 text-xs font-mono text-muted-foreground">
                        #{a.playbook_id}
                      </td>
                      <td className="px-3 py-2">
                        <ApplicationOutcomeBadge outcome={a.outcome} />
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {a.applied_at ? <ClientRelativeTime iso={a.applied_at} /> : "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground max-w-md truncate">
                        {a.notes ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="text-xs text-muted-foreground text-right">
        Last refresh <ClientRelativeTime iso={timestamp} />
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon,
  tone = "default",
}: {
  label: string;
  value: number | string;
  icon: React.ReactNode;
  tone?: "default" | "ok" | "warn" | "bad";
}) {
  const toneClass =
    tone === "ok"
      ? "border-success/20 dark:border-success/80/60"
      : tone === "warn"
        ? "border-warning/30 dark:border-warning/80/60"
        : tone === "bad"
          ? "border-destructive/30 dark:border-destructive/80/60"
          : "";
  return (
    <Card className={toneClass}>
      <CardContent className="p-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{label}</span>
          {icon}
        </div>
        <div className="text-2xl font-semibold mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}

function PatternStatusBadge({ status }: { status: string }) {
  if (status === "winning") {
    return <Badge variant="secondary" className="text-xs bg-success/10 text-success dark:bg-success/30 dark:text-success/80"><CheckCircle2 className="h-3 w-3 mr-0.5" />winning</Badge>;
  }
  if (status === "learning") {
    return <Badge variant="secondary" className="text-xs bg-warning/10 text-warning dark:bg-warning/30 dark:text-warning/80"><Clock className="h-3 w-3 mr-0.5" />learning</Badge>;
  }
  if (status === "failed") {
    return <Badge variant="destructive" className="text-xs"><XCircle className="h-3 w-3 mr-0.5" />failed</Badge>;
  }
  if (status === "retired") {
    return <Badge variant="outline" className="text-xs">retired</Badge>;
  }
  return <Badge variant="secondary" className="text-xs">{status}</Badge>;
}

function ApplicationOutcomeBadge({ outcome }: { outcome: string | null }) {
  if (!outcome) return <span className="text-muted-foreground text-xs">—</span>;
  if (outcome === "success" || outcome === "won") {
    return <Badge variant="secondary" className="text-xs bg-success/10 text-success dark:bg-success/30 dark:text-success/80"><TrendingUp className="h-3 w-3 mr-0.5" />{outcome}</Badge>;
  }
  if (outcome === "failed" || outcome === "lost") {
    return <Badge variant="destructive" className="text-xs"><XCircle className="h-3 w-3 mr-0.5" />{outcome}</Badge>;
  }
  return <Badge variant="secondary" className="text-xs">{outcome}</Badge>;
}

// Thin wrapper around the shared hydration-safe RelativeTime component.
function ClientRelativeTime({ iso }: { iso: string | null }) {
  return <RelativeTime iso={iso} />;
}
