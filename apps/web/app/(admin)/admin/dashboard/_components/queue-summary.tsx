import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import { topQueueAreas } from "@/lib/api/admin";
import type { ApprovalQueueItem } from "@/lib/api/types";

interface QueueSummaryProps {
  items?: ApprovalQueueItem[];
}

export function QueueSummary({ items }: QueueSummaryProps) {
  const groups = topQueueAreas(items, 5);

  if (groups.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Antrian kosong.
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      {groups.map((q) => {
        const tone =
          q.priority === "critical" || q.priority === "high" ? "amber" : "slate";
        return (
          <Link
            key={q.name}
            href="/admin/queues"
            className="group flex items-center justify-between rounded-md border border-border/60 px-3 py-2 transition-colors hover:border-foreground/30 hover:bg-muted/40"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AdminBadge tone={tone} label={q.priority || "queue"} />
              <span className="truncate text-sm font-medium">{q.name}</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="tabular-nums text-muted-foreground">
                {q.pending} pending
              </span>
              <ChevronRight className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
            </div>
          </Link>
        );
      })}
      <Link
        href="/admin/queues"
        className="block pt-2 text-center text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        Lihat semua antrian →
      </Link>
    </div>
  );
}