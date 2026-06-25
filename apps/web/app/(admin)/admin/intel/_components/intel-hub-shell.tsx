"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  Brain,
  Search,
  BookOpen,
  BarChart3,
  Award,
  Cpu,
  DollarSign,
  Sparkles,
  ArrowRight,
  Activity,
  Target,
  Users,
  Compass,
  Library,
  FileText,
  HelpCircle,
  Layers,
  TrendingUp,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Zap,
  Network,
  Database,
  ArrowUpRight,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHero, MetricGrid, MetricCard, StatusDot } from "@/components/admin/page-patterns";
import { RelativeTime } from "@/components/admin";

interface SubPageCard {
  title: string;
  description: string;
  href: string;
  icon: React.ReactNode;
  primaryStat: string | number;
  primaryLabel: string;
  secondaryStat?: string | number;
  secondaryLabel?: string;
  tone?: "ok" | "warn" | "bad" | "neutral" | "info";
  iconBg?: string;
}

interface Props {
  kwSummary: any;
  zeroCpcSummary: any;
  stratSummary: any;
  pbSummary: any;
  learnStats: any;
  llmHealth: any;
  llmUsage: any;
  winData: any;
  insights: any[];
  timeline: any[];
  clientsTotal: number;
  clientsProfiled: number;
  competitorsTotal: number;
}

