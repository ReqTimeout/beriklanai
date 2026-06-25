'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, Home } from 'lucide-react';

interface BreadcrumbItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
}

interface BreadcrumbProps {
  items?: BreadcrumbItem[];
  className?: string;
}

const routeLabels: Record<string, string> = {
  dashboard: 'Dashboard',
  clients: 'Klien',
  divisions: 'Divisi',
  queues: 'Antrean',
  workers: 'Workers',
  strategy: 'Strategi',
  reporting: 'Laporan',
  supervision: 'Supervisi',
  credentials: 'Kredensial',
  alerts: 'Notifikasi',
  logs: 'Log Sistem',
  terminal: 'Terminal',
  settings: 'Pengaturan',
  skills: 'Skills',
  'lp-audit': 'LP Audit',
  market: 'Riset Pasar',
  'google-ads': 'Google Ads',
  seo: 'SEO',
  'meta-ads': 'Meta Ads',
  analytics: 'Analytics',
  outbound: 'Outbound',
  briefing: 'Briefing',
  'ai-learning': 'AI Learning',
  'keyword-miner': 'Keyword Miner',
  login: 'Login',
  onboard: 'Onboarding',
  detail: 'Detail',
  health: 'Health',
};

export function Breadcrumb({ items, className = '' }: BreadcrumbProps) {
  const pathname = usePathname();

  // Auto-generate breadcrumb from path if items not provided
  const breadcrumbItems: BreadcrumbItem[] = items || (() => {
    const segments = pathname.split('/').filter(Boolean);
    const result: BreadcrumbItem[] = [];

    // Always start with Dashboard
    result.push({ label: 'Dashboard', href: '/dashboard' });

    let accumulatedPath = '';
    for (const segment of segments) {
      accumulatedPath += `/${segment}`;
      
      // Skip dashboard as it's already added
      if (segment === 'dashboard') continue;
      
      const label = routeLabels[segment] || 
        segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      result.push({ label, href: accumulatedPath });
    }

    // Last item is current page — no link
    if (result.length > 0) {
      result[result.length - 1].href = undefined;
    }

    return result;
  })();

  if (breadcrumbItems.length <= 1) return null;

  return (
    <nav className={`flex items-center gap-1 text-sm ${className}`} aria-label="Breadcrumb">
      {breadcrumbItems.map((item, index) => (
        <span key={item.label} className="flex items-center">
          {index > 0 && (
            <ChevronRight className="w-4 h-4 text-zinc-600 mx-1" />
          )}
          {item.href ? (
            <Link
              href={item.href}
              className="text-zinc-400 hover:text-zinc-200 transition-colors flex items-center gap-1"
            >
              {index === 0 && <Home className="w-3.5 h-3.5" />}
              <span>{item.label}</span>
            </Link>
          ) : (
            <span className="text-zinc-200 font-medium">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}