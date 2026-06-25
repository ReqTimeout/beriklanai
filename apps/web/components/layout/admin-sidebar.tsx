"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ListTodo,
  AlertTriangle,
  Users,
  Cpu,
  Brain,
  Megaphone,
  Globe,
  Send,
  BarChart3,
  Search,
  Award,
  Settings,
  Keyboard,
  ChevronDown,
  Zap,
  FileText,
  Crosshair,
  MonitorCheck,
  Bell,
  Terminal,
  HeartPulse,
  Database,
  FolderOpen,
  Hash,
  BookOpen,
  Activity,
  Sparkles,
  Rocket,
  Megaphone as MegaphoneIcon,
  ShieldHalf,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { HealthScoreBadge } from "./health-score-badge";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";

type GroupKey = "COMMAND" | "OPERATIONS" | "DIVISIONS" | "INTELLIGENCE" | "SYSTEM";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: GroupKey;
  emoji: string;
  countKey?: string;
  shortDesc?: string;
}

const NAV: NavItem[] = [
  { href: "/admin/action-center", label: "Action Center", icon: Zap, group: "COMMAND", emoji: "🎯", countKey: "action", shortDesc: "Tindakan sistem" },
  { href: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard, group: "COMMAND", emoji: "📊", shortDesc: "Pusat kendali" },
  { href: "/admin/brain", label: "Brain", icon: Brain, group: "COMMAND", emoji: "🧠", shortDesc: "AI Otak OpenClaw" },

  { href: "/admin/queues", label: "Queues", icon: ListTodo, group: "OPERATIONS", emoji: "✅", countKey: "queue", shortDesc: "Approval pipeline" },
  { href: "/admin/alerts", label: "Alerts", icon: AlertTriangle, group: "OPERATIONS", emoji: "🚨", countKey: "alert", shortDesc: "Alert sistem" },
  { href: "/admin/clients", label: "Clients", icon: Users, group: "OPERATIONS", emoji: "👥", countKey: "client", shortDesc: "Master client" },
  { href: "/admin/workers", label: "Workers", icon: Cpu, group: "OPERATIONS", emoji: "⚙️", countKey: "worker", shortDesc: "Background jobs" },
  { href: "/admin/reports", label: "Reports", icon: FileText, group: "OPERATIONS", emoji: "📝", countKey: "report", shortDesc: "Report client" },
  { href: "/admin/briefing", label: "Briefing", icon: Bell, group: "OPERATIONS", emoji: "💬", countKey: "briefing", shortDesc: "Briefing harian" },
  { href: "/admin/client-feedback", label: "Feedback", icon: Activity, group: "OPERATIONS", emoji: "🗣️", shortDesc: "Kepuasan client" },

  { href: "/admin/channels/google-ads", label: "Google Ads", icon: Megaphone, group: "DIVISIONS", emoji: "📈", shortDesc: "Iklan Google" },
  { href: "/admin/openclaw", label: "OpenClaw", icon: Brain, group: "INTELLIGENCE", emoji: "🧠", shortDesc: "Master orchestrator 4h" },
  { href: "/admin/meta-ads", label: "Meta Ads", icon: MegaphoneIcon, group: "DIVISIONS", emoji: "📱", shortDesc: "Iklan Meta/FB" },
  { href: "/admin/channels/seo", label: "SEO", icon: Globe, group: "DIVISIONS", emoji: "🔍", shortDesc: "Search Engine" },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3, group: "DIVISIONS", emoji: "📊", shortDesc: "GA4 + Funnel" },
  { href: "/admin/outbound", label: "Outbound", icon: Send, group: "DIVISIONS", emoji: "📤", shortDesc: "Pipeline prospek" },

  { href: "/admin/intel/winning", label: "Winning", icon: Award, group: "INTELLIGENCE", emoji: "🏆", shortDesc: "Pattern juara" },
  { href: "/admin/intel/playbooks", label: "Playbooks", icon: BookOpen, group: "INTELLIGENCE", emoji: "📖", shortDesc: "Strategy library" },
  { href: "/admin/intel/keywords", label: "Keywords", icon: Hash, group: "INTELLIGENCE", emoji: "🔑", shortDesc: "Riset & tracking" },
  { href: "/admin/intel/strategy", label: "Strategy", icon: Brain, group: "INTELLIGENCE", emoji: "🎯", shortDesc: "Strategy Brain" },
  { href: "/admin/intel/market-research", label: "Market Research", icon: Search, group: "INTELLIGENCE", emoji: "🔎", shortDesc: "Riset market" },
  { href: "/admin/intel/competitors", label: "Competitors", icon: Crosshair, group: "INTELLIGENCE", emoji: "👁️", shortDesc: "Tracker rival" },
  { href: "/admin/intel/ai-learning", label: "AI Learning", icon: Brain, group: "INTELLIGENCE", emoji: "🤖", shortDesc: "AI learn engine" },

  { href: "/admin/ops", label: "Ops Dashboard", icon: HeartPulse, group: "SYSTEM", emoji: "⚡", shortDesc: "Operation center" },
  { href: "/admin/ops/credentials", label: "Credentials", icon: Settings, group: "SYSTEM", emoji: "🔑", shortDesc: "API keys & OAuth" },
  { href: "/admin/ops/notifications", label: "Notifications", icon: Bell, group: "SYSTEM", emoji: "🔔", shortDesc: "Notification stats" },
  { href: "/admin/schedules", label: "Schedules", icon: ShieldHalf, group: "SYSTEM", emoji: "📅", shortDesc: "Cron schedules" },
  { href: "/admin/lp-audit", label: "LP Audit", icon: MonitorCheck, group: "SYSTEM", emoji: "📄", shortDesc: "Audit landing" },
  { href: "/admin/terminal", label: "Terminal", icon: Terminal, group: "SYSTEM", emoji: "💻", shortDesc: "Chat terminal" },
  { href: "/admin/system/health", label: "System Health", icon: HeartPulse, group: "SYSTEM", emoji: "💊", shortDesc: "Health check" },
  { href: "/admin/system/rag", label: "RAG", icon: Database, group: "SYSTEM", emoji: "🧠", shortDesc: "Knowledge base" },
  { href: "/admin/drive", label: "Drive", icon: FolderOpen, group: "SYSTEM", emoji: "💾", shortDesc: "GDrive per client" },
  { href: "/admin/settings", label: "Settings", icon: Settings, group: "SYSTEM", emoji: "⚙️", shortDesc: "Preferensi" },
  { href: "/admin/help", label: "Help", icon: Keyboard, group: "SYSTEM", emoji: "❓", shortDesc: "Keyboard shortcuts" },
];

