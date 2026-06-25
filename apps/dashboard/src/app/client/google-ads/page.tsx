'use client';
import { useClientDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TrendingUp, TrendingDown, RefreshCw, Target } from 'lucide-react';
import { useAuthStore } from '@/lib/store';
import Link from 'next/link';

function KPICard({ label, value, change, positive, icon: Icon }: { label: string; value: string; change?: string; positive?: boolean; icon?: React.ElementType }) {
  return (
    <Card className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border-zinc-800 rounded-xl overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-3">
          {Icon && <div className="p-1.5 rounded-lg bg-blue-500/10"><Icon className="w-4 h-4 text-blue-400" /></div>}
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

export default function ClientGoogleAdsPage() {
  const { user } = useAuthStore();
  const { data, isLoading, error, refetch } = useClientDashboard(user?.clientId || '');

  if (isLoading) return (
    <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>
  );

  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-4">
      <p className="text-red-400">Failed to load: {error.message}</p>
      <Button onClick={() => refetch()} variant="outline" className="border-zinc-700">Retry</Button>
    </div>
  );

  const clientData = data?.data || {};
  const campaigns = clientData.topCampaigns || [];
  const divisionScores = clientData.divisionScores || {};
  const funnelHealth = clientData.funnelHealth || {};
  const timestamp = clientData.generatedAt ? new Date(clientData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20">
              <Target className="w-6 h-6 text-blue-400" />
            </div>
            Google Ads
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Campaign performance — {timestamp}</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Google Ads Score" value={`${Math.round(divisionScores.googleAds || 0)}%`} icon={Target} />
        <KPICard label="Funnel Health" value={`${funnelHealth?.score || 0}%`} icon={TrendingUp} />
        <KPICard label="Conversions" value={funnelHealth?.conversions ?? 0} icon={Target} />
        <KPICard label="Sessions" value={funnelHealth?.sessions ?? 0} icon={TrendingUp} />
      </div>

      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-blue-500/10"><Target className="w-4 h-4 text-blue-400" /></div>
            Top Campaigns
          </h3>
          {campaigns.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
              <Target className="w-10 h-10 mb-3 text-zinc-700" />
              <p className="text-sm">No campaign data available</p>
            </div>
          ) : (
            <div className="space-y-3">
              {campaigns.slice(0, 8).map((c: any, i: number) => (
                <div key={i} className="flex items-center justify-between py-3 border-b border-zinc-800/60 last:border-0 hover:bg-zinc-800/30 transition-colors px-2 -mx-2 rounded">
                  <div>
                    <p className="text-sm font-medium text-white">{c.campaign_name || `Campaign ${i + 1}`}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {c.impressions?.toLocaleString() ?? 0} impressions · {c.clicks?.toLocaleString() ?? 0} clicks
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-sm text-right">
                    <div>
                      <p className="text-white font-medium">{c.cost ? `Rp ${Number(c.cost).toLocaleString('id-ID')}` : '—'}</p>
                      <p className="text-xs text-zinc-500">spend</p>
                    </div>
                    <div>
                      <p className="text-green-400 font-medium">{c.conversions ?? 0}</p>
                      <p className="text-xs text-zinc-500">conv</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {clientData.aiAnalyst && (
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardContent className="p-5">
            <h3 className="text-white font-semibold mb-3 flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-violet-500/10"><TrendingUp className="w-4 h-4 text-violet-400" /></div>
              AI Analyst
            </h3>
            <div className="p-4 rounded-xl bg-violet-500/5 border border-violet-500/10">
              <p className="text-zinc-300 text-sm">{clientData.aiAnalyst}</p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end">
        <Link href="/client/dashboard">
          <Button variant="ghost" size="sm" className="text-zinc-500 hover:text-white">← Back to Dashboard</Button>
        </Link>
      </div>

      <p className="text-xs text-zinc-600 text-center">Source: /api/client/dashboard · {campaigns.length} campaigns loaded</p>
    </div>
  );
}