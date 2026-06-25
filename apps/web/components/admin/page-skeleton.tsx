import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function Shimmer({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-shimmer rounded-md bg-muted/60",
        className,
      )}
    />
  );
}

export function PageSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-4 p-4">
      {/* Header */}
      <div className="space-y-2">
        <Shimmer className="h-3 w-24" />
        <Shimmer className="h-7 w-56" />
        <Shimmer className="h-4 w-80" />
      </div>
      {/* KPI grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: count }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <Shimmer className="h-3 w-20" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Shimmer className="h-8 w-24" />
              <Shimmer className="h-3 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
      {/* Big content block */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <Shimmer className="h-4 w-32" />
            <Shimmer className="h-6 w-16 rounded-full" />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Shimmer className="h-4 w-full" />
          <Shimmer className="h-4 w-full" />
          <Shimmer className="h-4 w-3/4" />
          <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
            <Shimmer className="h-12 w-full" />
            <Shimmer className="h-12 w-full" />
            <Shimmer className="h-12 w-full" />
            <Shimmer className="h-12 w-full" />
          </div>
        </CardContent>
      </Card>
      {/* Footer note — uses regular Skeleton for parity with existing usage */}
      <Skeleton className="h-2 w-32" />
    </div>
  );
}

/**
 * Lighter skeleton for inline blocks — only shimmer, no card wrapper.
 */
export function ShimmerBlock({ className }: { className?: string }) {
  return <Shimmer className={className} />;
}
