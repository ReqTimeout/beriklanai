"use client";

import { Fragment, useMemo, useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Activity,
  AlertTriangle,
  AlertOctagon,
  Info,
  Search,
  RefreshCw,
  Building2,
  Server,
  FileText,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  Users,
  Terminal,
  Timer,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ActivityEvent, ActivitySummary, LogSnapshot } from "@/lib/api/types";
import { KpiCard, PageHeader, RelativeTime } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";

interface ActivityShellProps {
  events: ActivityEvent[];
  summary: ActivitySummary;
  logSnapshots: Record<string, LogSnapshot>;
  timestamp: string;
  initialSeverity: string;
  initialStatus: string;
  initialEventType: string;
  initialSource: string;
}

type GroupKey = "all" | "worker" | "cron" | "user" | "system";

const GROUP_LABEL: Record<GroupKey, string> = {
  all: "All",
  worker: "Worker Events",
  cron: "Cron Events",
  user: "User Actions",
  system: "System Events",
};

const GROUP_ICON: Record<GroupKey, React.ReactNode> = {
  all: null,
  worker: <Terminal className="h-3.5 w-3.5" />,
  cron: <Timer className="h-3.5 w-3.5" />,
  user: <Users className="h-3.5 w-3.5" />,
  system: <Settings className="h-3.5 w-3.5" />,
};

function getGroup(ev: ActivityEvent): GroupKey {
  const t = ev.event_type.toLowerCase();
  if (t.includes("worker") || t.includes("cns") || t.includes("watchdog") || t.includes("delegated")) return "worker";
  if (t.includes("cron") || t.includes("scheduler") || t.includes("executor")) return "cron";
  if (t.includes("user") || t.includes("admin") || t.includes("approval") || t.includes("queue") || t.includes("report") || t.includes("auth") || t.includes("login")) return "user";
  return "system";
}