const GROUP_CONFIG: Record<GroupKey, {
  label: string;
  emoji: string;
  shortDesc: string;
  defaultExpanded: boolean;
  accent: string;
  barColor: string;
  iconBg: string;
}> = {
  COMMAND: { label: "Command", shortDesc: "Pusat kendali", emoji: "🚀", defaultExpanded: true, accent: "violet", barColor: "from-violet-500 to-fuchsia-500", iconBg: "bg-violet-500/10 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300" },
  OPERATIONS: { label: "Operations", shortDesc: "Daily ops", emoji: "📋", defaultExpanded: true, accent: "-blue", barColor: "from-blue-500 to-cyan-500", iconBg: "bg-blue-500/10 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300" },
  DIVISIONS: { label: "Divisions", shortDesc: "Saluran pemasaran", emoji: "📊", defaultExpanded: true, accent: "emerald", barColor: "from-emerald-500 to-teal-500", iconBg: "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300" },
  INTELLIGENCE: { label: "Intelligence", shortDesc: "AI & riset", emoji: "🧪", defaultExpanded: false, accent: "amber", barColor: "from-amber-500 to-orange-500", iconBg: "bg-amber-500/10 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" },
  SYSTEM: { label: "System", shortDesc: "Infra & health", emoji: "⚙️", defaultExpanded: false, accent: "slate", barColor: "from-slate-500 to-zinc-500", iconBg: "bg-slate-500/10 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300" },
};

