'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, TrendingUp, Search, FileText, BarChart3, Mail, Brain, Globe, Users } from 'lucide-react';
import Link from 'next/link';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { CardSkeleton, DivisionHealthSkeleton } from '@/components/admin/skeleton';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

const DIVISION_META: Record<string, { icon: React.ElementType; color: string; desc: string }> = {
  'google-ads': { icon: TrendingUp, color: 'from-blue-500 to-cyan-500', desc: 'Campaign monitoring + diagnosis' },
  'seo': { icon: Globe, color: 'from-green-500 to-emerald-500', desc: 'Keywords → Article → Index → Rank' },
  'meta-ads': { icon: FileText, color: 'from-indigo-500 to-violet-500', desc: 'Facebook/Instagram Ads' },
  'analytics': { icon: BarChart3, color: 'from-cyan-500 to-blue-500', desc: 'Funnel + health + anomaly' },
  'outbound': { icon: Mail, color: 'from-pink-500 to-rose-500', desc: 'Prospect → Email → Pipeline' },
  'briefing': { icon: FileText, color: 'from-indigo-500 to-purple-500', desc: 'Work plan → Task orchestration' },
  'ai-learning': { icon: Brain, color: 'from-fuchsia-500 to-pink-500', desc: 'Pattern learning + strategy extraction' },
};

function buildDivisions(clients: any[]) {
  const divSlugs = ['google-ads', 'seo', 'meta-ads', 'analytics', 'outbound', 'briefing', 'ai-learning', 'keyword-miner'];
  return divSlugs.map(slug => {
    const serviceMap: Record<string, string> = {
      'google-ads': 'google-ads',
      'seo': 'seo',
      'meta-ads': 'meta-ads',
      'analytics': 'analytics',
      'outbound': 'outbound',
      'briefing': 'briefing',
      'ai-learning': 'ai-learning',
    };
    const matchedClients = clients.filter((c: any) =>
      (c.services || []).includes(serviceMap[slug] || slug)
    );
    const avgHealth = matchedClients.length > 0
      ? Math.round(matchedClients.reduce((s: number, c: any) => s + (c.kpi?.businessHealthScore || 0), 0) / matchedClients.length)
      : 0;
    return {
      slug,
      name: slug.split('-').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
      clients: matchedClients.length,
      health: avgHealth,
      clientsList: matchedClients,
    };
  });
}

export default function DivisionsPage() {
   const { data, isLoading, refetch } = useAdminDashboard();
   const { forceRefresh, isRefreshing, lastRefreshed } = useAutoRefresh({
     interval: 60000,
     onRefresh: refetch,
     immediate: false,
   });

if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <CardSkeleton className="h-8 w-48" />
          <CardSkeleton className="h-4 w-64" />
        </div>
        <CardSkeleton className="h-9 w-24" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <CardSkeleton key={i} className="h-36" />
        ))}
      </div>
      <CardSkeleton className="h-64" />
    </div>
  );

  const clients: any[] = data?.clients ?? data?.divisionsAndClients ?? [];
  const divisions = buildDivisions(clients);
  const timestamp = data?.generatedAt ? new Date(data.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">All Divisions</h1>
          <p className="text-zinc-400 mt-1">Agency-wide division overview — {timestamp}</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
           <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
         </Button>
      </div>

      {/* Division Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {divisions.map((div: any) => {
          const meta = DIVISION_META[div.slug] || { icon: BarChart3, color: 'from-zinc-500 to-zinc-600', desc: div.slug };
          const Icon = meta.icon;
          return (
            <Link key={div.slug} href={`/divisions/${div.slug}`}>
              <Card className="bg-zinc-800/50 border-zinc-700/50 hover:border-violet-500/50 hover:bg-zinc-800/80 cursor-pointer transition-all">
                <CardContent className="p-5">
                  <div className="flex items-start gap-4">
                    <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${meta.color} flex items-center justify-center flex-shrink-0`}>
                      <Icon className="w-5 h-5 text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-white font-semibold">{div.name || div.slug}</h3>
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">{meta.desc}</p>
                      <div className="flex items-center gap-2 mt-3">
                        <Badge className="bg-zinc-700/50 text-zinc-300 border-0 text-xs">
                          <Users className="w-3 h-3 mr-1" />{div.clients} clients
                        </Badge>
                        {div.health != null && (
                          <Badge className={`${(div.health as number) >= 80 ? 'bg-green-500/10 text-green-400' : (div.health as number) >= 50 ? 'bg-amber-500/10 text-amber-400' : 'bg-red-500/10 text-red-400'} border-0 text-xs`}>
                            {div.health}% health
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Division List Evidence */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">Division Evidence</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {divisions.map((div: any) => (
              <div key={div.slug} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                <div>
                  <p className="text-white font-medium text-sm">{div.name || div.slug}</p>
                  <p className="text-xs text-zinc-500">
                    {div.clients} clients
                    {div.health != null ? ` · ${div.health}% health` : ''}
                  </p>
                </div>
                <Link href={`/divisions/${div.slug}`}>
                  <Button size="sm" variant="ghost" className="text-zinc-400 hover:text-white">
                    View →
                  </Button>
                </Link>
              </div>
            ))}
            {divisions.length === 0 && (
              <p className="text-zinc-500 text-center py-6">No divisions returned from API</p>
            )}
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/dashboard · {divisions.length} divisions loaded · Last updated: {timestamp}
      </p>
    </div>
  );
}