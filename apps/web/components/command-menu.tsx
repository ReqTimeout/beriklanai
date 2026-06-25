"use client";

import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  ListTodo,
  AlertTriangle,
  Cpu,
  Activity,
  Briefcase,
  BarChart3,
  CalendarClock,
  ScrollText,
  Inbox,
  Send,
  Megaphone,
  Globe,
  PlugZap,
  Shield,
  Tag,
  Search,
  Brain,
  BookOpen,
  Settings,
  UserPlus,
  Receipt,
  Award,
  Keyboard,
  Zap,
  FileText,
  Crosshair,
  MonitorCheck,
  Bell,
  Terminal as TerminalIcon,
  HeartPulse,
  Database,
  FolderOpen,
} from "lucide-react";
import {
  CommandPalette,
  useCommandPalette,
  type CommandPaletteGroup,
} from "@/components/ui/command-palette";

const NAV_SECTIONS: CommandPaletteGroup[] = [
  {
    heading: "Monitoring",
    items: [
      { id: "action-center", label: "Action Center", icon: <Zap className="size-4" />, onSelect: () => {} },
      { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="size-4" />, onSelect: () => {} },
      { id: "queues", label: "Queues", icon: <ListTodo className="size-4" />, onSelect: () => {} },
      { id: "alerts", label: "Alerts", icon: <AlertTriangle className="size-4" />, onSelect: () => {} },
      { id: "workers", label: "Workers", icon: <Cpu className="size-4" />, onSelect: () => {} },
      { id: "activity", label: "Live Activity", icon: <Activity className="size-4" />, onSelect: () => {} },
      { id: "dead-letter", label: "Dead Letter", icon: <Inbox className="size-4" />, onSelect: () => {} },
      { id: "briefing", label: "Briefing", icon: <FileText className="size-4" />, onSelect: () => {} },
      { id: "client-feedback", label: "Client Feedback", icon: <Users className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Master Data",
    items: [
      { id: "clients", label: "Clients", icon: <Users className="size-4" />, onSelect: () => {} },
      { id: "teams", label: "Teams", icon: <Briefcase className="size-4" />, onSelect: () => {} },
      { id: "reports", label: "Reports", icon: <BarChart3 className="size-4" />, onSelect: () => {} },
      { id: "invoicing", label: "Invoicing", icon: <Receipt className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Intel",
    items: [
      { id: "keywords", label: "Keywords", icon: <Search className="size-4" />, onSelect: () => {} },
      { id: "strategy", label: "Strategy Brain", icon: <Brain className="size-4" />, onSelect: () => {} },
      { id: "playbooks", label: "Playbooks", icon: <BookOpen className="size-4" />, onSelect: () => {} },
      { id: "ai-learning", label: "AI Learning", icon: <Brain className="size-4" />, onSelect: () => {} },
      { id: "winning", label: "Winning", icon: <Award className="size-4" />, onSelect: () => {} },
      { id: "llm-brain", label: "LLM Brain", icon: <Brain className="size-4" />, onSelect: () => {} },
      { id: "competitors", label: "Competitors", icon: <Crosshair className="size-4" />, onSelect: () => {} },
      { id: "market-research", label: "Market Research", icon: <Search className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Division",
    items: [
      { id: "brain", label: "OpenClaw Brain", icon: <Brain className="size-4" />, onSelect: () => {} },
      { id: "google-ads", label: "Google Ads", icon: <Megaphone className="size-4" />, onSelect: () => {} },
      { id: "meta-ads", label: "Meta Ads", icon: <Megaphone className="size-4" />, onSelect: () => {} },
      { id: "seo", label: "SEO", icon: <Globe className="size-4" />, onSelect: () => {} },
      { id: "analytics", label: "Analytics", icon: <BarChart3 className="size-4" />, onSelect: () => {} },
      { id: "outbound", label: "Outbound", icon: <Send className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Ops",
    items: [
      { id: "ops-dashboard", label: "Ops Dashboard", icon: <BarChart3 className="size-4" />, onSelect: () => {} },
      { id: "schedules", label: "Schedules", icon: <CalendarClock className="size-4" />, onSelect: () => {} },
      { id: "jobs", label: "Job History", icon: <ScrollText className="size-4" />, onSelect: () => {} },
      { id: "credentials", label: "Credentials", icon: <Shield className="size-4" />, onSelect: () => {} },
      { id: "integrations", label: "Integrations", icon: <PlugZap className="size-4" />, onSelect: () => {} },
      { id: "tags", label: "Tags", icon: <Tag className="size-4" />, onSelect: () => {} },
      { id: "notifications", label: "Notifications", icon: <Bell className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Client",
    items: [
      { id: "onboard", label: "Onboarding", icon: <UserPlus className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "System",
    items: [
      { id: "settings", label: "Settings", icon: <Settings className="size-4" />, onSelect: () => {} },
      { id: "help", label: "Help", icon: <Keyboard className="size-4" />, onSelect: () => {} },
      { id: "system-health", label: "System Health", icon: <HeartPulse className="size-4" />, onSelect: () => {} },
      { id: "rag", label: "RAG", icon: <Database className="size-4" />, onSelect: () => {} },
      { id: "drive", label: "Drive", icon: <FolderOpen className="size-4" />, onSelect: () => {} },
    ],
  },
  {
    heading: "Tools",
    items: [
      { id: "lp-audit", label: "LP Audit", icon: <MonitorCheck className="size-4" />, onSelect: () => {} },
      { id: "terminal", label: "Terminal", icon: <TerminalIcon className="size-4" />, onSelect: () => {} },
    ],
  },
];

const HREF_MAP: Record<string, string> = {
  "action-center": "/admin/action-center",
  dashboard: "/admin/dashboard",
  queues: "/admin/queues",
  alerts: "/admin/alerts",
  workers: "/admin/workers",
  activity: "/admin/activity",
  "dead-letter": "/admin/dead-letter",
  clients: "/admin/clients",
  teams: "/admin/teams",
  reports: "/admin/reports",
  invoicing: "/admin/invoicing",
  keywords: "/admin/intel/keywords",
  strategy: "/admin/intel/strategy",
  playbooks: "/admin/intel/playbooks",
  "ai-learning": "/admin/intel/ai-learning",
  winning: "/admin/intel/winning",
  "llm-brain": "/admin/intel/llm-brain",
  brain: "/admin/brain",
  "google-ads": "/admin/channels/google-ads",
  "meta-ads": "/admin/meta-ads",
  seo: "/admin/channels/seo",
  analytics: "/admin/analytics",
  outbound: "/admin/outbound",
  "ops-dashboard": "/admin/ops",
  schedules: "/admin/schedules",
  jobs: "/admin/jobs",
  credentials: "/admin/ops/credentials",
  integrations: "/admin/ops/integrations",
  tags: "/admin/ops/tags",
  onboard: "/admin/clients/onboard",
  settings: "/admin/settings",
  help: "/admin/help",
  briefing: "/admin/briefing",
  "client-feedback": "/admin/client-feedback",
  competitors: "/admin/intel/competitors",
  "market-research": "/admin/intel/market-research",
  "lp-audit": "/admin/lp-audit",
  notifications: "/admin/ops/notifications",
  terminal: "/admin/terminal",
  "system-health": "/admin/system/health",
  rag: "/admin/system/rag",
  drive: "/admin/drive",
};

export function CommandMenu() {
  const router = useRouter();
  const [open, setOpen] = useCommandPalette();

  const groups: CommandPaletteGroup[] = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.map((item) => ({
      ...item,
      onSelect: () => router.push(HREF_MAP[item.id] ?? "/admin/dashboard"),
    })),
  }));

  return (
    <CommandPalette
      open={open}
      onOpenChange={setOpen}
      groups={groups}
      placeholder="Search pages, clients, or actions…"
      emptyMessage="No results."
    />
  );
}
