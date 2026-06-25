import { SkeletonKpiGrid, SkeletonCard, SkeletonBlock } from "@/components/admin/skeleton";

export default function AdminLoading() {
  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-2">
        <SkeletonBlock className="h-4 w-24" />
        <SkeletonBlock className="h-4 w-2" />
        <SkeletonBlock className="h-4 w-32" />
      </div>
      <SkeletonKpiGrid />
      <SkeletonCard rows={4} />
    </div>
  );
}
