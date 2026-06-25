"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  History,
  AlertTriangle,
  CheckCircle2,
  Search,
  ChevronDown,
  ChevronRight,
  Clock,
  ScrollText,
} from "lucide-react";
import type { JobRun, JobsSummary } from "@/lib/api/types";
import { KpiCard, RelativeTime, PageHeader } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

interface JobsShellProps {
  jobs: JobRun[];
  summary: JobsSummary;
  timestamp: string;
  initialTask: string;
  initialStatus: string;
}

const PAGE_SIZE = 50;

export function JobsShell({ jobs, summary, timestamp, initialTask, initialStatus }: JobsShellProps) {
  const router = useRouter();
  const [q, setQ] = useState(initialTask);
  const [status, setStatus] = useState(initialStatus || "all");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const filtered = useMemo(() => {
    return jobs.filter((j) => {
      if (status !== "all" && j.status !== status) return false;
      if (q && !j.task.toLowerCase().includes(q.toLowerCase())) return false;
      return true;
    });
  }, [jobs, q, status]);

  const paged = useMemo(() => {
    return filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  }, [filtered, page]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);

  // Group by task for the unique-task summary
  const taskSummary = useMemo(() => {
    const map = new Map<string, { total: number; failed: number }>();
    for (const j of filtered) {
      const cur = map.get(j.task) || { total: 0, failed: 0 };
      cur.total += 1;
      if (j.status === "failed") cur.failed += 1;
      map.set(j.task, cur);
    }
    return [...map.entries()].sort((a, b) => b[1].failed - a[1].failed).slice(0, 8);
  }, [filtered]);

  function applyFilter() {
    const params = new URLSearchParams();
    if (q) params.set("task", q);
    if (status !== "all") params.set("status", status);
    router.push(`/admin/jobs?${params.toString()}`);
  }

  function toggleExpand(idx: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <PageHeader
        title="Job History"
        description={`${summary.total_in_cache} runs · ${summary.unique_tasks} unique tasks`}
        icon={<ScrollText className="text-muted-foreground size-5" />}
        breadcrumbs={[{ label: "Work", href: "/admin/jobs" }, { label: "Job History" }]}
      />

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara baca Job History"
        steps={[
          {
            emoji: "1",
            title: "Cek KPI di atas (Total/Success/Failed)",
            description: "Success 24h vs Failed 24h = health check overall. Failed > 10% = ada masalah sistemik.",
          },
          {
            emoji: "2",
            title: "Lihat 'Top failing tasks' kalau ada",
            description: "Card merah nunjukin task yang paling sering gagal. Biasanya perlu investigasi code/config.",
          },
          {
            emoji: "3",
            title: "Cek table run history",
            description: "Klik row untuk lihat detail run: status, duration, error message. Bisa sort/filter.",
          },
          {
            emoji: "4",
            title: "Cari pattern: cron tertentu, client tertentu, atau error tertentu",
            description: "Pakai search + filter. Misalnya: filter task='sync-ads' untuk lihat semua sync history.",
          },
        ]}
        tips={[
          "Job history biasanya auto-archive setelah 30 hari. Export manual kalau perlu long-term.",
          "Failed job ≠ dead letter. Job failed = retry-able. Dead letter = sudah retry-exhausted.",
          "Untuk reset job history, hubungi tim untuk manual cleanup database.",
        ]}
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Total runs (cache)" value={summary.total_in_cache} icon={<History className="h-4 w-4" />} />
        <KpiCard label="Success" value={summary.success_24h} icon={<CheckCircle2 className="h-4 w-4 text-success" />} tone="ok" />
        <KpiCard label="Failed" value={summary.failed_24h} icon={<AlertTriangle className="h-4 w-4 text-destructive" />} tone={summary.failed_24h > 0 ? "bad" : "default"} />
        <KpiCard label="Unique tasks" value={summary.unique_tasks} icon={<Clock className="h-4 w-4" />} />
      </div>

      {/* Top failing tasks */}
      {taskSummary.length > 0 && taskSummary[0][1].failed > 0 && (
        <Card className="border-destructive/30 dark:border-destructive/80/60">
          <CardHeader className="bg-destructive/5/50 dark:bg-destructive/10">
            <CardTitle className="text-base flex items-center gap-2 text-destructive dark:text-destructive/80">
              <AlertTriangle className="h-4 w-4" />
              Top failing tasks
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 space-y-2">
            {taskSummary.filter(([, s]) => s.failed > 0).map(([task, s]) => (
              <div key={task} className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60 bg-card">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">{task}</span>
                  <Badge variant="destructive" className="text-xs">
                    {s.failed} failed
                  </Badge>
                  <span className="text-xs text-muted-foreground">{s.total} total</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => {
                    setQ(task);
                    setStatus("failed");
                    setPage(0);
                  }}
                >
                  View failures
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Filter bar */}
      <Card>
        <CardContent className="p-3">
          <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && applyFilter()}
                placeholder="Filter by task name…"
                className="pl-8 h-8 text-sm"
              />
            </div>
            <div className="flex gap-1">
              {(["all", "success", "failed"] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={status === s ? "default" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => {
                    setStatus(s);
                    setPage(0);
                  }}
                >
                  {s}
                </Button>
              ))}
            </div>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={applyFilter}>
              Apply
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Job list */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="px-2 py-2 w-8" />
                  <th className="px-3 py-2 font-medium">Task</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Started</th>
                  <th className="px-3 py-2 font-medium">Completed</th>
                </tr>
              </thead>
              <tbody>
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-8 text-muted-foreground">
                      No jobs match the current filter
                    </td>
                  </tr>
                )}
                {paged.map((j, idx) => {
                  const isOpen = expanded.has(idx);
                  const hasError = !!j.error;
                  return (
                    <>
                      <tr
                        key={`row-${page}-${idx}`}
                        className={`border-b last:border-0 cursor-pointer hover:bg-muted/30 ${
                          j.status === "failed" ? "bg-destructive/5/30 dark:bg-destructive/5" : ""
                        }`}
                        onClick={() => hasError && toggleExpand(idx)}
                      >
                        <td className="px-2 py-2 text-muted-foreground">
                          {hasError ? (
                            isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />
                          ) : null}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs">{j.task}</td>
                        <td className="px-3 py-2">
                          {j.status === "success" ? (
                            <Badge variant="secondary" className="text-xs bg-success/10 text-success dark:bg-success/30 dark:text-success/80">
                              <CheckCircle2 className="h-3 w-3 mr-0.5" />success
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="text-xs">failed</Badge>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {j.started_at ? <RelativeTime iso={j.started_at} /> : "—"}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {j.completed_at ? <RelativeTime iso={j.completed_at} /> : "—"}
                        </td>
                      </tr>
                      {isOpen && hasError && (
                        <tr key={`err-${page}-${idx}`} className="bg-destructive/5/60 dark:bg-destructive/20">
                          <td />
                          <td colSpan={4} className="px-3 py-2">
                            <pre className="text-xs font-mono text-destructive dark:text-destructive/80 whitespace-pre-wrap break-words">
                              {j.error}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Pagination */}
          {totalPages > 1 && (
            <div className="border-t p-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Page {page + 1} of {totalPages} · {filtered.length} jobs
              </span>
              <div className="flex gap-1">
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                  Prev
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


