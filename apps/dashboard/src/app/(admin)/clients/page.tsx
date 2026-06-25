'use client';
import { useAdminClients, useAdminComprehensive } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
import { Users, RefreshCw, Plus, Search, Globe, ChevronRight, Filter, Crown, Star, Award } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';
import { CardSkeleton } from '@/components/admin/skeleton';
import type { Client } from '@/lib/types';

const TIER_CONFIG: Record<string, { color: string; gradient: string; icon: React.ElementType }> = {
  premium: { color: 'text-amber-400', gradient: 'from-amber-500/10 to-orange-500/10', icon: Crown },
  standard: { color: 'text-zinc-300', gradient: 'from-zinc-500/10 to-zinc-600/10', icon: Star },
  starter: { color: 'text-emerald-400', gradient: 'from-emerald-500/10 to-green-500/10', icon: Award },
};

const STATUS_CONFIG: Record<string, { bg: string; text: string }> = {
  active: { bg: 'bg-emerald-500/15', text: 'text-emerald-400' },
  pause: { bg: 'bg-amber-500/15', text: 'text-amber-400' },
  trial: { bg: 'bg-blue-500/15', text: 'text-blue-400' },
};

// Map abbreviated service names to labels
const SERVICE_LABELS: Record<string, string> = {
  'google_ads': '📊 G-Ads',
  'google-ads': '📊 G-Ads',
  'meta_ads': '📘 Meta',
  'meta-ads': '📘 Meta',
  'seo': '🔍 SEO',
  'analytics': '📈 Analytics',
  'outbound': '📤 Outbound',
  'briefing': '📋 Briefing',
};

function formatScore(score: number | undefined): string {
  if (score === undefined || score === null) return '—';
  return `${score}%`;
}

function getScoreColor(score: number | undefined): string {
  if (!score) return 'text-zinc-500';
  if (score >= 80) return 'text-emerald-400';
  if (score >= 60) return 'text-amber-400';
  return 'text-red-400';
}