const GROUP_ORDER: GroupKey[] = ["COMMAND", "OPERATIONS", "DIVISIONS", "INTELLIGENCE", "SYSTEM"];

interface LiveCounts {
  action?: number;
  queue?: number;
  alert?: number;
  client?: number;
  worker?: number;
  report?: number;
  briefing?: number;
}

async function fetchLiveCounts(): Promise<LiveCounts> {
  try {
    const res = await fetch("/api/admin/sidebar-counts", { cache: "no-store" });
    if (!res.ok) return {};
    const data = await res.json();
    return data?.counts || data || {};
  } catch {
    return {};
  }
}

function CountBadge({ count, tone }: { count: number; tone: "red" | "amber" | "blue" | "slate" }) {
  if (!count || count === 0) return null;
  const toneClass = {
    red: "bg-rose-500/20 text-rose-700 dark:bg-rose-500/30 dark:text-rose-300 ring-1 ring-rose-500/40",
    amber: "bg-amber-500/20 text-amber-700 dark:bg-amber-500/30 dark:text-amber-300 ring-1 ring-amber-500/40",
    blue: "bg-blue-500/20 text-blue-700 dark:bg-blue-500/30 dark:text-blue-300 ring-1 ring-blue-500/40",
    slate: "bg-slate-500/20 text-slate-700 dark:bg-slate-500/30 dark:text-slate-300 ring-1 ring-slate-500/40",
  }[tone];
  return (
    <motion.span
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className={cn("inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums", toneClass)}
    >
      {count > 99 ? "99+" : count}
    </motion.span>
  );
}

