import { Breadcrumb } from '@/components/admin/breadcrumb';

export default function DashboardLoading() {
  return (
    <div className="space-y-6">
      <Breadcrumb />
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <div className="h-8 w-64 rounded-lg bg-zinc-800/50 animate-pulse" />
          <div className="h-4 w-48 rounded bg-zinc-800/50 animate-pulse" />
        </div>
        <div className="w-9 h-9 rounded-lg bg-zinc-800/50 animate-pulse" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[1, 2, 3, 4, 5, 6].map(i => (
          <div key={i} className="h-32 rounded-xl bg-zinc-800/50 animate-pulse" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 bg-zinc-800/50 border border-zinc-700/50 rounded-xl overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-700/50">
            <div className="w-4 h-4 rounded bg-zinc-700/50 animate-pulse" />
            <div className="h-4 w-24 rounded bg-zinc-700/50 animate-pulse" />
          </div>
          <div className="p-4">
            <div className="flex items-end justify-center gap-2 h-40">
              {[60, 85, 100, 75, 90, 120, 110].map((_, i) => (
                <div key={i} className="flex items-end gap-1">
                  <div className="w-6 bg-zinc-700/50 rounded-t animate-pulse" style={{ height: `${_}%` }} />
                  <div className="w-6 bg-zinc-700/30 rounded-t animate-pulse" style={{ height: `${_ * 0.75}%` }} />
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="lg:col-span-2 bg-zinc-800/50 border border-zinc-700/50 rounded-xl overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-700/50">
            <div className="w-4 h-4 rounded bg-zinc-700/50 animate-pulse" />
            <div className="h-4 w-20 rounded bg-zinc-700/50 animate-pulse" />
          </div>
          <div className="p-3 space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="flex items-center gap-2 p-3 rounded-lg bg-zinc-900/50">
                <div className="w-4 h-4 rounded bg-zinc-700/50 animate-pulse" />
                <div className="flex-1">
                  <div className="h-4 w-32 rounded bg-zinc-700/50 animate-pulse" />
                  <div className="h-3 w-20 rounded bg-zinc-700/30 animate-pulse mt-1" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="bg-zinc-800/50 border border-zinc-700/50 rounded-xl overflow-hidden">
        <div className="flex items-center gap-3 p-4 border-b border-zinc-700/50">
          <div className="w-4 h-4 rounded bg-zinc-700/50 animate-pulse" />
          <div className="h-4 w-24 rounded bg-zinc-700/50 animate-pulse" />
        </div>
        <div className="p-0">
          <div className="divide-y divide-zinc-800/60">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="flex items-center justify-between px-5 py-4">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded bg-zinc-700/50 animate-pulse" />
                  <div className="space-y-1">
                    <div className="h-4 w-28 rounded bg-zinc-700/50 animate-pulse" />
                    <div className="h-3 w-20 rounded bg-zinc-700/30 animate-pulse" />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-5 w-16 rounded bg-zinc-700/50 animate-pulse" />
                  <div className="h-5 w-16 rounded bg-zinc-700/50 animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-center gap-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
        <div className="h-4 w-48 rounded bg-zinc-700/50 animate-pulse" />
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-700 to-transparent" />
      </div>
    </div>
  );
}