export function IntelHubShell({
  kwSummary,
  zeroCpcSummary,
  stratSummary,
  pbSummary,
  learnStats,
  llmHealth,
  llmUsage,
  winData,
  insights,
  timeline,
  clientsTotal,
  clientsProfiled,
  competitorsTotal,
}: Props) {
  // Build sub-page cards
  const cards: SubPageCard[] = [
    {
      title: "Strategy",
      description: "AI-generated client strategies & execution audit trail.",
      href: "/admin/intel/strategy",
      icon: <Brain className="size-5 text-violet-500" />,
      primaryStat: stratSummary?.client_strategy_total ?? "—",
      primaryLabel: "client strategies",
      secondaryStat: stratSummary?.recommendation_by_status?.pending ?? 0,
      secondaryLabel: "pending",
      tone: (stratSummary?.recommendation_by_status?.pending ?? 0) > 0 ? "warn" : "neutral",
      iconBg: "bg-violet-500/10",
    },
    {
      title: "Brain Insights",
      description: "Brain insights, memory tier & recommendations.",
      href: "/admin/intel/strategy#brain",
      icon: <Network className="size-5 text-fuchsia-500" />,
      primaryStat: insights.length,
      primaryLabel: "insights loaded",
      secondaryStat: llmHealth?.status ?? "—",
      secondaryLabel: "brain status",
      tone: llmHealth?.status === "ok" ? "ok" : "warn",
      iconBg: "bg-fuchsia-500/10",
    },
    {
      title: "Winning Campaigns",
      description: "Top performing campaigns with proven patterns.",
      href: "/admin/intel/winning",
      icon: <Award className="size-5 text-amber-500" />,
      primaryStat: winData?.winning ?? "—",
      primaryLabel: "winning",
      secondaryStat: winData?.losing ?? 0,
      secondaryLabel: "losing",
      tone: (winData?.losing ?? 0) > 0 ? "warn" : "ok",
      iconBg: "bg-amber-500/10",
    },
    {
      title: "Keywords",
      description: "Keyword intelligence + zero-CPC opportunities.",
      href: "/admin/intel/keywords",
      icon: <Search className="size-5 text-blue-500" />,
      primaryStat: kwSummary?.pending_approval ?? "—",
      primaryLabel: "pending approval",
      secondaryStat: zeroCpcSummary?.total ?? 0,
      secondaryLabel: "zero-CPC",
      tone: (kwSummary?.pending_approval ?? 0) > 0 ? "warn" : "ok",
      iconBg: "bg-blue-500/10",
    },
    {
      title: "AI Learning",
      description: "Background learning jobs and research output.",
      href: "/admin/intel/ai-learning",
      icon: <Cpu className="size-5 text-emerald-500" />,
      primaryStat: learnStats?.running ?? "—",
      primaryLabel: "running now",
      secondaryStat: learnStats?.failed ?? 0,
      secondaryLabel: "failed",
      tone: (learnStats?.failed ?? 0) > 0 ? "bad" : (learnStats?.running ?? 0) > 0 ? "info" : "ok",
      iconBg: "bg-emerald-500/10",
    },
    {
      title: "LLM Brain",
      description: "Active provider, usage stats and cost.",
      href: "/admin/intel/llm-brain",
      icon: <Database className="size-5 text-cyan-500" />,
      primaryStat: llmHealth?.currentModel ?? "—",
      primaryLabel: "model",
      secondaryStat: llmUsage ? `$${(llmUsage.total_cost_usd ?? 0).toFixed(2)}` : "—",
      secondaryLabel: "cost 24h",
      tone: "info",
      iconBg: "bg-cyan-500/10",
    },
    {
      title: "Competitors",
      description: "Tracked competitor domains and movements.",
      href: "/admin/intel/competitors",
      icon: <Users className="size-5 text-rose-500" />,
      primaryStat: competitorsTotal,
      primaryLabel: "tracked",
      secondaryStat: clientsTotal,
      secondaryLabel: "clients",
      tone: "neutral",
      iconBg: "bg-rose-500/10",
    },
    {
      title: "Market Research",
      description: "Per-client profile, scraped context & goals.",
      href: "/admin/intel/market-research",
      icon: <Compass className="size-5 text-indigo-500" />,
      primaryStat: clientsProfiled,
      primaryLabel: "profiled",
      secondaryStat: clientsTotal,
      secondaryLabel: "total",
      tone: clientsProfiled === clientsTotal && clientsTotal > 0 ? "ok" : "warn",
      iconBg: "bg-indigo-500/10",
    },
    {
      title: "Playbooks",
      description: "Proven patterns library & playbook bank.",
      href: "/admin/intel/playbooks",
      icon: <Library className="size-5 text-purple-500" />,
      primaryStat: pbSummary?.playbook_total ?? "—",
      primaryLabel: "playbooks",
      secondaryStat: pbSummary?.pattern_by_status?.winning ?? 0,
      secondaryLabel: "winning",
      tone: "ok",
      iconBg: "bg-purple-500/10",
    },
    {
      title: "Help",
      description: "Documentation, SOPs and runbooks.",
      href: "/admin/help",
      icon: <HelpCircle className="size-5 text-slate-500" />,
      primaryStat: "∞",
      primaryLabel: "docs",
      secondaryStat: "—",
      secondaryLabel: "—",
      tone: "neutral",
      iconBg: "bg-slate-500/10",
    },
  ];

  // Build the 4 hero KPIs
  const kpiPendingKw = kwSummary?.pending_approval ?? 0;
  const kpiWinning = winData?.winning ?? 0;
  const kpiAiJobs = learnStats?.running ?? 0;
  const kpiStrategy = stratSummary?.client_strategy_total ?? 0;

  const status = kpiAiJobs > 0
    ? { label: `${kpiAiJobs} AI jobs running`, tone: "info" as const }
    : (learnStats?.failed ?? 0) > 0
    ? { label: `${learnStats.failed} AI jobs failed`, tone: "bad" as const }
    : { label: "All systems normal", tone: "ok" as const };

  return (
    <div className="space-y-4">
      {/* HERO */}
      <PageHero
        emoji="🧠"
        title="Intel Hub"
        subtitle="Central nervous system — AI decisions, learning jobs, market intelligence, and proven patterns."
        status={status}
        tone="violet"
        actions={
          <Link href="/admin/intel/strategy">
            <Button size="sm" variant="default">
              <Zap className="size-3.5 mr-1" />
              Open Strategy
            </Button>
          </Link>
        }
      />

      {/* HERO KPIs */}
      <MetricGrid cols={4}>
        <MetricCard
          label="Pending Keywords"
          value={kpiPendingKw}
          sub={`${kwSummary?.applied_last_7d ?? 0} applied 7d`}
          icon={<Search className="size-4" />}
          tone={kpiPendingKw > 0 ? "warn" : "neutral"}
          href="/admin/intel/keywords"
        />
        <MetricCard
          label="Winning Campaigns"
          value={kpiWinning}
          sub={`${winData?.losing ?? 0} losing · ${winData?.mixed ?? 0} mixed`}
          icon={<Award className="size-4" />}
          tone={(winData?.losing ?? 0) > 0 ? "warn" : "ok"}
          href="/admin/intel/winning"
        />
        <MetricCard
          label="AI Jobs"
          value={kpiAiJobs}
          sub={`${learnStats?.completed ?? 0} done · ${learnStats?.failed ?? 0} failed`}
          icon={<Cpu className="size-4" />}
          tone={(learnStats?.failed ?? 0) > 0 ? "bad" : kpiAiJobs > 0 ? "info" : "neutral"}
          href="/admin/intel/ai-learning"
        />
        <MetricCard
          label="Strategy Items"
          value={kpiStrategy}
          sub={`${stratSummary?.recommendation_by_status?.pending ?? 0} pending · ${stratSummary?.audit_last_24h ?? 0} events 24h`}
          icon={<Brain className="size-4" />}
          tone={(stratSummary?.recommendation_by_status?.pending ?? 0) > 0 ? "warn" : "neutral"}
          href="/admin/intel/strategy"
        />
      </MetricGrid>

      {/* SUB-PAGE GRID */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {cards.map((c, i) => (
          <SubPageCardView key={c.href} card={c} index={i} />
        ))}
      </div>

      {/* RECENT AI DECISIONS TIMELINE */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Card className="lg:col-span-2">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-violet-500" />
                <h3 className="text-sm font-semibold">Recent AI Decisions</h3>
                <Badge variant="outline" className="text-[10px]">
                  {timeline.length}
                </Badge>
              </div>
              <Link
                href="/admin/intel/strategy"
                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                View timeline <ArrowRight className="size-3" />
              </Link>
            </div>
            {timeline.length > 0 ? (
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                {timeline.slice(0, 10).map((t: any, idx: number) => {
                  const conf = t.confidence ?? t.confidence_score;
                  const clientName = t.clientName ?? t.client_name ?? t.clientId ?? t.client_id ?? "—";
                  const summary = t.summary ?? t.executive_summary ?? t.reportType ?? t.report_type ?? "Decision";
                  const status = (t.status ?? "unknown").toString();
                  return (
                    <motion.div
                      key={t.id ?? idx}
                      initial={{ opacity: 0, x: -4 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: idx * 0.03 }}
                      className="flex items-start gap-3 rounded-lg border border-border/50 bg-muted/20 p-2.5 hover:bg-muted/40 transition-colors"
                    >
                      <div className="shrink-0 mt-0.5">
                        <StatusDot
                          status={
                            status === "winning"
                              ? "ok"
                              : status === "failed"
                              ? "bad"
                              : status === "pending"
                              ? "warn"
                              : "info"
                          }
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium truncate">{clientName}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {status}
                          </Badge>
                          {typeof conf === "number" && (
                            <span className="text-[10px] text-muted-foreground">
                              {Math.round(conf)}% conf
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                          {summary}
                        </p>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          {t.createdAt ?? t.created_at ? (
                            <RelativeTime iso={t.createdAt ?? t.created_at} />
                          ) : (
                            "—"
                          )}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            ) : (
              <EmptyHint
                icon={<Activity className="size-8" />}
                title="No AI decisions yet"
                hint="Strategy executor will populate this timeline as recommendations are processed."
              />
            )}
          </CardContent>
        </Card>

        {/* QUICK STATS PANEL */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <BarChart3 className="size-4 text-blue-500" />
              <h3 className="text-sm font-semibold">Quick Health</h3>
            </div>
            <div className="space-y-3">
              <HealthRow
                label="Strategy avg score"
                value={
                  stratSummary?.avg_overall_score != null
                    ? `${Math.round(stratSummary.avg_overall_score)}%`
                    : "—"
                }
                icon={<Target className="size-3.5" />}
                tone={
                  (stratSummary?.avg_overall_score ?? 0) >= 70
                    ? "ok"
                    : (stratSummary?.avg_overall_score ?? 0) >= 40
                    ? "warn"
                    : "bad"
                }
              />
              <HealthRow
                label="Playbook avg confidence"
                value={
                  pbSummary?.avg_confidence != null
                    ? `${Math.round(pbSummary.avg_confidence)}%`
                    : "—"
                }
                icon={<Sparkles className="size-3.5" />}
                tone={
                  (pbSummary?.avg_confidence ?? 0) >= 70
                    ? "ok"
                    : (pbSummary?.avg_confidence ?? 0) >= 40
                    ? "warn"
                    : "bad"
                }
              />
              <HealthRow
                label="AI jobs 24h"
                value={learnStats?.last_job_at ? "active" : "stale"}
                icon={
                  learnStats?.last_job_at ? (
                    <CheckCircle2 className="size-3.5 text-emerald-500" />
                  ) : (
                    <AlertTriangle className="size-3.5 text-amber-500" />
                  )
                }
                tone={learnStats?.last_job_at ? "ok" : "warn"}
              />
              <HealthRow
                label="LLM cost 24h"
                value={llmUsage ? `$${(llmUsage.total_cost_usd ?? 0).toFixed(2)}` : "—"}
                sub={`${llmUsage?.total_calls ?? 0} calls · ${llmUsage?.error_calls ?? 0} errors`}
                icon={<DollarSign className="size-3.5" />}
                tone={(llmUsage?.error_calls ?? 0) > 0 ? "bad" : "ok"}
              />
              <HealthRow
                label="Clients profiled"
                value={`${clientsProfiled}/${clientsTotal}`}
                sub={
                  clientsProfiled === clientsTotal && clientsTotal > 0
                    ? "All done"
                    : `${clientsTotal - clientsProfiled} missing`
                }
                icon={<Compass className="size-3.5" />}
                tone={clientsProfiled === clientsTotal && clientsTotal > 0 ? "ok" : "warn"}
              />
              <HealthRow
                label="Zero-CPC keywords"
                value={zeroCpcSummary?.total ?? 0}
                sub="missed opportunities"
                icon={<TrendingUp className="size-3.5" />}
                tone="info"
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SubPageCardView({ card, index }: { card: SubPageCard; index: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04, duration: 0.2 }}
    >
      <Link href={card.href}>
        <Card className="group h-full cursor-pointer transition-all hover:border-primary/40 hover:shadow-md">
          <CardContent className="p-4 h-full flex flex-col">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div
                className={`rounded-lg p-2 ${card.iconBg ?? "bg-muted"} group-hover:scale-110 transition-transform`}
              >
                {card.icon}
              </div>
              <ArrowUpRight className="size-4 text-muted-foreground group-hover:text-foreground group-hover:-translate-y-0.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
            <h4 className="text-sm font-semibold leading-tight">{card.title}</h4>
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 flex-1">
              {card.description}
            </p>
            <div className="mt-3 pt-3 border-t border-border/50 flex items-end justify-between gap-2">
              <div>
                <div className="text-xl font-bold leading-none">{card.primaryStat}</div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mt-0.5">
                  {card.primaryLabel}
                </div>
              </div>
              {card.secondaryStat !== undefined && (
                <div className="text-right">
                  <div className="text-sm font-medium">{card.secondaryStat}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {card.secondaryLabel}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </Link>
    </motion.div>
  );
}

function HealthRow({
  label,
  value,
  sub,
  icon,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  tone: "ok" | "warn" | "bad" | "info" | "neutral";
}) {
  const toneClass = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-rose-600 dark:text-rose-400",
    info: "text-blue-600 dark:text-blue-400",
    neutral: "text-foreground",
  }[tone];
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-muted-foreground">{icon}</span>
        <div className="min-w-0">
          <div className="text-xs">{label}</div>
          {sub && <div className="text-[10px] text-muted-foreground truncate">{sub}</div>}
        </div>
      </div>
      <div className={`text-sm font-semibold shrink-0 ${toneClass}`}>{value}</div>
    </div>
  );
}

function EmptyHint({
  icon,
  title,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
}) {
  return (
    <div className="text-center py-8 text-sm text-muted-foreground">
      <div className="mx-auto mb-2 opacity-40">{icon}</div>
      <p className="font-medium">{title}</p>
      <p className="text-xs mt-1">{hint}</p>
    </div>
  );
}