import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'default' | 'info' | 'warning' | 'error';
}

const VARIANTS = {
  default: {
    bg: 'bg-zinc-800/50',
    border: 'border-zinc-700/50',
    text: 'text-zinc-400',
    iconBg: 'bg-zinc-700/50',
  },
  info: {
    bg: 'bg-blue-500/5',
    border: 'border-blue-500/20',
    text: 'text-blue-400',
    iconBg: 'bg-blue-500/10',
  },
  warning: {
    bg: 'bg-amber-500/5',
    border: 'border-amber-500/20',
    text: 'text-amber-400',
    iconBg: 'bg-amber-500/10',
  },
  error: {
    bg: 'bg-red-500/5',
    border: 'border-red-500/20',
    text: 'text-red-400',
    iconBg: 'bg-red-500/10',
  },
};

export function EmptyState({
  icon,
  title = 'Tidak ada data',
  description = 'Data belum tersedia atau belum dimuat.',
  actionLabel,
  onAction,
  variant = 'default',
}: EmptyStateProps) {
  const styles = VARIANTS[variant];

  return (
    <div className={`flex flex-col items-center justify-center py-16 px-4 rounded-xl border ${styles.border} ${styles.bg}`}>
      {icon ? (
        <div className={`w-16 h-16 rounded-2xl ${styles.iconBg} flex items-center justify-center mb-4`}>
          {icon}
        </div>
      ) : (
        <div className={`w-16 h-16 rounded-2xl ${styles.iconBg} flex items-center justify-center mb-4`}>
          <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
      )}
      <h3 className={`text-lg font-semibold ${styles.text} mb-1`}>{title}</h3>
      <p className={`text-sm ${styles.text} text-center max-w-sm mb-6`}>{description}</p>
      {actionLabel && onAction && (
        <Button variant="outline" onClick={onAction} className="border-zinc-600 text-zinc-300 hover:bg-zinc-800">
          <RefreshCw className="w-4 h-4 mr-2" />
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

// Predefined variants for common use cases
export function EmptyClients() {
  return (
    <EmptyState
      title="Belum ada client"
      description="Onboard client pertama Anda untuk mulai memantau divisi dan performa."
      actionLabel="Tambah Client"
      variant="info"
    />
  );
}

export function EmptyAlerts() {
  return (
    <EmptyState
      title="Tidak ada alert"
      description="Semua sistem berjalan normal. Tidak ada alert yang perlu ditangani."
      variant="default"
    />
  );
}

export function EmptyQueue() {
  return (
    <EmptyState
      title="Queue kosong"
      description="Tidak ada item dalam antrean. Sistem akan otomatis mengisi queue saat ada tugas baru."
      variant="default"
    />
  );
}

export function EmptyLogs() {
  return (
    <EmptyState
      title="Tidak ada log"
      description="Belum ada aktivitas yang tercatat."
      variant="default"
    />
  );
}

export function EmptySearch() {
  return (
    <EmptyState
      icon={
        <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      }
      title="Tidak ditemukan"
      description="Coba ubah kata kunci pencarian atau filter."
      variant="info"
    />
  );
}

export function EmptyCredentials() {
  return (
    <EmptyState
      title="Belum ada credential"
      description="Hubungkan platform eksternal (Google Ads, Meta, GA4, GSC) untuk mulai mengelola client."
      actionLabel="Hubungkan Platform"
      variant="warning"
    />
  );
}