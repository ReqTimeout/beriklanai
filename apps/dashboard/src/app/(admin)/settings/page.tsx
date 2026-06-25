'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Settings as SettingsIcon, Zap, AlertTriangle } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function SettingsPage() {
  const { data, isLoading, refetch } = useAdminDashboard();
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const settingsData = data as any;
  const settings: Record<string, string> = settingsData?.settings ?? {};
  const rows: any[] = settingsData?.rows ?? [];
  const timestamp = settingsData?.generatedAt ? new Date(settingsData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/20">
              <SettingsIcon className="w-6 h-6 text-amber-400" />
            </div>
            Settings
          </h1>
          <p className="text-sm text-zinc-500 ml-1">System configuration + operational toggles</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
            <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
      </div>

      {/* Active Toggles */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-amber-500/10"><Zap className="w-4 h-4 text-amber-400" /></div>
            Active Toggles
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {Object.entries(settings).map(([key, value]) => (
              <div key={key} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4">
                <p className="text-xs text-zinc-500 uppercase tracking-wider font-medium mb-1">{key}</p>
                <p className="text-white font-bold text-lg">
                  {value === '1' || value === 'true' ? (
                    <span className="text-green-400">ON</span>
                  ) : value === '0' || value === 'false' ? (
                    <span className="text-zinc-500">OFF</span>
                  ) : (
                    value
                  )}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* All Settings Rows */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-amber-500/10"><SettingsIcon className="w-4 h-4 text-amber-400" /></div>
            All Settings ({rows.length})
          </h3>
          <div className="space-y-2">
            {rows.map((row: any, i: number) => (
              <div key={i} className="flex items-center justify-between py-3 px-4 bg-zinc-800/40 border border-zinc-800/60 rounded-xl">
                <div>
                  <p className="text-sm font-medium text-white font-mono">{row.key}</p>
                  <p className="text-xs text-zinc-500 mt-0.5">Updated: {row.updated_at}</p>
                </div>
                <Badge className="bg-zinc-700/50 text-zinc-300 border-0 text-xs font-mono">
                  {row.value}
                </Badge>
              </div>
            ))}
            {rows.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                <SettingsIcon className="w-10 h-10 mb-3 text-zinc-700" />
                <p className="text-sm">No settings rows found</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Warning */}
      <Card className="bg-amber-500/5 border-amber-500/20 rounded-xl overflow-hidden">
        <CardContent className="p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
          <div>
            <p className="text-white text-sm font-medium">Configuration changes require backend restart</p>
            <p className="text-zinc-400 text-xs mt-0.5">Settings are read from database. Restart chat-server.js to apply changes.</p>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/settings · {rows.length} rows · Last updated: {timestamp}
      </p>
    </div>
  );
}