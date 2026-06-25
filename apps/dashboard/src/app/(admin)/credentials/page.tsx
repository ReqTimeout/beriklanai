'use client';
import { useCredentialsHealth } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RefreshCw, Shield, CheckCircle2, XCircle, AlertCircle, RotateCw } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function CredentialsPage() {
  const { data, isLoading, error, refetch } = useCredentialsHealth();
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const timestamp = data?.generatedAt ? new Date(data.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  const skills = data?.skills ?? [];
  const connectivity = data?.connectivity ?? [];
  const apiHealth = data?.apiHealth ?? [];

  const failedSkills = skills.filter((s: any) => s.status !== 'ok' && s.status !== 'healthy');
  const failedConnectivity = connectivity.filter((c: any) => !c.ok);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-3">
            <Shield className="w-7 h-7 text-violet-400" /> Credentials & Health
          </h1>
          <p className="text-zinc-400 mt-1">API credentials status, connectivity check, retry/escalation actions</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
            <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
      </div>

      {/* Failed Credentials Alert */}
      {(failedSkills.length > 0 || failedConnectivity.length > 0) && (
        <div className="flex items-center gap-3 px-4 py-3 bg-red-500/10 border border-red-500/20 rounded-xl">
          <XCircle className="w-5 h-5 text-red-400" />
          <span className="text-red-300 text-sm">
            {failedSkills.length + failedConnectivity.length} credential(s) failing — immediate attention required
          </span>
        </div>
      )}

      {/* Skills / API Keys */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">API Credentials / Skills</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-700">
                <TableHead className="text-zinc-400">Skill</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400">Message</TableHead>
                <TableHead className="text-zinc-400">Last Check</TableHead>
                <TableHead className="text-zinc-400">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skills.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="text-center text-zinc-500 py-8">No skill data available</TableCell></TableRow>
              ) : skills.map((s: any, i: number) => {
                const isFailed = s.status !== 'ok' && s.status !== 'healthy';
                return (
                  <TableRow key={i} className="border-zinc-700/50">
                    <TableCell className="text-white font-medium text-sm">{s.name || s.skill || `skill_${i}`}</TableCell>
                    <TableCell>
                      {isFailed
                        ? <Badge className="bg-red-500/10 text-red-400 border-0 gap-1"><XCircle className="w-3 h-3" /> failing</Badge>
                        : <Badge className="bg-green-500/10 text-green-400 border-0 gap-1"><CheckCircle2 className="w-3 h-3" /> healthy</Badge>
                      }
                    </TableCell>
                    <TableCell className="text-zinc-400 text-xs">{s.message || s.error || '—'}</TableCell>
                    <TableCell className="text-zinc-400 text-xs">{s.checked_at ? new Date(s.checked_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</TableCell>
                    <TableCell>
                      {isFailed && (
                        <Button size="sm" variant="ghost" className="text-xs h-7 px-2 text-violet-400 hover:text-white">
                          <RotateCw className="w-3 h-3 mr-1" /> Retry
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Connectivity */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">Connectivity</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-700">
                <TableHead className="text-zinc-400">Endpoint</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400">Latency</TableHead>
                <TableHead className="text-zinc-400">Message</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {connectivity.length === 0 ? (
                <TableRow><TableCell colSpan={4} className="text-center text-zinc-500 py-8">No connectivity data</TableCell></TableRow>
              ) : connectivity.map((c: any, i: number) => (
                <TableRow key={i} className="border-zinc-700/50">
                  <TableCell className="text-white font-medium text-sm">{c.endpoint || c.name || `conn_${i}`}</TableCell>
                  <TableCell>
                    {c.ok
                      ? <Badge className="bg-green-500/10 text-green-400 border-0 gap-1"><CheckCircle2 className="w-3 h-3" /> OK</Badge>
                      : <Badge className="bg-red-500/10 text-red-400 border-0 gap-1"><XCircle className="w-3 h-3" /> failing</Badge>
                    }
                  </TableCell>
                  <TableCell className="text-zinc-400 text-xs">{c.latency ? `${c.latency}ms` : '—'}</TableCell>
                  <TableCell className="text-zinc-400 text-xs">{c.message || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* API Health */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">API Health</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {apiHealth.length === 0 ? (
            <div className="text-center text-zinc-500 py-8">No API health data</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-700">
                  <TableHead className="text-zinc-400">API</TableHead>
                  <TableHead className="text-zinc-400">Status</TableHead>
                  <TableHead className="text-zinc-400">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apiHealth.map((a: any, i: number) => (
                  <TableRow key={i} className="border-zinc-700/50">
                    <TableCell className="text-white font-medium text-sm">{a.name || a.api || `api_${i}`}</TableCell>
                    <TableCell>
                      {a.status === 'ok'
                        ? <Badge className="bg-green-500/10 text-green-400 border-0">OK</Badge>
                        : <Badge className="bg-red-500/10 text-red-400 border-0">FAIL</Badge>
                      }
                    </TableCell>
                    <TableCell className="text-zinc-400 text-xs">{a.details || a.message || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/supervision · Last checked: {timestamp} · Auto-refresh: 5 min
      </p>
    </div>
  );
}
