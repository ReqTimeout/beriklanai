'use client';
import { useEffect } from 'react';
import { useAuthStore } from '@/lib/store';
import { useRouter } from 'next/navigation';
import { useClientDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TrendingUp, TrendingDown, RefreshCw, Clock, Globe, BarChart3, Target, Zap } from 'lucide-react';
import Link from 'next/link';

function KPICard({ label, value, change, positive, icon: Icon }: { label: string; value: string; change?: string; positive?: boolean; icon?: React.ElementType }) {
  return (
    <Card className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border-zinc-800 rounded-xl overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-3">
          {Icon && <div className="p-1.5 rounded-lg bg-violet-500/10"><Icon className="w-4 h-4 text-violet-400" /></div>}
          <span className="text-xs text-zinc-500 uppercase tracking-wider font-medium">{label}</span>
        </div>
        <p className="text-2xl font-bold text-white">{value}</p>
        {change && (
          <div className="flex items-center gap-1 mt-2">
            {positive ? <TrendingUp className="w-3 h-3 text-green-400" /> : <TrendingDown className="w-3 h-3 text-red-400" />}
            <span className={`text-xs ${positive ? 'text-green-400' : 'text-red-400'}`}>{change}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ClientDashboardPage() {
  const { user, token } = useAuthStore();
  const router = useRouter();

  const { data, isLoading, error, refetch } = useClientDashboard(user?.clientId || '');

  useEffect(() => {
    if (!token && !user?.clientId) {
      router.push('/client/login');
    }
  }, [token, user, router]);

  if (!user?.clientId) {
    return (
      <div className="flex flex-col items-center justify-center h-64">
        <p className="text-zinc-500">Please login first</p>
        <Link href="/client/login"><Button variant="outline" className="mt-4 border-zinc-700">Go to Login</Button></Link>
      </div>
    );
  }

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <div className="h-8 w-48 rounded animate-shimmer"></div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map(i => <div key={i} className="h-28 rounded-xl animate-shimmer"></div>)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[1, 2].map(i => <div key={i} className="h-48 rounded-xl animate-shimmer"></div>)}
      </div>
    </div>
  );

  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-4">
      <p className="text-red-400">Failed to load dashboard: {error.message}</p>
      <Button onClick={() => refetch()} variant="outline" className="border-zinc-700">Retry</Button>
    </div>
  );

  // Backend returns { success, data: {...}, generatedAt }
  const clientData = data?.data || {};
  const divisionScores = clientData.divisionScores || {};
  const funnelHealth = clientData.funnelHealth || {};
  const timestamp = clientData.generatedAt ? new Date(clientData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-8 animate-page-enter">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white">
            Welcome, {clientData.nama || user?.name || 'Client'}
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Your business performance overview — {timestamp}</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* Division Scores */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Overall Health" value={`${Math.round(divisionScores.overall || 0)}%`} icon={Zap} />
        <KPICard label="Google Ads" value={`${Math.round(divisionScores.googleAds || 0)}%`} icon={Target} />
        <KPICard label="SEO" value={`${Math.round(divisionScores.seo || 0)}%`} icon={Globe} />
        <KPICard label="Analytics" value={`${Math.round(divisionScores.analytics || 0)}%`} icon={BarChart3} />
      </div>

      {/* Funnel Health */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-white font-semibold flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-cyan-500/10"><BarChart3 className="w-4 h-4 text-cyan-400" /></div>
              Funnel Health
            </h3>
            <Badge className={`${funnelHealth.label === 'Critical' ? 'bg-red-500/15 text-red-400 border-red-500/30' : funnelHealth.label === 'Warning' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-green-500/15 text-green-400 border-green-500/30'} border text-[10px]`}>
              {funnelHealth.label || '—'}
            </Badge>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Sessions', value: funnelHealth.sessions ?? 0 },
              { label: 'Users', value: funnelHealth.users ?? 0 },
              { label: 'Conversions', value: funnelHealth.conversions ?? 0 },
              { label: 'Conv. Rate', value: funnelHealth.conversionRate ? `${(funnelHealth.conversionRate * 100).toFixed(1)}%` : '—' },
            ].map((s) => (
              <div key={s.label} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-white">{s.value}</p>
                <p className="text-xs text-zinc-500 mt-1">{s.label}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* AI Analyst */}
      {clientData.aiAnalyst && (
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardContent className="p-5">
            <h3 className="text-white font-semibold mb-3 flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-violet-500/10"><Zap className="w-4 h-4 text-violet-400" /></div>
              AI Analyst
            </h3>
            <div className="p-4 rounded-xl bg-violet-500/5 border border-violet-500/10">
              <p className="text-zinc-300 text-sm leading-relaxed">{clientData.aiAnalyst}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Division Quick Links */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { href: '/client/google-ads', label: 'Google Ads', icon: '📊', active: clientData.services?.includes('google-ads') },
          { href: '/client/seo', label: 'SEO', icon: '🔍', active: clientData.services?.includes('seo') },
          { href: '/client/analytics', label: 'Analytics', icon: '📈', active: clientData.services?.includes('analytics') },
          { href: '/client/reports', label: 'Reports', icon: '📋', active: true },
        ].map((tab) => (
          <Link key={tab.href} href={tab.href}>
            <Card className={`bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden hover:border-violet-500/30 hover:bg-zinc-800/60 cursor-pointer transition-all ${!tab.active ? 'opacity-40' : ''}`}>
              <CardContent className="p-4 text-center">
                <span className="text-2xl">{tab.icon}</span>
                <p className="text-sm text-white mt-2">{tab.label}</p>
                {!tab.active && <p className="text-[10px] text-zinc-600 mt-0.5">Not active</p>}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/client/dashboard · Scope: {clientData.nama} only · Client-scoped, no data leakage
      </p>
    </div>
  );
}