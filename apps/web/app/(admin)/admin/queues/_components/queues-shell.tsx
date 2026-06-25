"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, User, Cog, CheckCircle2, RefreshCw, Clock, AlertTriangle, Loader2, Ban, Megaphone, Search, FileText, ListTodo } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { ComponentErrorBoundary, HeroKpi } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { motion, AnimatePresence } from "framer-motion";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { AnimatedGradientText } from "@/components/ui/magic/animated-gradient-text";
import type {
  BrainQueueResponse,
  HumanQueueResponse,
  WorkerQueueResponse,
  QueuesAggregateResponse,
} from "@/lib/api/types";
import { BrainTab } from "./brain-tab";
import { HumanTab } from "./human-tab";
import { WorkerTab } from "./worker-tab";
import { StaleTab } from "./stale-tab";
import { NegKeywordsTab } from "./neg-keywords-tab";
import { AdsApprovalsTab } from "./ads-approvals-tab";
import { KeywordIntelTab } from "./keyword-intel-tab";
import { ReportApprovalTab } from "./report-approval-tab";

type TabKey = "human" | "brain" | "worker" | "stale" | "neg-keywords" | "ads-approvals" | "keyword-intel" | "report-approval";

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: "human", label: "Human", icon: User },
  { key: "brain", label: "Brain", icon: Brain },
  { key: "worker", label: "Worker", icon: Cog },
  { key: "stale", label: "Stale", icon: Clock },
  { key: "neg-keywords", label: "Neg Keywords", icon: Ban },
  { key: "ads-approvals", label: "Ads Approvals", icon: Megaphone },
  { key: "keyword-intel", label: "Keyword Intel", icon: Search },
  { key: "report-approval", label: "Reports", icon: FileText },
];

export interface QueuesShellProps {
  brain: BrainQueueResponse | null;
  human: HumanQueueResponse | null;
  worker: WorkerQueueResponse | null;
  aggregate: QueuesAggregateResponse | null;
}

