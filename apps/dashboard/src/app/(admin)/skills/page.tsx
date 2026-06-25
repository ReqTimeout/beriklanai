'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Brain, Zap, CheckCircle2, XCircle, Settings } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function SkillsPage() {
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
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const skillsData = data as any;
  const skills: any[] = skillsData?.skills ?? [];
  const timestamp = skillsData?.generatedAt ? new Date(skillsData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-fuchsia-500/20 to-pink-500/20">
              <Brain className="w-6 h-6 text-fuchsia-400" />
            </div>
            Skills
          </h1>
          <p className="text-sm text-zinc-500 ml-1">AI skill toggles + capability matrix</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-fuchsia-500/10"><Brain className="w-4 h-4 text-fuchsia-400" /></div>
            Active Skills
          </h3>
          {skills.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
              <Brain className="w-10 h-10 mb-3 text-zinc-700" />
              <p className="text-sm">No skills configured</p>
            </div>
          ) : (
            <div className="space-y-2">
              {skills.map((skill: any, i: number) => (
                <div key={i} className="flex items-center justify-between py-3 px-4 bg-zinc-800/40 border border-zinc-800/60 rounded-xl">
                  <div className="flex items-center gap-3">
                    {skill.enabled ? (
                      <CheckCircle2 className="w-4 h-4 text-green-400" />
                    ) : (
                      <XCircle className="w-4 h-4 text-zinc-600" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-white">{skill.name || skill.id}</p>
                      {skill.description && <p className="text-xs text-zinc-500 mt-0.5">{skill.description}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {skill.category && (
                      <Badge className="bg-zinc-700/50 text-zinc-300 border-0 text-[10px]">{skill.category}</Badge>
                    )}
                    <Badge className={`${skill.enabled ? 'bg-green-500/15 text-green-400 border-green-500/30' : 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30'} border text-[10px]`}>
                      {skill.enabled ? 'active' : 'disabled'}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/skills · {skills.length} skills · Last updated: {timestamp}
      </p>
    </div>
  );
}