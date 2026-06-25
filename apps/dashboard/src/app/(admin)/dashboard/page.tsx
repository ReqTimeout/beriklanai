'use client';
import { useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { 
  LayoutDashboard, 
  Users, 
  CheckCircle2, 
  AlertTriangle, 
  Activity,
  RefreshCw,
  Play,
  BarChart3,
  Clock,
  ChevronRight,
  Brain,
  Server,
  TrendingUp,
  AlertCircle,
  XCircle,
  Zap,
  Cpu,
  Database,
  Mail,
  FileText,
  ArrowUpRight,
  ArrowDownRight,
  ChevronDown,
  Search,
  Bell,
  CircleCheck,
} from 'lucide-react';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { 
  useAdminComprehensive, 
  useBrainStatus,
  useRunCrons,
  useAdminClients 
} from '@/lib/api';
import { useAutoRefresh } from '@/lib/use-auto-refresh';
import { useWebSocket } from '@/lib/use-websocket';
import { SparklineChart } from '@/components/charts';
import type { DashboardData, Client, Alert, AlertLevel, DivisionHealth, BrainStatus } from '@/lib/types';
import { useState, useEffect } from 'react';

// ─── Utilities ─────────────────────────────────────────────────────
function formatCurrency(num: number): string {
  if (!num || num === 0) return 'Rp 0';
  if (num >= 1000000) return `Rp ${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `Rp ${(num / 1000).toFixed(0)}K`;
  return `Rp ${num.toLocaleString('id-ID')}`;
}

function formatNumber(num: number): string {
  return num?.toLocaleString('id-ID') || '0';
}

function getRelativeTime(dateStr: string): string {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  
  if (diffMins < 1) return ' baru saja';
  if (diffMins < 60) return `${diffMins}m lalu`;
  if (diffHours < 24) return `${diffHours}h lalu`;
  if (diffDays < 7) return `${diffDays}d lalu`;
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Selamat Pagi';
  if (hour < 18) return 'Selamat Siang';
  return 'Selamat Malam';
}

// ─── Components ─────────────────────────────────────────────────

function StatusIndicator({ status }: { status: 'ok' | 'loading' | 'error' }) {
  const config = {
    ok: 'bg-emerald-500',
    loading: 'bg-amber-500 animate-pulse',
    error: 'bg-red-500',
  };
  return <span className={`w-2 h-2 rounded-full ${config[status]}`} />;
}

interface KPIWidgetProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ElementType;
  trend?: number;
  trendPositive?: boolean;
  sparklineData?: number[];
  severity?: 'default' | 'warning' | 'error' | 'success';
  onClick?: () => void;
}

function KPIWidget({ 
  title, 
  value, 
  subtitle, 
  icon: Icon, 
  trend, 
  trendPositive = true,
  sparklineData,
  severity = 'default',
  onClick 
}: KPIWidgetProps) {
  const severityConfig = {
    default: {
      bg: 'bg-zinc-800/50 hover:bg-zinc-800 border-zinc-700 hover:border-zinc-600',
      icon: 'text-zinc-400',
      ring: '',
    },
    warning: {
      bg: 'bg-amber-950/20 border-amber-700/50 hover:border-amber-600/50',
      icon: 'text-amber-400',
      ring: 'ring-1 ring-amber-500/30',
    },
    error: {
      bg: 'bg-red-950/20 border-red-700/50 hover:border-red-600/50',
      icon: 'text-red-400',
      ring: 'ring-1 ring-red-500/30',
    },
    success: {
      bg: 'bg-emerald-950/20 border-emerald-700/50 hover:border-emerald-600/50',
      icon: 'text-emerald-400',
      ring: 'ring-1 ring-emerald-500/30',
    },
  };
  
  const config = severityConfig[severity];
  
  return (
    <button 
      onClick={onClick}
      className={`flex flex-col gap-3 p-5 rounded-xl border transition-all duration-200 text-left w-full ${config.bg} ${config.ring}`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon className={`w-4 h-4 ${config.icon}`} />
          <span className="text-xs font-medium text-zinc-400 uppercase tracking-wide">{title}</span>
        </div>
        {trend !== undefined && (
          <div className={`flex items-center gap-1 text-xs font-medium ${
            (trendPositive && trend >= 0) || (!trendPositive && trend < 0) 
              ? 'text-emerald-400' 
              : 'text-red-400'
          }`}>
            {trend >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
            <span>{Math.abs(trend || 0)}%</span>
          </div>
        )}
      </div>
      <div className="text-3xl font-bold text-white font-mono tracking-tight">
        {value}
      </div>
      {subtitle && (
        <div className="flex items-center justify-between">
          <div className="text-xs text-zinc-500">{subtitle}</div>
          {sparklineData && sparklineData.length > 0 && (
            <SparklineChart 
              data={sparklineData} 
              color={severity === 'error' ? '#f87171' : severity === 'warning' ? '#fbbf24' : '#22c55e'} 
              width={60} 
              height={24} 
            />
          )}
        </div>
      )}
    </button>
  );
}

interface DivisionBarProps {
  name: string;
  score: number;
  icon?: string;
}

function DivisionBar({ name, score, icon }: DivisionBarProps) {
  const getColor = (s: number) => {
    if (s >= 80) return 'bg-emerald-500';
    if (s >= 60) return 'bg-amber-500';
    return 'bg-red-500';
  };
  
  const getTextColor = (s: number) => {
    if (s >= 80) return 'text-emerald-400';
    if (s >= 60) return 'text-amber-400';
    return 'text-red-400';
  };
  
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-400 flex items-center gap-1.5">
          {icon && <span>{icon}</span>}
          {name}
        </span>
        <span className={`font-mono font-semibold ${getTextColor(score)}`}>{score}%</span>
      </div>
      <div className="h-1.5 bg-zinc-700 rounded-full overflow-hidden">
        <div 
          className={`h-full rounded-full transition-all duration-500 ${getColor(score)}`}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  );
}

interface AlertItemProps {
  alert: Alert;
}

function AlertItem({ alert }: AlertItemProps) {
  const levelConfig: Record<AlertLevel, { bg: string; text: string; icon: string }> = {
    critical: { bg: 'bg-red-500/15', text: 'text-red-400', icon: '●' },
    high: { bg: 'bg-red-500/15', text: 'text-red-400', icon: '●' },
    warning: { bg: 'bg-amber-500/15', text: 'text-amber-400', icon: '●' },
    info: { bg: 'bg-blue-500/15', text: 'text-blue-400', icon: '●' },
  };
  
  const config = levelConfig[alert.level as AlertLevel] || levelConfig.info;
  
  return (
    <Link 
      href="/alerts"
      className="flex items-start gap-3 p-3 rounded-lg bg-zinc-800/30 hover:bg-zinc-800/60 transition-colors cursor-pointer group"
    >
      <span className={`text-xs font-bold ${config.text}`}>{config.icon}</span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-zinc-200 truncate">
          {alert.message || alert.title}
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5">
          <span>{alert.client_name || 'System'}</span>
          <span>•</span>
          <span>{getRelativeTime(alert.created_at || '')}</span>
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-zinc-600 group-hover:text-zinc-400 transition-colors" />
    </Link>
  );
}

interface RuntimeStatusProps {
  name: string;
  status: 'ok' | 'error' | 'loading';
  lastRun?: string;
}

function RuntimeStatusBar({ name, status, lastRun }: RuntimeStatusProps) {
  return (
    <div className="flex items-center gap-2 text-xs font-mono">
      <StatusIndicator status={status} />
      <span className="text-zinc-500">{name}:</span>
      <span className={status === 'ok' ? 'text-emerald-400' : status === 'loading' ? 'text-amber-400' : 'text-red-400'}>
        {status.toUpperCase()}
      </span>
    </div>
  );
}

// ─── Main Dashboard Component ─────────────────────────────────
export default function DashboardPage() {
  const router = useRouter();
  const { data, isLoading, error, refetch } = useAdminComprehensive();
  const { data: brainStatus } = useBrainStatus();
  const { data: clients } = useAdminClients();
  
  const [filterText, setFilterText] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterTier, setFilterTier] = useState<string>('all');

  // WebSocket for real-time updates
  const { isConnected } = useWebSocket({
    autoConnect: true,
    onMessage: useCallback((msg: any) => {
      if (msg.type === 'system_event' || msg.type === 'badge_update') {
        refetch();
      }
    }, [refetch]),
  });

  // Auto-refresh every 60 seconds
  const { forceRefresh, isRefreshing, lastRefreshed } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  // Run crons mutation
  const { mutate: runCrons, isPending: isRunningCrons } = useRunCrons();

  // Memoized derived data
  const dashboardData = data as DashboardData | undefined;
  
  const totalClients = dashboardData?.total_clients ?? 0;
  const activeClients = dashboardData?.active_clients ?? 0;
  const alerts = dashboardData?.recent_alerts ?? [];
  const alertCount = dashboardData?.open_alerts ?? 0;
  const criticalCount = dashboardData?.critical_alerts ?? 0;
  const health = dashboardData?.overall_health ?? 0;
  const divHealth = dashboardData?.division_health ?? {} as DivisionHealth;
  const queueData = dashboardData?.queues;
  
  const workers = (dashboardData?.workers || []) as any[];
  const pendingQueue = queueData ? 
    (queueData.brain?.count || 0) + (queueData.human?.count || 0) + (queueData.worker?.count || 0) 
    : 0;

  // Filtered clients
  const filteredClients = useMemo(() => {
    let c: Client[] = (clients as Client[]) || (dashboardData?.clients as Client[]) || [];
    if (filterText) {
      const ft = filterText.toLowerCase();
      c = c.filter((cl: Client) => 
        cl.nama?.toLowerCase().includes(ft) || 
        cl.domain?.toLowerCase().includes(ft)
      );
    }
    if (filterStatus !== 'all') {
      c = c.filter((cl: Client) => cl.status === filterStatus);
    }
    if (filterTier !== 'all') {
      c = c.filter((cl: Client) => cl.tier === filterTier);
    }
    return c.slice(0, 10); // Limit to 10 for display
  }, [clients, dashboardData?.clients, filterText, filterStatus, filterTier]);

  // Render loading state
  if (isLoading) {
    return (
      <div className="space-y-6">
        <Breadcrumb />
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-48 bg-zinc-800 rounded" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1,2,3,4].map(i => (
              <div key={i} className="h-32 bg-zinc-800/50 rounded-xl border border-zinc-700" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 h-64 bg-zinc-800/50 rounded-xl border border-zinc-700" />
            <div className="h-64 bg-zinc-800/50 rounded-xl border border-zinc-700" />
          </div>
        </div>
      </div>
    );
  }

  // Render error state
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Breadcrumb />
        <div className="p-6 rounded-2xl bg-red-950/30 border border-red-800/50 text-center max-w-md">
          <XCircle className="w-12 h-12 text-red-400 mx-auto mb-4" />
          <h2 className="text-lg font-semibold text-zinc-100 mb-2">Gagal Memuat Data</h2>
          <p className="text-zinc-400 text-sm mb-4">{error.message}</p>
          <Button onClick={() => forceRefresh()} className="bg-blue-600 hover:bg-blue-700">
            <RefreshCw className="w-4 h-4 mr-2" /> Coba Lagi
          </Button>
        </div>
      </div>
    );
  }

  const timestamp = dashboardData?.generatedAt 
    ? new Date(dashboardData.generatedAt).toLocaleString('id-ID', { 
        timeZone: 'Asia/Jakarta', 
        dateStyle: 'medium', 
        timeStyle: 'short' 
      })
    : lastRefreshed?.toLocaleString('id-ID', { 
        timeZone: 'Asia/Jakarta', 
        dateStyle: 'medium', 
        timeStyle: 'short' 
      }) || '—';

  return (
    <ErrorBoundary>
      <div className="space-y-6 pb-8">
        {/* Breadcrumb */}
        <Breadcrumb />

        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-zinc-100 flex items-center gap-2">
              <LayoutDashboard className="w-6 h-6 text-zinc-400" />
              Dashboard
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              {getGreeting()}! Kontrol pusat agency untuk keputusan intervensi harian.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 border border-zinc-700 rounded-lg text-xs text-zinc-400">
              <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
              {isConnected ? 'Live' : 'Offline'}
            </div>
            <Button 
              variant="ghost" 
              size="icon" 
              onClick={() => forceRefresh()}
              disabled={isRefreshing}
            >
              <RefreshCw className={`w-4 h-4 text-zinc-400 ${isRefreshing ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>

        {/* Runtime Status Strip */}
        <div className="flex items-center gap-4 px-4 py-2.5 bg-zinc-800/40 border border-zinc-700/50 rounded-lg flex-wrap">
          {workers.slice(0, 5).map((w: any) => (
            <RuntimeStatusBar 
              key={w.worker_name || w.name}
              name={w.worker_name || w.name}
              status={w.consecutive_failures > 0 || w.consecutiveFailures > 0 ? 'error' : 'ok'}
              lastRun={w.last_run}
            />
          ))}
          {workers.length === 0 && (
            <>
              <RuntimeStatusBar name="openclaw-controller" status="ok" />
              <RuntimeStatusBar name="cns-watcher" status="ok" />
              <RuntimeStatusBar name="ads-monitor" status="ok" />
              <RuntimeStatusBar name="memory-indexer" status="ok" />
            </>
          )}
        </div>

        {/* KPI Widgets */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KPIWidget
            title="Total Klien"
            value={formatNumber(totalClients)}
            icon={Users}
            onClick={() => router.push('/clients')}
          />
          <KPIWidget
            title="Klien Aktif"
            value={formatNumber(activeClients)}
            icon={CheckCircle2}
            subtitle={`dari ${totalClients} klien`}
            severity={activeClients === 0 ? 'warning' : 'default'}
            onClick={() => router.push('/clients')}
          />
          <KPIWidget
            title="Alert Terbuka"
            value={formatNumber(alertCount)}
            icon={AlertTriangle}
            subtitle={`${criticalCount} Critical`}
            severity={criticalCount > 0 ? 'error' : alertCount > 0 ? 'warning' : 'success'}
            onClick={() => router.push('/alerts')}
          />
          <KPIWidget
            title="Health Score"
            value={`${health}%`}
            icon={Activity}
            subtitle="Rata-rata agency"
            severity={health >= 80 ? 'success' : health >= 60 ? 'warning' : 'error'}
            onClick={() => router.push('/health')}
          />
        </div>

        {/* Division Health & AI Brain */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Division Health */}
          <div className="lg:col-span-2 bg-zinc-800/40 border border-zinc-700/50 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-zinc-400" />
                <span className="text-sm font-semibold text-zinc-200">Division Health</span>
              </div>
              <Link href="/divisions" className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1">
                Lihat Semua <ChevronRight className="w-3 h-3" />
              </Link>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <DivisionBar name="Google Ads" score={divHealth?.google_ads ?? 0} icon="📊" />
              <DivisionBar name="SEO" score={divHealth?.seo ?? 0} icon="🔍" />
              <DivisionBar name="Meta Ads" score={divHealth?.meta_ads ?? 0} icon="📘" />
              <DivisionBar name="Analytics" score={divHealth?.analytics ?? 0} icon="📈" />
              <DivisionBar name="Outbound" score={divHealth?.outbound ?? 0} icon="📤" />
              <DivisionBar name="Briefing" score={divHealth?.briefing ?? 0} icon="📋" />
              <DivisionBar name="AI Learning" score={divHealth?.ai_learning ?? 0} icon="🧠" />
              <DivisionBar name="Keyword Miner" score={divHealth?.keyword_miner ?? 0} icon="⛏️" />
            </div>
          </div>

          {/* AI Brain Status */}
          <div className="bg-zinc-800/40 border border-zinc-700/50 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-purple-400" />
                <span className="text-sm font-semibold text-zinc-200">AI Brain Status</span>
              </div>
              <div className={`w-2 h-2 rounded-full ${brainStatus?.status === 'online' ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
            </div>
            
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">Model</span>
                <span className="text-xs font-mono text-zinc-300">{brainStatus?.model || 'gemini-2.0-flash'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">Cache Hit Rate</span>
                <span className="text-xs font-mono text-emerald-400">{brainStatus?.cache_hit_rate || 0}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">Calls Today</span>
                <span className="text-xs font-mono text-zinc-300">{brainStatus?.total_calls_today || 0}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500">Uptime</span>
                <span className="text-xs font-mono text-zinc-300">{brainStatus?.uptime || '99.9%'}</span>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-zinc-700/50">
              <Link href="/learning" className="flex items-center justify-center gap-2 w-full py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 bg-zinc-700/30 hover:bg-zinc-700/50 rounded-lg transition-colors">
                <Cpu className="w-3 h-3" /> Buka AI Terminal
              </Link>
            </div>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap gap-2">
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => runCrons()}
            disabled={isRunningCrons}
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            <Play className={`w-3 h-3 mr-2 ${isRunningCrons ? 'animate-spin' : ''}`} />
            {isRunningCrons ? 'Menjalankan...' : 'Run All Crons'}
          </Button>
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => forceRefresh()}
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={`w-3 h-3 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh Data
          </Button>
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => router.push('/reporting')}
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            <FileText className="w-3 h-3 mr-2" />
            Gen Report
          </Button>
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => router.push('/queues')}
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            <Mail className="w-3 h-3 mr-2" />
            Antrean ({pendingQueue})
          </Button>
        </div>

        {/* Recent Alerts */}
        <div className="bg-zinc-800/40 border border-zinc-700/50 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-700/50">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-zinc-400" />
              <span className="text-sm font-semibold text-zinc-200">Recent Alerts</span>
            </div>
            <Link href="/alerts" className="text-xs text-blue-400 hover:text-blue-300">
              Lihat Semua →
            </Link>
          </div>
          <div className="p-2 space-y-1">
            {alerts.length > 0 ? (
              alerts.slice(0, 5).map((alert: Alert, idx: number) => (
                <AlertItem key={alert.id || idx} alert={alert} />
              ))
            ) : (
              <div className="flex items-center justify-center gap-2 py-8 text-zinc-500">
                <CircleCheck className="w-5 h-5 text-emerald-500" />
                <span className="text-sm">Tidak ada alert terkini</span>
              </div>
            )}
          </div>
        </div>

        {/* Client Table */}
        <div className="bg-zinc-800/40 border border-zinc-700/50 rounded-xl overflow-hidden">
          {/* Filters */}
          <div className="flex items-center gap-3 p-4 border-b border-zinc-700/50 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-zinc-400" />
              <input
                type="text"
                placeholder="Cari klien..."
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                className="flex-1 bg-transparent text-sm outline-none text-zinc-200 placeholder-zinc-500"
              />
            </div>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-3 py-2 text-sm bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-300 outline-none"
            >
              <option value="all">Semua Status</option>
              <option value="active">Active</option>
              <option value="pause">Pause</option>
              <option value="trial">Trial</option>
            </select>
            <select
              value={filterTier}
              onChange={(e) => setFilterTier(e.target.value)}
              className="px-3 py-2 text-sm bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-300 outline-none"
            >
              <option value="all">Semua Tier</option>
              <option value="premium">Premium</option>
              <option value="standard">Standard</option>
              <option value="starter">Starter</option>
            </select>
            <span className="text-xs text-zinc-500 ml-auto">
              Showing {filteredClients.length} of {totalClients} klien
            </span>
          </div>

          {/* Table Header */}
          <div className="grid grid-cols-12 gap-3 px-4 py-2 bg-zinc-800/50 border-b border-zinc-700/50 text-xs font-medium text-zinc-400 uppercase">
            <div className="col-span-3">Klien</div>
            <div className="col-span-2">Status</div>
            <div className="col-span-2 text-right">Score</div>
            <div className="col-span-2 text-right">Alerts</div>
            <div className="col-span-2 text-right">Last Sync</div>
            <div className="col-span-1"></div>
          </div>

          {/* Table Rows */}
          <div className="divide-y divide-zinc-700/30">
            {filteredClients.length > 0 ? (
              filteredClients.map((client: Client) => (
                <div 
                  key={client.client_id || client.id}
                  className="grid grid-cols-12 gap-3 px-4 py-3 hover:bg-zinc-800/30 transition-colors items-center"
                >
                  <div className="col-span-3 flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-zinc-700 flex items-center justify-center text-sm font-semibold text-zinc-300">
                      {(client.nama || '?').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-200 truncate">{client.nama}</div>
                      <div className="text-xs text-zinc-500 truncate">{client.domain}</div>
                    </div>
                  </div>
                  <div className="col-span-2">
                    <Badge variant={client.status === 'active' ? 'default' : client.status === 'pause' ? 'secondary' : 'outline'}>
                      {client.status}
                    </Badge>
                  </div>
                  <div className="col-span-2 text-right">
                    <span className={`font-mono font-semibold ${
                      (client.overall_score ?? 0) >= 80 ? 'text-emerald-400' :
                      (client.overall_score ?? 0) >= 60 ? 'text-amber-400' : 'text-red-400'
                    }`}>
                      {client.overall_score || 0}%
                    </span>
                  </div>
                  <div className="col-span-2 text-right">
                    <span className={`font-mono ${
                      (client.alert_count || 0) > 0 ? 'text-amber-400' : 'text-zinc-400'
                    }`}>
                      {client.alert_count || 0}
                    </span>
                  </div>
                  <div className="col-span-2 text-right text-xs text-zinc-500">
                    {getRelativeTime(client.last_sync || '')}
                  </div>
                  <div className="col-span-1 text-right">
                    <Button 
                      variant="ghost" 
                      size="sm"
                      onClick={() => router.push(`/clients/${client.client_id}`)}
                    >
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                <Users className="w-8 h-8 mb-2 opacity-50" />
                <span className="text-sm">Tidak ada klien ditemukan</span>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-zinc-700/50">
            <span className="text-xs text-zinc-500">
              Updated: {timestamp}
            </span>
            <Link href="/clients" className="text-xs text-blue-400 hover:text-blue-300">
              Lihat Semua Klien →
            </Link>
          </div>
        </div>

        {/* Footer Info */}
        <div className="flex items-center justify-center gap-2 pt-4">
          <div className="h-px flex-1 max-w-[100px] bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
          <span className="text-xs text-zinc-600">
            Source: /api/admin/comprehensive • Auto-refresh: 1 min
          </span>
          <div className="h-px flex-1 max-w-[100px] bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
        </div>
      </div>
    </ErrorBoundary>
  );
}