export function QueuesShell({ brain, human, worker, aggregate }: QueuesShellProps) {
  const [active, setActive] = useState<TabKey>("human");
  const [transitioning, setTransitioning] = useState(false);
  const [negKeywordsCount, setNegKeywordsCount] = useState(0);
  const [adsApprovalsCount, setAdsApprovalsCount] = useState(0);
  const [keywordIntelCount, setKeywordIntelCount] = useState(0);
  const [reportApprovalCount, setReportApprovalCount] = useState(0);
  const router = useRouter();
  const { ok: wsConnected } = useWSStatus();

  const refreshQueues = useCallback(() => {
    router.refresh();
  }, [router]);

  const handleTabChange = useCallback((key: TabKey) => {
    setActive(key);
    setTransitioning(true);
    setTimeout(() => setTransitioning(false), 250);
  }, []);

  useWSChannel("queues", refreshQueues);

  const brainCount = aggregate?.stats?.brain_count ?? brain?.items?.length ?? 0;
  const humanCount = aggregate?.stats?.human_count ?? human?.stats?.total ?? 0;
  const workerCount = aggregate?.stats?.worker_count ?? worker?.stats?.pendingExecution ?? 0;
  const stale24h = aggregate?.stats?.stale_24h ?? 0;
  const completed24h = aggregate?.stats?.completed_24h ?? worker?.stats?.completed24h ?? 0;

  const statusLine = stale24h > 0
    ? `${stale24h} item lewat 24 jam — SLA breach. Tangani dulu.`
    : humanCount > 0
      ? `${humanCount} item butuh approval lo. Yuk gas!`
      : "Semua antrian lancar. AI OpenClaw running normal ✨";

  return (
    <>
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <ListTodo className="size-3.5" />
            <span>Queues</span>
            <span className="text-border">/</span>
            <span>Approval Pipeline</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            <AnimatedGradientText>Antrian & Approval</AnimatedGradientText>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
        </div>
        <div className="flex items-center gap-2">
          <AdminBadge tone={wsConnected ? "emerald" : "amber"} label={wsConnected ? "LIVE" : "POLLING"} icon={<RefreshCw className={cn("size-3", !wsConnected && "animate-pulse")} />} />
        </div>
      </div>

      {/* KPI Strip */}
      <BlurFade delay={0.1}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MagicCard className="p-0">
            <div className="relative">
              <BorderBeam size={40} duration={8} colorFrom="#9E7AFF" colorTo="#FE8BBB" />
              <HeroKpi
                label="🧠 Brain"
                value={<NumberTicker value={brainCount} className="text-xl font-bold" />}
                icon={<Brain className="size-5" />}
                sub={`${brain?.stats?.auto_eligible ?? 0} auto-eligible`}
                hint="AI proposed actions"
                tone="neutral"
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="👤 Human"
                value={<NumberTicker value={humanCount} className="text-xl font-bold" />}
                icon={<User className="size-5" />}
                sub="Butuh approval"
                hint="Strategy actions"
                tone={humanCount > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="⚙️ Worker"
                value={<NumberTicker value={workerCount} className="text-xl font-bold" />}
                icon={<Cog className="size-5" />}
                sub={`${worker?.stats?.running ?? 0} running`}
                hint="Executing actions"
                tone="neutral"
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="✅ Throughput 24h"
                value={<NumberTicker value={completed24h} className="text-xl font-bold" />}
                icon={stale24h > 0 ? <AlertTriangle className="size-5" /> : <CheckCircle2 className="size-5" />}
                sub={`${stale24h} stale > 24h`}
                hint="Selesai 24 jam terakhir"
                tone={stale24h > 10 ? "bad" : stale24h > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
        </div>
      </BlurFade>

      {/* WORKFLOW GUIDE — explains how to use queues */}
      <BlurFade delay={0.2}>
        <WorkflowGuide
        title="Cara handle approval queue"
        steps={[
          {
            emoji: "1",
            title: "Mulai dari tab 'Human' (kuning)",
            description: "Ini item yang BUTUH approval lo. Brain & Worker sudah auto-handle sisanya.",
          },
          {
            emoji: "2",
            title: "Filter by risk: HIGH = review detail, LOW = bulk approve",
            description: "LOW risk (seperti update negative keyword) bisa di-approve massal pakai checkbox + 'Approve Selected'.",
          },
          {
            emoji: "3",
            title: "Tab 'Stale' untuk SLA breach",
            description: "Item >24 jam belum diproses = SLA breach. Sort by oldest, kerjakan dari atas.",
          },
          {
            emoji: "4",
            title: "Tab 'Neg Keywords' & 'Ads Approvals'",
            description: "Spesifik: NK untuk optimasi Google Ads, Ads Approvals untuk perubahan campaign >Rp 100K impact.",
          },
        ]}
        tips={[
          "Gunakan keyboard: arrow keys untuk navigate, space untuk select, A untuk approve, R untuk reject.",
          "Item yang sudah approved akan pindah ke tab 'Worker' untuk dieksekusi.",
          "Cek tab 'Stale' setiap pagi — item yang lewat 24 jam akan jadi alert.",
        ]}
      />
      </BlurFade>

      {/* Tabs with animated indicator */}
      <div className="mt-2 flex items-center gap-1 overflow-x-auto border-b relative">
        {TABS.map((t) => {
          const count =
            t.key === "brain" ? brainCount
            : t.key === "human" ? humanCount
            : t.key === "worker" ? workerCount
            : t.key === "stale" ? stale24h
            : t.key === "neg-keywords" ? negKeywordsCount
            : t.key === "ads-approvals" ? adsApprovalsCount
            : t.key === "keyword-intel" ? keywordIntelCount
            : reportApprovalCount;
          const isActive = active === t.key;
          const Icon = t.icon;
          const tone = count > 0 ? (t.key === "stale" ? "red" : "amber") : "slate";
          return (
            <button
              key={t.key}
              onClick={() => handleTabChange(t.key)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
                e.preventDefault();
                const idx = TABS.findIndex((x) => x.key === active);
                let next = idx;
                if (e.key === "ArrowRight") next = (idx + 1) % TABS.length;
                else if (e.key === "ArrowLeft") next = (idx - 1 + TABS.length) % TABS.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = TABS.length - 1;
                handleTabChange(TABS[next].key);
              }}
              className={cn(
                "relative flex items-center gap-1.5 px-3 sm:px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap",
                isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {t.label}
              {count > 0 && (
                <span className={cn(
                  "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums",
                  isActive
                    ? (tone === "red" ? "bg-rose-500 text-white" : "bg-amber-500 text-white")
                    : (tone === "red" ? "bg-rose-500/15 text-rose-700 dark:text-rose-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"),
                )}>
                  {count > 99 ? "99+" : count}
                </span>
              )}
              {isActive && (
                <motion.div
                  layoutId="queues-tab-indicator"
                  className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-primary"
                  transition={{ type: "spring", stiffness: 500, damping: 35 }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content with AnimatePresence */}
      <div className="relative mt-4 min-h-[200px]">
        {transitioning && (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-background/40 backdrop-blur-sm">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2 }}
          >
            {active === "brain" && (
              <ComponentErrorBoundary componentName="BrainTab">
                <BrainTab data={brain} />
              </ComponentErrorBoundary>
            )}
            {active === "human" && (
              <ComponentErrorBoundary componentName="HumanTab">
                <HumanTab data={human} />
              </ComponentErrorBoundary>
            )}
            {active === "worker" && (
              <ComponentErrorBoundary componentName="WorkerTab">
                <WorkerTab data={worker} />
              </ComponentErrorBoundary>
            )}
            {active === "stale" && (
              <ComponentErrorBoundary componentName="StaleTab">
                <StaleTab />
              </ComponentErrorBoundary>
            )}
            {active === "neg-keywords" && (
              <ComponentErrorBoundary componentName="NegKeywordsTab">
                <NegKeywordsTab onCountChange={setNegKeywordsCount} />
              </ComponentErrorBoundary>
            )}
            {active === "ads-approvals" && (
              <ComponentErrorBoundary componentName="AdsApprovalsTab">
                <AdsApprovalsTab onCountChange={setAdsApprovalsCount} />
              </ComponentErrorBoundary>
            )}
            {active === "keyword-intel" && (
              <ComponentErrorBoundary componentName="KeywordIntelTab">
                <KeywordIntelTab onCountChange={setKeywordIntelCount} />
              </ComponentErrorBoundary>
            )}
            {active === "report-approval" && (
              <ComponentErrorBoundary componentName="ReportApprovalTab">
                <ReportApprovalTab onCountChange={setReportApprovalCount} />
              </ComponentErrorBoundary>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
}