export function AdminSidebar({ mobile }: { mobile?: boolean }) {
  const pathname = usePathname();
  const [counts, setCounts] = useState<LiveCounts>({});
  const [loaded, setLoaded] = useState(false);
  const { ok: wsOk } = useWSStatus();

  useEffect(() => {
    fetchLiveCounts().then((c) => {
      setCounts(c);
      setLoaded(true);
    });
  }, []);

  useWSChannel("dashboard", useCallback((data: unknown) => {
    const d = data as { action?: string; pendingQueue?: number; openAlerts?: number; activeClients?: number };
    if (d.action === "metrics-sync") {
      setCounts(prev => ({
        ...prev,
        queue: d.pendingQueue ?? prev.queue,
        alert: d.openAlerts ?? prev.alert,
        client: d.activeClients ?? prev.client,
      }));
    }
  }, []));

  useEffect(() => {
    if (!wsOk) {
      const interval = setInterval(() => fetchLiveCounts().then(setCounts), 60000);
      return () => clearInterval(interval);
    }
  }, [wsOk]);

  const groups = NAV.reduce<Record<string, NavItem[]>>((acc, item) => {
    if (!acc[item.group]) acc[item.group] = [];
    acc[item.group].push(item);
    return acc;
  }, {});

  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const g of GROUP_ORDER) {
      initial[g] = GROUP_CONFIG[g]?.defaultExpanded ?? true;
    }
    return initial;
  });

  function getCount(countKey?: string): { value: number; tone: "red" | "amber" | "blue" | "slate" } | null {
    if (!countKey || !loaded) return null;
    const map: Record<string, { value: number; tone: "red" | "amber" | "blue" | "slate" }> = {
      action: { value: counts.action ?? 0, tone: "amber" },
      queue: { value: counts.queue ?? 0, tone: (counts.queue ?? 0) > 5 ? "red" : "amber" },
      alert: { value: counts.alert ?? 0, tone: (counts.alert ?? 0) > 0 ? "red" : "slate" },
      client: { value: counts.client ?? 0, tone: "blue" },
      worker: { value: counts.worker ?? 0, tone: (counts.worker ?? 0) > 0 ? "red" : "slate" },
      report: { value: counts.report ?? 0, tone: "blue" },
      briefing: { value: counts.briefing ?? 0, tone: (counts.briefing ?? 0) > 0 ? "amber" : "slate" },
    };
    return map[countKey] || null;
  }

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-border/40 bg-sidebar/95 backdrop-blur-sm text-sidebar-foreground md:flex">
      {/* Brand header with gradient */}
      <div className="flex h-16 items-center gap-2.5 border-b border-border/40 bg-gradient-to-br from-violet-500/10 to-transparent px-4">
        <motion.div
          className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-md shadow-violet-500/30"
          whileHover={{ rotate: 12, scale: 1.1 }}
          transition={{ type: "spring", stiffness: 400 }}
        >
          <Sparkles className="size-4" />
        </motion.div>
        <div className="flex flex-col leading-tight">
          <span className="text-sm font-bold tracking-tight">OpenClaw</span>
          <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Agency OS</span>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {GROUP_ORDER.map((groupKey, idx) => {
          const config = GROUP_CONFIG[groupKey];
          const items = groups[groupKey] || [];
          if (items.length === 0) return null;
          const isOpen = expanded[groupKey] ?? config.defaultExpanded;
          return (
            <div key={groupKey} className={cn(idx > 0 && "mt-4")}>
              <button
                onClick={() => setExpanded((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }))}
                aria-expanded={isOpen}
                className="group flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground transition-all duration-200"
              >
                <span className="flex items-center gap-2">
                  <span className={cn("flex size-5 items-center justify-center rounded-md", config.iconBg)}>
                    <span className="text-[10px]">{config.emoji}</span>
                  </span>
                  <span>{config.label}</span>
                </span>
                <ChevronDown
                  className={cn("size-3 text-muted-foreground transition-transform duration-200", isOpen && "rotate-180")}
                />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.ul
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="mt-1 space-y-0.5 overflow-hidden"
                  >
                    {items.map((item, i) => {
                      const Icon = item.icon;
                      const isActive =
                        pathname === item.href ||
                        (item.href !== "/admin/dashboard" &&
                          item.href !== "/admin/ops" &&
                          pathname.startsWith(item.href));
                      const countInfo = getCount(item.countKey);
                      return (
                        <motion.li
                          key={item.href}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: i * 0.02, duration: 0.15 }}
                        >
                          <motion.div
                            whileHover={isActive ? undefined : { x: 2 }}
                            transition={{ type: "spring", stiffness: 400, damping: 25 }}
                            className="relative"
                          >
                            <Link
                              href={item.href}
                              aria-current={isActive ? "page" : undefined}
                              title={item.shortDesc}
                              className={cn(
                                "group relative flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-all duration-200",
                                isActive
                                  ? "bg-gradient-to-r from-primary/12 via-primary/8 to-transparent text-primary font-medium ring-1 ring-primary/25 shadow-sm"
                                  : "text-sidebar-foreground/75 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground hover:shadow-sm",
                              )}
                            >
                              {/* Gradient accent bar (3px) saat active */}
                              {isActive && (
                                <motion.div
                                  layoutId="sidebar-active-indicator"
                                  className={cn(
                                    "absolute -left-[3px] top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-r-full bg-gradient-to-b shadow-[0_0_8px_rgba(0,0,0,0.15)]",
                                    config.barColor,
                                  )}
                                  transition={{ type: "spring", stiffness: 500, damping: 35 }}
                                />
                              )}
                              <div className={cn(
                                "flex size-6 items-center justify-center rounded-md transition-all duration-200 group-hover:scale-110",
                                isActive
                                  ? cn(config.iconBg, "shadow-inner ring-1 ring-current/10")
                                  : "bg-muted/40 text-muted-foreground group-hover:bg-muted/60 group-hover:text-foreground",
                              )}>
                                <Icon className={cn("size-3.5", isActive && "scale-110")} />
                              </div>
                              <span className="flex-1 truncate tracking-tight">{item.label}</span>
                              {countInfo && <CountBadge count={countInfo.value} tone={countInfo.tone} />}
                            </Link>
                          </motion.div>
                        </motion.li>
                      );
                    })}
                  </motion.ul>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </nav>

      {!mobile && <HealthScoreBadge />}
    </aside>
  );
}