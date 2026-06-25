'use client';
import { useClientDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Globe, TrendingUp, FileText, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useAuthStore } from '@/lib/store';

function KPICard({ label, value, sub, icon: Icon }: { label: string; value: string | number; sub?: string; icon: React.ElementType }) {
  return (
    <Card className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border-zinc-800 rounded-xl overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-center gap-2 mb-3">
          {Icon && <div className="p-1.5 rounded-lg bg-green-500/10"><Icon className="w-4 h-4 text-green-400" /></div>}
          <span className="text-xs text-zinc-500 uppercase tracking-wider font-medium">{label}</span>
        </div>
        <p className="text-2xl font-bold text-white">{value}</p>
        {sub && <p className="text-xs text-zinc-500 mt-1">{sub}</p>}
      </CardContent>
    </Card>
  );
}

export default function ClientSeoPage() {
  const { user } = useAuthStore();
  const { data, isLoading, error, refetch } = useClientDashboard(user?.clientId || '');

  if (isLoading) return (
    <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin"></div></div>
  );

  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-4">
      <p className="text-red-400">Failed to load: {error.message}</p>
      <Button onClick={() => refetch()} variant="outline" className="border-zinc-700">Retry</Button>
    </div>
  );

  const clientData = data?.data || {};
  const seoHighlights = clientData.seoHighlights || {};
  const divisionScores = clientData.divisionScores || {};
  const topKeywords = seoHighlights.topKeywords || [];
  const timestamp = clientData.generatedAt ? new Date(clientData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  const publishedKeywords = topKeywords.filter((k: any) => k.status === 'published');
  const pendingKeywords = topKeywords.filter((k: any) => k.status === 'pending');

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-green-500/20 to-emerald-500/20">
              <Globe className="w-6 h-6 text-green-400" />
            </div>
            SEO & Content
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Keyword rankings + article tracking — {timestamp}</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="SEO Score" value={`${Math.round(divisionScores.seo || 0)}%`} icon={TrendingUp} />
        <KPICard label="Keywords Tracked" value={seoHighlights.totalKeywords ?? 0} icon={Globe} />
        <KPICard label="Published" value={publishedKeywords.length} icon={FileText} />
        <KPICard label="Pending" value={pendingKeywords.length} icon={FileText} />
      </div>

      {/* Top Keywords */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-green-500/10"><Globe className="w-4 h-4 text-green-400" /></div>
            Top Keywords
          </h3>
          {topKeywords.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
              <Globe className="w-10 h-10 mb-3 text-zinc-700" />
              <p className="text-sm">No keywords tracked yet</p>
            </div>
          ) : (
            <div className="space-y-2">
              {topKeywords.slice(0, 10).map((k: any, i: number) => (
                <div key={i} className="flex items-center justify-between py-3 px-3 hover:bg-zinc-800/30 transition-colors rounded-lg">
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-zinc-600 w-5 text-right">{i + 1}</span>
                    <div>
                      <p className="text-sm text-white">{k.keyword}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <Badge className={`${k.status === 'published' ? 'bg-green-500/15 text-green-400 border-green-500/30' : 'bg-amber-500/15 text-amber-400 border-amber-500/30'} border text-[10px]`}>
                          {k.status}
                        </Badge>
                        {k.urlPublikasi ? (
                          <a href={k.urlPublikasi} target="_blank" rel="noopener noreferrer" className="text-[10px] text-blue-400 hover:text-blue-300 flex items-center gap-1">
                            <ExternalLink className="w-3 h-3" /> view
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Link href="/client/dashboard">
          <Button variant="ghost" size="sm" className="text-zinc-500 hover:text-white">← Back to Dashboard</Button>
        </Link>
      </div>

      <p className="text-xs text-zinc-600 text-center">Source: /api/client/dashboard · {topKeywords.length} keywords · No data leakage</p>
    </div>
  );
}