"use client";

import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Clock, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface DataFreshnessProps {
  timestamp: string | Date | null;
  className?: string;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export function DataFreshness({
  timestamp,
  className,
  onRefresh,
  isRefreshing,
}: DataFreshnessProps) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(i);
  }, []);

  if (!timestamp) {
    return (
      <Badge variant="muted" className={cn("gap-1", className)}>
        <Clock className="size-3" />
        No data
      </Badge>
    );
  }

  const date = typeof timestamp === "string" ? new Date(timestamp) : timestamp;
  const age = Date.now() - date.getTime();
  const minutes = age / 60_000;
  const variant =
    minutes < 5
      ? "success"
      : minutes < 30
        ? "warning"
        : "destructive";

  return (
    <Badge
      variant={variant as "success" | "warning" | "destructive"}
      className={cn("gap-1", className)}
    >
      {onRefresh ? (
        <button
          onClick={onRefresh}
          disabled={isRefreshing}
          className="flex items-center gap-1"
        >
          <RefreshCw
            className={cn("size-3", isRefreshing && "animate-spin")}
          />
          {formatDistanceToNow(date, { addSuffix: true })}
        </button>
      ) : (
        <>
          <Clock className="size-3" />
          {formatDistanceToNow(date, { addSuffix: true })}
        </>
      )}
    </Badge>
  );
}
