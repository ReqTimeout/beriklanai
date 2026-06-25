'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import {
  LayoutDashboard,
  Users,
  Network,
  Search,
  TrendingUp,
  BarChart3,
  Send,
  FileText,
  Brain,
  Clock,
  Settings,
  Shield,
  Bell,
  ScrollText,
  Terminal,
  ChevronLeft,
  ChevronRight,
  Code2,
  Microscope,
  Globe,
} from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';
import { useWebSocket } from '@/lib/use-websocket';

interface NavItemProps {
  href: string;
  label: string;
  icon: React.ElementType;
  badge?: number;
}

function NavItem({ href, label, icon: Icon, badge }: NavItemProps) {
  const pathname = usePathname();
  const isActive = pathname.startsWith(href);

  return (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 group relative',
        isActive
          ? 'bg-white/10 text-white'
          : 'text-white/40 hover:bg-white/5 hover:text-white/80'
      )}
    >
      <Icon className={cn('w-4 h-4 flex-shrink-0')} />
      <span className="flex-1">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="ml-auto flex-shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-red-500 text-white min-w-[18px] text-center">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
      {isActive && !badge && (
        <span className="ml-auto w-1 h-1 rounded-full bg-violet-400 flex-shrink-0" />
      )}
    </Link>
  );
}

// 19 sidebar items as per spec
const navItems = [
  { href: '/dashboard', label: '🏠 Dashboard', icon: LayoutDashboard },
  { href: '/clients', label: '👥 Klien', icon: Users },
  { href: '/divisions', label: '🔗 Divisi', icon: Network },
  { href: '/queues', label: '⏱️ Antrean', icon: Clock, key: 'queue' },
  { href: '/workers', label: '👷 Workers', icon: Clock, key: 'worker' },
  { href: '/strategy', label: '📈 Strategi', icon: TrendingUp },
  { href: '/reporting', label: '📊 Laporan', icon: BarChart3 },
  { href: '/divisions/outbound', label: '📤 Outbound', icon: Send },
  { href: '/divisions/briefing', label: '📋 Briefing', icon: FileText },
  { href: '/divisions/ai-learning', label: '🧠 AI Learning', icon: Brain },
  { href: '/supervision', label: '🛡️ Supervisi', icon: Shield },
  { href: '/credentials', label: '🔐 Kredensial', icon: Shield },
  { href: '/alerts', label: '🔔 Notifikasi', icon: Bell, key: 'alert' },
  { href: '/logs', label: '📝 Log Sistem', icon: ScrollText },
  { href: '/terminal', label: '💻 Terminal', icon: Terminal },
  { href: '/settings', label: '⚙️ Pengaturan', icon: Settings },
  { href: '/skills', label: '🔬 Skills Matrix', icon: Code2 },
  { href: '/lp-audit', label: '🔍 LP Audit', icon: Microscope },
  { href: '/market', label: '🌐 Riset Pasar', icon: Globe },
];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState<Record<string, number>>({});

  // WebSocket for real-time badge updates
  const { isConnected } = useWebSocket({
    autoConnect: typeof window !== 'undefined',
    onMessage: useCallback((data: any) => {
      const newCounts: Record<string, number> = {};

      if (data.type === 'queue_update') {
        newCounts.queue = data.payload?.pending_count ?? 0;
      }
      if (data.type === 'worker_status') {
        newCounts.worker = data.payload?.failing_count ?? 0;
      }
      if (data.type === 'system_event') {
        newCounts.alert = (newCounts.alert || 0) + 1;
      }
      if (data.type === 'badge_update') {
        Object.assign(newCounts, data.payload);
      }

      if (Object.keys(newCounts).length > 0) {
        setBadgeCounts((prev) => ({ ...prev, ...newCounts }));
      }
    }, []),
  });

  // Initial badge fetch via API polling fallback
  useEffect(() => {
    const fetchBadges = async () => {
      try {
        const [queueRes, alertRes] = await Promise.all([
          fetch('/api/admin/queues/stats').then((r) => r.ok ? r.json() : null),
          fetch('/api/admin/alerts?limit=1').then((r) => r.ok ? r.json() : null),
        ]);

        setBadgeCounts((prev) => ({
          ...prev,
          queue: queueRes?.pending ?? queueRes?.brain?.count ?? queueRes?.human?.count ?? prev.queue ?? 0,
          alert: alertRes?.length ?? prev.alert ?? 0,
        }));
      } catch {
        // Silently ignore — WebSocket will handle updates
      }
    };

    fetchBadges();
    const interval = setInterval(fetchBadges, 60000);
    return () => clearInterval(interval);
  }, []);

  return (
    <aside
      className={cn(
        'flex flex-col border-r transition-all duration-300',
        'bg-[#0a0a0a] border-white/[0.06]',
        collapsed ? 'w-[72px]' : 'w-[240px]'
      )}
    >
      {/* Logo */}
      <div className="flex items-center gap-3 px-4 py-5 border-b border-white/[0.06]">
        <img
          src="/BeriklanLogo.png"
          alt="Beriklan"
          className="w-8 h-8 object-contain rounded-lg flex-shrink-0"
        />
        {!collapsed && (
          <div className="flex flex-col">
            <span className="text-sm font-bold text-white tracking-tight">BERIKLAN</span>
            <span className="text-[10px] text-white/30 uppercase tracking-wider">Agency OS</span>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto">
        {navItems.map((item) => (
          <NavItem
            key={item.href}
            href={item.href}
            label={item.label}
            icon={item.icon}
            badge={item.key ? badgeCounts[item.key] : undefined}
          />
        ))}
      </nav>

      {/* WS Status Indicator */}
      {!collapsed && (
        <div className="px-4 py-2 border-t border-white/[0.06] text-[10px] text-zinc-600 flex items-center gap-2">
          <div
            className={cn(
              'w-1.5 h-1.5 rounded-full flex-shrink-0',
              isConnected ? 'bg-emerald-500' : 'bg-red-500'
            )}
          />
          <span>{isConnected ? 'Live' : 'Reconnecting...'}</span>
        </div>
      )}

      {/* Collapse Toggle */}
      <button
        onClick={() => setCollapsed(!collapsed)}
        className="flex items-center justify-center gap-2 px-4 py-3 border-t border-white/[0.06] text-white/25 hover:text-white/60 transition-colors text-xs"
      >
        {collapsed ? (
          <ChevronRight className="w-4 h-4" />
        ) : (
          <>
            <ChevronLeft className="w-4 h-4" />
            <span>Collapse</span>
          </>
        )}
      </button>
    </aside>
  );
}