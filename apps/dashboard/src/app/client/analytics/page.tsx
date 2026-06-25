'use client';
import { useClientDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, BarChart3, TrendingUp, Users, Clock } from 'lucide-react';
import Link from 'next/link';
import { useAuthStore } from '@/lib/store';

function KPICard({ label, value, icon: Icon }: { label: string; value: string | number; icon: React.ElementType }) {
  return (
    <Card className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border-zinc-800 rounded-xl overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-3">
          {Icon && <div className="p-1.5 rounded-lg bg-cyan-500/10"><Icon className="w-4 h-4 text-cyan-400" /></div>}
          <span className="text-xs text-zinc-500 uppercase tracking-wider font-medium">{label}</span>
        </div>
        <p className="text-2xl font-bold text-white">{value}</p>
      </CardContent>
    </Card>
  );
}

export default function ClientAnalyticsPage() {
  const { user } = useAuthStore();
  const { data, isLoading, error, refetch } = useClientDashboard(user?.clientId || '');

  if (!user?.clientId) return (
    <div className="flex flex-col items-center justify-center h-64">
      <p className="text-zinc-500">Please login first</p>
      <Link href="/client/login"><Button variant="outline" className="mt-4 border-zinc-700">Go to Login</Button></Link>
    </div>
  );

  if (isLoading) return (
    <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin"></div></div>
  );

  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-4">
      <p className="text-red-400">Failed to load: {error.message}</p>
      <Button onClick={() => refetch()} variant="outline" className="border-zinc-700">Retry</Button>
    </div>
  );

  const clientData = data?.data || {};
  const funnelHealth = clientData.funnelHealth || {};
  const divisionScores = clientData.divisionScores || {};
  const timestamp = clientData.generatedAt ? new Date(clientData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-cyan-500/20 to-blue-500/20">
              <BarChart3 className="w-6 h-6 text-cyan-400" />
            </div>
            Analytics
          </h1>
          <p className="text-sm text-zinc-500 ml-1">GA4 + funnel performance — {timestamp}</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Analytics Score" value={`${Math.round(divisionScores.analytics || 0)}%`} icon={BarChart3} />
        <KPICard label="Sessions" value={funnelHealth.sessions ?? 0} icon={Users} />
        <KPICard label="Users" value={funnelHealth.users ?? 0} icon={Users} />
        <KPICard label="Conversions" value={funnelHealth.conversions ?? 0} icon={TrendingUp} />
      </div>

      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-cyan-500/10"><BarChart3 className="w-4 h-4 text-cyan-400" /></div>
            Funnel Summary
          </h3>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Sessions', value: funnelHealth.sessions ?? 0 },
              { label: 'Users', value: funnelHealth.users ?? 0 },
              { label: 'Conversions', value: funnelHealth.conversions ?? 0 },
              { label: 'Conv. Rate', value: funnelHealth.conversionRate != null ? `${(funnelHealth.conversionRate * 100).toFixed(1)}%` : '—' },
            ].map((s) => (
              <div key={s.label} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-3 text-center">
                <p className="text-2xl font-bold text-white">{s.value}</p>
                <p className="text-xs text-zinc-500 mt-1">{s.label}</p>
              </div>
            ))}
          </div>
          {funnelHealth.bottleneck && (
            <div className="mt-4 p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
              <p className="text-xs text-amber-400">
                <span className="font-medium">Bottleneck:</span> {funnelHealth.bottleneck}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Link href="/client/dashboard">
          <Button variant="ghost" size="sm" className="text-zinc-500 hover:text-white">← Back to Dashboard</Button>
        </Link>
      </div>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/client/dashboard · GA4 data via funnelHealth · Client-scoped, no data leakage
      </p>
    </div>
  );
}