export function ActivityShell({
  events,
  summary,
  logSnapshots,
  timestamp,
  initialSeverity,
  initialStatus,
  initialEventType,
  initialSource,
}: ActivityShellProps) {
  const router = useRouter();
  const [group, setGroup] = useState<GroupKey>("all");
  const [severity, setSeverity] = useState(initialSeverity);
  const [status, setStatus] = useState(initialStatus || "open");
  const [eventTypeFilter, setEventTypeFilter] = useState(initialEventType);
  const [sourceFilter, setSourceFilter] = useState(initialSource);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { ok: wsOk } = useWSStatus();

  const filtered = useMemo(() => {
    let list = events;
    if (group !== "all") list = list.filter((ev) => getGroup(ev) === group);
    if (severity) list = list.filter((ev) => ev.severity === severity);
    if (status && status !== "all") list = list.filter((ev) => ev.status === status);
    if (eventTypeFilter) list = list.filter((ev) => ev.event_type.toLowerCase().includes(eventTypeFilter.toLowerCase()));
    if (sourceFilter) list = list.filter((ev) => (ev.source || "").toLowerCase().includes(sourceFilter.toLowerCase()));
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter((ev) =>
        ev.summary.toLowerCase().includes(q) ||
        ev.event_type.toLowerCase().includes(q) ||
        (ev.client_name || "").toLowerCase().includes(q) ||
        (ev.source || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [events, group, severity, status, eventTypeFilter, sourceFilter, searchQuery]);

  const groupCounts = useMemo(() => {
    const counts: Record<GroupKey, number> = { all: events.length, worker: 0, cron: 0, user: 0, system: 0 };
    for (const ev of events) {
      const g = getGroup(ev);
      counts[g] = (counts[g] || 0) + 1;
    }
    return counts;
  }, [events]);

  const paged = useMemo(
    () => filtered.slice(page * 30, (page + 1) * 30),
    [filtered, page],
  );
  const totalPages = Math.ceil(filtered.length / 30);

  useEffect(() => {
    if (autoRefresh && !wsOk) {
      const id = setInterval(() => router.refresh(), 10000);
      return () => clearInterval(id);
    }
  }, [autoRefresh, wsOk, router]);

  useWSChannel("events", useCallback((data: unknown) => {
    const d = data as { action?: string; events?: any[] };
    if (d.action === "events-sync") {
      router.refresh();
    }
  }, [router]));

  const toggleExpand = useCallback((id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const totalOpen = summary.open_by_severity.critical + summary.open_by_severity.warning + summary.open_by_severity.info;
  const typeEntries = Object.entries(summary.events_per_type).sort((a, b) => b[1] - a[1]).slice(0, 6);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Activity"
        description={`${totalOpen} open events · ${events.length} loaded`}
        icon={<Activity className="text-muted-foreground size-5" />}
        breadcrumbs={[{ label: "Dashboard", href: "/admin/dashboard" }, { label: "Activity" }]}
        actions={
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
              <Switch size="sm" checked={autoRefresh} onChange={() => setAutoRefresh(!autoRefresh)} />
              Auto {autoRefresh ? "10s" : "off"}
            </label>
            <Button size="sm" variant="outline" onClick={() => router.refresh()} disabled={autoRefresh}>
              <RefreshCw className={cn("h-3.5 w-3.5 mr-1", autoRefresh && "opacity-50")} />
              Refresh
            </Button>
          </div>
        }
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara baca Activity Log"
        steps={[
          {
            emoji: "1",
            title: "Cek KPI severity (critical/warning/info)",
            description: "Critical = butuh action. Warning = monitor. Info = FYI saja.",
          },
          {
            emoji: "2",
            title: "Filter by source (worker/cron/user/system)",
            description: "Worker = automated job. Cron = scheduled. User = manual. System = internal event.",
          },
          {
            emoji: "3",
            title: "Cari pola: error yang sama berulang",
            description: "Kalau event yang sama muncul > 3x dalam 1 jam = biasanya ada root cause belum di-fix.",
          },
        ]}
        tips={[
          "Activity log retention: 90 hari. Export manual kalau perlu long-term audit.",
          "Untuk real-time event, pakai Live Activity di Dashboard.",
          "Filter 'worker' = biasanya paling noisy. Filter 'user' = paling few, paling penting.",
        ]}
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Critical" value={summary.open_by_severity.critical} icon={<AlertOctagon className="h-4 w-4 text-destructive" />} tone={summary.open_by_severity.critical > 0 ? "bad" : "default"} />
        <KpiCard label="Warning" value={summary.open_by_severity.warning} icon={<AlertTriangle className="h-4 w-4 text-warning" />} tone={summary.open_by_severity.warning > 0 ? "warn" : "default"} />
        <KpiCard label="Info" value={summary.open_by_severity.info} icon={<Info className="h-4 w-4 text-sky-500" />} />
        <KpiCard label="Total" value={summary.total_returned} icon={<FileText className="h-4 w-4" />} />
      </div>

      {/* Group tabs */}
      <div className="flex gap-1 border-b">
        {(["all", "worker", "cron", "user", "system"] as const).map((g) => (
          <button
            key={g}
            className={`px-3 py-2 text-sm flex items-center gap-1 border-b-2 -mb-px ${
              group === g
                ? "border-primary font-medium"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => { setGroup(g); setPage(0); }}
          >
            {GROUP_ICON[g]}
            {GROUP_LABEL[g]}
            <Badge variant="secondary" className="text-xs ml-0.5">{groupCounts[g]}</Badge>
          </button>
        ))}
      </div>

      {/* Type & source summary */}
      {(typeEntries.length > 0 || summary.sources.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {typeEntries.length > 0 && (
            <Card>
              <CardHeader className="py-3">
                <CardTitle className="text-sm">Top event types (open)</CardTitle>
              </CardHeader>
              <CardContent className="p-3 pt-0 space-y-1">
                {typeEntries.map(([t, c]) => (
                  <div key={t} className="flex items-center justify-between text-xs">
                    <button className="font-mono hover:underline text-left" onClick={() => { setEventTypeFilter(t); setPage(0); }}>
                      {t}
                    </button>
                    <Badge variant="secondary" className="text-xs">{c}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
          {summary.sources.length > 0 && (
            <Card>
              <CardHeader className="py-3">
                <CardTitle className="text-sm">Top sources (open)</CardTitle>
              </CardHeader>
              <CardContent className="p-3 pt-0 space-y-1">
                {summary.sources.map((s) => (
                  <div key={s.source} className="flex items-center justify-between text-xs">
                    <button className="font-mono hover:underline text-left flex items-center gap-1" onClick={() => { setSourceFilter(s.source); setPage(0); }}>
                      <Server className="h-3 w-3" />
                      {s.source}
                    </button>
                    <Badge variant="secondary" className="text-xs">{s.count}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Filter bar */}
      <Card>
        <CardContent className="p-3">
          <div className="flex flex-col gap-2">
            <div className="flex flex-col md:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }} placeholder="Search summary, type, client, source…" className="pl-8 h-8 text-sm" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground uppercase">Type:</span>
                <select
                  value={eventTypeFilter}
                  onChange={(e) => { setEventTypeFilter(e.target.value); setPage(0); }}
                  className="h-7 text-xs rounded-md border border-input bg-background px-2"
                >
                  <option value="">All types</option>
                  {typeEntries.map(([t]) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground uppercase">Source:</span>
                <select
                  value={sourceFilter}
                  onChange={(e) => { setSourceFilter(e.target.value); setPage(0); }}
                  className="h-7 text-xs rounded-md border border-input bg-background px-2"
                >
                  <option value="">All sources</option>
                  {summary.sources.map((s) => <option key={s.source} value={s.source}>{s.source}</option>)}
                </select>
              </div>
              <div className="flex gap-1 flex-wrap items-center">
                <span className="text-xs text-muted-foreground uppercase">Severity:</span>
                {(["", "critical", "warning", "info"] as const).map((s) => (
                  <Button key={s || "any"} size="sm" variant={severity === s ? "default" : "outline"} className="h-7 text-xs" onClick={() => { setSeverity(s); setPage(0); }}>
                    {s || "any"}
                  </Button>
                ))}
              </div>
              <div className="flex gap-1 flex-wrap items-center">
                <span className="text-xs text-muted-foreground uppercase">Status:</span>
                {(["open", "resolved", "dismissed", "all"] as const).map((s) => (
                  <Button key={s} size="sm" variant={status === s ? "default" : "outline"} className="h-7 text-xs" onClick={() => { setStatus(s); setPage(0); }}>
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Events table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Activity events</caption>
              <thead>
                <tr className="border-b text-left">
                  <th scope="col" className="px-2 py-2 w-8" />
                  <th scope="col" className="px-3 py-2 font-medium">Event</th>
                  <th scope="col" className="px-3 py-2 font-medium">Severity</th>
                  <th scope="col" className="px-3 py-2 font-medium">Client</th>
                  <th scope="col" className="px-3 py-2 font-medium">Source</th>
                  <th scope="col" className="px-3 py-2 font-medium">Count</th>
                  <th scope="col" className="px-3 py-2 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center py-8 text-muted-foreground">
                      No events match the current filter
                    </td>
                  </tr>
                )}
                {paged.map((ev) => {
                  const isOpen = expanded.has(ev.id);
                  return (
                    <Fragment key={`frag-${ev.id}`}>
                      <tr
                        key={`row-${ev.id}`}
                        className={`border-b last:border-0 cursor-pointer hover:bg-muted/30 ${
                          ev.severity === "critical" && ev.status === "open"
                            ? "bg-destructive/5/30 dark:bg-destructive/10"
                            : ev.severity === "warning" && ev.status === "open"
                              ? "bg-warning/5/20 dark:bg-warning/5"
                              : ""
                        }`}
                        onClick={() => toggleExpand(ev.id)}
                      >
                        <td className="px-2 py-2 text-muted-foreground">
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-mono text-xs">{ev.event_type}</div>
                          <div className="text-xs text-muted-foreground line-clamp-1 max-w-md">{ev.summary}</div>
                        </td>
                        <td className="px-3 py-2">
                          <SeverityBadge severity={ev.severity} status={ev.status} />
                        </td>
                        <td className="px-3 py-2">
                          {ev.client_name ? (
                            <span className="inline-flex items-center gap-1 text-xs">
                              <Building2 className="h-3 w-3 text-muted-foreground" />
                              <span className="truncate max-w-[160px]">{ev.client_name}</span>
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {ev.source ? (
                            <Badge variant="outline" className="text-xs font-mono">{ev.source}</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {ev.occurrence_count > 1 ? (
                            <Badge variant="secondary" className="text-xs">×{ev.occurrence_count}</Badge>
                          ) : (
                            <span className="text-muted-foreground">1</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          <RelativeTime iso={ev.last_seen_at} />
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`exp-${ev.id}`} className="bg-muted/30">
                          <td />
                          <td colSpan={6} className="px-3 py-2">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                              <div>
                                <div className="text-xs uppercase text-muted-foreground mb-1">Event ID</div>
                                <div className="font-mono break-all">{ev.event_id}</div>
                              </div>
                              <div>
                                <div className="text-xs uppercase text-muted-foreground mb-1">Impact score</div>
                                <div>{ev.impact_score}</div>
                              </div>
                              <div>
                                <div className="text-xs uppercase text-muted-foreground mb-1">Detected at</div>
                                <div>{ev.detected_at}</div>
                              </div>
                              <div>
                                <div className="text-xs uppercase text-muted-foreground mb-1">Last seen</div>
                                <div>{ev.last_seen_at}</div>
                              </div>
                              {ev.acknowledged_at && (
                                <div className="md:col-span-2">
                                  <div className="text-xs uppercase text-muted-foreground mb-1">Acknowledged</div>
                                  <div>{ev.acknowledged_by || "—"} @ {ev.acknowledged_at}</div>
                                  {ev.acknowledged_note && <div className="text-xs mt-0.5">{ev.acknowledged_note}</div>}
                                </div>
                              )}
                              {ev.payload_json && (
                                <div className="md:col-span-2">
                                  <div className="text-xs uppercase text-muted-foreground mb-1">Payload</div>
                                  <pre className="text-xs font-mono bg-background border rounded p-2 whitespace-pre-wrap break-all max-h-48 overflow-auto">
                                    {tryFormatJson(ev.payload_json)}
                                  </pre>
                                </div>
                              )}
                              {ev.client_id && (
                                <div className="md:col-span-2 flex gap-2">
                                  <a href={`/admin/clients?focus=${encodeURIComponent(ev.client_id)}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                                    <ExternalLink className="h-3 w-3" />
                                    Open client page
                                  </a>
                                </div>
                              )}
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
          {totalPages > 1 && (
            <div className="border-t p-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>Page {page + 1} of {totalPages} · {filtered.length} events</span>
              <div className="flex gap-1">
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Prev</Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Next</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Log snapshots */}
      {Object.keys(logSnapshots).length > 0 && (
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Log file snapshots
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0 space-y-3">
            {Object.entries(logSnapshots).map(([name, snap]) => (
              <div key={name} className="rounded-md border bg-muted/30 p-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-medium">{name}</span>
                  <span className="text-muted-foreground">{(snap.size_bytes / 1024).toFixed(1)} KB · last 5 lines</span>
                </div>
                <pre className="mt-1 text-[10.5px] font-mono whitespace-pre-wrap break-all max-h-32 overflow-auto">
                  {snap.tail_lines.join("\n")}
                </pre>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SeverityBadge({ severity, status }: { severity: string; status: string }) {
  if (status === "resolved") return <Badge variant="secondary" className="text-xs">resolved</Badge>;
  if (status === "dismissed") return <Badge variant="outline" className="text-xs">dismissed</Badge>;
  if (severity === "critical") return <Badge variant="destructive" className="text-xs">critical</Badge>;
  if (severity === "warning") return <Badge variant="secondary" className="text-xs bg-warning/10 text-warning dark:bg-warning/30 dark:text-warning/80">warning</Badge>;
  return <Badge variant="outline" className="text-xs">info</Badge>;
}

function tryFormatJson(raw: string): string {
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
}
