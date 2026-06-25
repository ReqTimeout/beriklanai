'use client';
import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, FileText, Clock, Download, Eye, CheckCircle2, X, FileStack } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';

const REPORTS = [
  { id: 1, name: 'Weekly Performance Report — ForYourTrip', type: 'weekly', client: 'ForYourTrip Pariwisata', generatedAt: '2026-05-02T08:00:00Z', status: 'ready', size: '1.2 MB' },
  { id: 2, name: 'Weekly Performance Report — PT Lisaboy', type: 'weekly', client: 'PT Lisaboy Gaya Cantika', generatedAt: '2026-05-02T08:00:00Z', status: 'ready', size: '890 KB' },
  { id: 3, name: 'Weekly Performance Report — Best Property', type: 'weekly', client: 'Best Property Listing', generatedAt: '2026-05-02T08:00:00Z', status: 'ready', size: '1.1 MB' },
  { id: 4, name: 'Weekly Performance Report — For You Tour', type: 'weekly', client: 'For You Tour', generatedAt: '2026-05-02T08:00:00Z', status: 'ready', size: '950 KB' },
  { id: 5, name: 'Monthly Executive Summary — April 2026', type: 'monthly', client: 'All Clients', generatedAt: '2026-05-01T09:00:00Z', status: 'ready', size: '4.5 MB' },
  { id: 6, name: 'Google Ads Diagnosis Report — ForYourTrip', type: 'diagnosis', client: 'ForYourTrip Pariwisata', generatedAt: '2026-04-30T08:00:00Z', status: 'ready', size: '2.1 MB' },
];

export default function ReportingPage() {
  const [filter, setFilter] = useState<'all' | 'weekly' | 'monthly' | 'diagnosis'>('all');
  const [regenerating, setRegenerating] = useState<number | null>(null);

  const filtered = filter === 'all' ? REPORTS : REPORTS.filter(r => r.type === filter);

  async function handleRegenerate(id: number) {
    setRegenerating(id);
    await new Promise(r => setTimeout(r, 2000));
    setRegenerating(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
<h1 className="text-2xl font-bold text-white flex items-center gap-3">
             <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center">
               <FileStack className="w-5 h-5 text-white" />
             </div>
             Reporting
           </h1>
           <p className="text-zinc-400 mt-1">Report artifact management — regenerate, download, share</p>
         </div>
         <Button variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
           <RefreshCw className="w-4 h-4 mr-2" /> Refresh All
         </Button>
</div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Total Reports', value: REPORTS.length, sub: '' },
          { label: 'Ready', value: REPORTS.filter(r => r.status === 'ready').length, sub: '' },
          { label: 'Weekly', value: REPORTS.filter(r => r.type === 'weekly').length, sub: '' },
          { label: 'Monthly', value: REPORTS.filter(r => r.type === 'monthly').length, sub: '' },
        ].map((kpi) => (
          <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
            <CardContent className="p-5">
              <p className="text-sm text-zinc-400">{kpi.label}</p>
              <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        {(['all', 'weekly', 'monthly', 'diagnosis'] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? 'default' : 'outline'}
            className={filter === f ? 'bg-violet-600 hover:bg-violet-500' : 'border-zinc-700 text-zinc-400'}
            onClick={() => setFilter(f)}
          >
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </Button>
        ))}
      </div>

      {/* Report List */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">Report Artifacts</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {filtered.map((r) => (
              <div key={r.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                <div className="flex items-center gap-3">
                  <FileText className="w-4 h-4 text-amber-400" />
                  <div>
                    <p className="text-white text-sm font-medium">{r.name}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-xs text-zinc-500">{r.client}</span>
                      <span className="text-zinc-600">·</span>
                      <span className="text-xs text-zinc-500">
                        {new Date(r.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })}
                      </span>
                      <span className="text-zinc-600">·</span>
                      <span className="text-xs text-zinc-500">{r.size}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={`${
                    r.type === 'weekly' ? 'bg-amber-500/10 text-amber-400' :
                    r.type === 'monthly' ? 'bg-violet-500/10 text-violet-400' :
                    'bg-blue-500/10 text-blue-400'
                  } border-0 text-xs`}>
                    {r.type}
                  </Badge>
                  <Button size="sm" variant="ghost" className="text-zinc-400 hover:text-white">
                    <Eye className="w-4 h-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-zinc-400 hover:text-white"
                    onClick={() => handleRegenerate(r.id)}
                    disabled={regenerating === r.id}
                  >
                    <RefreshCw className={`w-4 h-4 ${regenerating === r.id ? 'animate-spin' : ''}`} />
                  </Button>
                  <Button size="sm" variant="ghost" className="text-zinc-400 hover:text-white">
                    <Download className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <p className="text-zinc-500 text-center py-6">No reports in this category</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Report Schedule */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-3">Generation Schedule</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { label: 'Weekly Reports', desc: 'Every Monday 08:00 WIB', icon: Clock, color: 'text-amber-400' },
              { label: 'Monthly Reports', desc: '1st of month 09:00 WIB', icon: Clock, color: 'text-violet-400' },
              { label: 'Diagnosis Reports', desc: 'Daily after diagnosis run', icon: FileText, color: 'text-blue-400' },
            ].map((s) => (
              <div key={s.label} className="flex items-center gap-3 p-3 bg-zinc-900/50 rounded-xl">
                <s.icon className={`w-5 h-5 ${s.color}`} />
                <div>
                  <p className="text-white text-sm font-medium">{s.label}</p>
                  <p className="text-xs text-zinc-400">{s.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /tmp/agency-os/reports · pdf-weekly-report-v2.js + pdf-monthly-report.js · Generated artifacts
      </p>
    </div>
  );
}