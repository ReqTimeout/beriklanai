import { Skeleton } from '@/components/ui/skeleton';

interface SkeletonCardProps {
  className?: string;
}

// Skeleton for dashboard KPI cards
export function DashboardKPISkeleton({ className }: SkeletonCardProps) {
  return (
    <div className={`flex flex-col gap-3 p-5 rounded-xl border border-zinc-700 bg-zinc-800/50 ${className}`}>
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-12" />
      </div>
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-3 w-20" />
    </div>
  );
}

// Skeleton for table rows
export function TableRowSkeleton({ columns = 6 }: { columns?: number }) {
  return (
    <div className="flex items-center gap-4 p-4 border-b border-zinc-700/50">
      {Array.from({ length: columns }).map((_, i) => (
        <Skeleton 
          key={i} 
          className={`h-4 ${i === 0 ? 'w-32' : i === columns - 1 ? 'w-16' : 'flex-1'}`} 
        />
      ))}
    </div>
  );
}

// Skeleton for division health bars
export function DivisionHealthSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-2 flex-1 rounded-full" />
          <Skeleton className="h-4 w-10" />
        </div>
      ))}
    </div>
  );
}

// Skeleton for client cards in table
export function ClientTableSkeleton() {
  return (
    <div className="space-y-2">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 p-4 rounded-lg bg-zinc-800/30 border border-zinc-700/30">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
      ))}
    </div>
  );
}

// Generic skeleton card (for any card-based layout)
export function CardSkeleton({ className }: SkeletonCardProps) {
  return (
    <div className={`rounded-xl border border-zinc-700 bg-zinc-800/50 p-6 space-y-4 ${className}`}>
      <div className="flex items-center justify-between">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-16" />
      </div>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

// Skeleton for sidebar badge count
export function SidebarBadgeSkeleton() {
  return <Skeleton className="h-4 w-4 rounded-full bg-red-500/50" />;
}

// Skeleton for alert items
export function AlertItemSkeleton() {
  return (
    <div className="flex items-start gap-3 p-3 rounded-lg bg-zinc-800/30">
      <Skeleton className="h-4 w-4 rounded-full" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  );
}

// Skeleton for queue items
export function QueueItemSkeleton() {
  return (
    <div className="flex items-center gap-4 p-4 border-b border-zinc-700/30">
      <Skeleton className="h-8 w-8 rounded" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
      <Skeleton className="h-6 w-20 rounded-full" />
    </div>
  );
}

// Skeleton for stats cards
export function StatsCardSkeleton() {
  return (
    <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 text-center">
      <Skeleton className="h-8 w-12 mx-auto" />
      <Skeleton className="h-3 w-20 mx-auto mt-2" />
    </div>
  );
}