function ClientCard({ client }: { client: Client }) {
  const router = useRouter();
  const tierKey = (client.tier?.toLowerCase() || 'standard') as keyof typeof TIER_CONFIG;
  const tierConfig = TIER_CONFIG[tierKey] || TIER_CONFIG.standard;
  const TierIcon = tierConfig.icon;
  const statusKey = (client.status || 'active') as keyof typeof STATUS_CONFIG;
  const statusConfig = STATUS_CONFIG[statusKey] || STATUS_CONFIG.active;
  const services = client.layanan || [];
  
  return (
    <Link href={`/clients/${client.client_id || client.id}`}>
      <Card className={`
        bg-gradient-to-br ${tierConfig.gradient} 
        border-zinc-800 hover:border-zinc-700/80 
        hover:-translate-y-1 hover:shadow-lg 
        transition-all duration-300 cursor-pointer group
        relative overflow-hidden
      `}>
        <CardContent className="p-5">
          {/* Header badges */}
          <div className="flex items-start justify-between mb-4">
            <Badge className={`
              ${tierConfig.color} bg-zinc-800/60 border border-zinc-700/50
            `}>
              <TierIcon className="w-3 h-3 mr-1" />
              {client.tier || 'Standard'}
            </Badge>
            <Badge className={`${statusConfig.bg} ${statusConfig.text} border-0`}>
              {client.status === 'active' ? '🟢' : client.status === 'pause' ? '🟡' : '⚫'} {client.status}
            </Badge>
          </div>

          {/* Client name & domain */}
          <div className="space-y-2 mb-4">
            <h3 className="text-base font-bold text-white truncate">
              {client.nama}
            </h3>
            <div className="flex items-center gap-1.5 text-xs text-zinc-500">
              <Globe className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{client.domain || '—'}</span>
            </div>
          </div>

          {/* Services */}
          <div className="flex flex-wrap gap-1.5 mb-4">
            {services.length > 0 ? (
              services.slice(0, 4).map((svc: string) => (
                <Badge key={svc} className="bg-zinc-800/80 text-zinc-300 border-0 text-[10px]">
                  {SERVICE_LABELS[svc] || svc}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-zinc-600">No services</span>
            )}
          </div>

          {/* Score indicator */}
          <div className="flex items-center justify-between pt-3 border-t border-zinc-800">
            <span className="text-xs text-zinc-500">Health Score</span>
            <span className={`text-sm font-bold font-mono ${getScoreColor(client.overall_score)}`}>
              {formatScore(client.overall_score)}
            </span>
          </div>

          {/* Arrow */}
          <ChevronRight className="absolute bottom-4 right-4 w-4 h-4 text-zinc-600 group-hover:text-white group-hover:translate-x-1 transition-all" />
        </CardContent>
      </Card>
    </Link>
  );
}

export default function ClientsPage() {
  const router = useRouter();
  const { data: clientsData, isLoading, error, refetch } = useAdminClients();
  const { data: comprehensive } = useAdminComprehensive();
  
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [tierFilter, setTierFilter] = useState<string>('all');

  // Use client list from comprehensive or direct API
  const allClients = (clientsData || comprehensive?.clients || []) as Client[];

  // Apply filters
  const filteredClients = allClients.filter(client => {
    const matchesSearch = !search || 
      client.nama?.toLowerCase().includes(search.toLowerCase()) ||
      client.domain?.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === 'all' || client.status === statusFilter;
    const matchesTier = tierFilter === 'all' || client.tier?.toLowerCase() === tierFilter;
    return matchesSearch && matchesStatus && matchesTier;
  });

  // Auto-refresh every 5 minutes
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 5 * 60 * 1000,
    onRefresh: refetch,
    immediate: false,
  });

  // Stats
  const activeCount = allClients.filter(c => c.status === 'active').length;
  const pausedCount = allClients.filter(c => c.status === 'pause').length;
  const trialCount = allClients.filter(c => c.status === 'trial').length;

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <Breadcrumb />

        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2">
              <Users className="w-6 h-6 text-zinc-400" />
              Klien
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              {allClients.length} klien registered • {activeCount} aktif • {pausedCount} pause
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button 
              onClick={() => forceRefresh()} 
              variant="outline" 
              size="sm"
              className="border-zinc-700 text-zinc-300"
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari klien..."
              className="pl-10 bg-zinc-900 border-zinc-800 text-white placeholder:text-zinc-600"
            />
          </div>
          
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-zinc-300 text-sm"
          >
            <option value="all">Semua Status</option>
            <option value="active">🟢 Active</option>
            <option value="pause">🟡 Pause</option>
            <option value="trial">⚫ Trial</option>
          </select>

          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value)}
            className="px-3 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-zinc-300 text-sm"
          >
            <option value="all">Semua Tier</option>
            <option value="premium">🏆 Premium</option>
            <option value="standard">⭐ Standard</option>
            <option value="starter">🥉 Starter</option>
          </select>

          <span className="text-sm text-zinc-500 ml-auto">
            Showing {filteredClients.length} of {allClients.length}
          </span>
        </div>

        {/* Loading State */}
        {isLoading && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <CardSkeleton key={i} className="h-36" />
            ))}
          </div>
        )}

        {/* Error State */}
        {error && (
          <div className="flex flex-col items-center justify-center py-16 text-center bg-zinc-900/50 rounded-xl border border-red-900/30">
            <p className="text-red-400 mb-4">{error.message}</p>
            <Button onClick={() => forceRefresh()} className="bg-red-600 hover:bg-red-700">
              <RefreshCw className="w-4 h-4 mr-2" /> Coba Lagi
            </Button>
          </div>
        )}

        {/* Client Grid */}
        {!isLoading && !error && (
          filteredClients.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="p-4 rounded-2xl bg-zinc-800/50 mb-4">
                <Users className="w-8 h-8 text-zinc-600" />
              </div>
              <h3 className="text-lg font-medium text-zinc-300 mb-1">Tidak ada klien ditemukan</h3>
              <p className="text-sm text-zinc-500">Coba ubah filter atau kata kunci pencarian</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredClients.map((client) => (
                <ClientCard key={client.client_id || client.id} client={client} />
              ))}
            </div>
          )
        )}

        {/* Footer */}
        <div className="flex items-center justify-center gap-2 pt-4">
          <div className="h-px flex-1 max-w-[100px] bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
          <span className="text-xs text-zinc-600">Source: /api/admin/clients</span>
          <div className="h-px flex-1 max-w-[100px] bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
        </div>
      </div>
    </ErrorBoundary>
  );
}