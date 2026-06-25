"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  AlertCircle,
  type LucideIcon,
} from "lucide-react";
import type { ActionCenterItem } from "@/lib/api/types";

const categoryConfig: Record<
  string,
  { icon: LucideIcon; color: string; bg: string }
> = {
  approval: {
    icon: CheckCircle2,
    color: "text-blue-600",
    bg: "bg-blue-50",
  },
  worker: {
    icon: AlertCircle,
    color: "text-destructive",
    bg: "bg-destructive/5",
  },
  credential: {
    icon: AlertTriangle,
    color: "text-destructive",
    bg: "bg-destructive/5",
  },
  data: {
    icon: Clock,
    color: "text-warning",
    bg: "bg-warning/5",
  },
  report: {
    icon: CheckCircle2,
    color: "text-green-600",
    bg: "bg-green-50",
  },
  briefing: {
    icon: AlertCircle,
    color: "text-purple-600",
    bg: "bg-purple-50",
  },
};

export function ActionCard({ item }: { item: ActionCenterItem }) {
  const cfg = categoryConfig[item.category] ?? categoryConfig.data;
  const Icon = cfg.icon;

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border p-4 transition-colors hover:bg-accent/50",
      )}
    >
      <div className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", cfg.bg)}>
        <Icon className={cn("size-5", cfg.color)} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
          {item.description}
        </p>
      </div>
      <Link
        href={item.cta_url}
        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
      >
        {item.cta_label}
      </Link>
    </div>
  );
}
