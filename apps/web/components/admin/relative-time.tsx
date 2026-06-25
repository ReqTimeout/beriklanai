"use client";

import { useEffect, useState } from "react";
import { formatRelativeTime } from "@/lib/api/admin";

/**
 * Mount-safe relative time. Avoids hydration mismatch by rendering "—"
 * on first paint, then swapping to relative time after mount.
 */
export function RelativeTime({
  iso,
  fallback = "—",
  className,
}: {
  iso: string | null | undefined;
  fallback?: string;
  className?: string;
}) {
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return <span className={className ?? "text-slate-500"}>{fallback}</span>;
  }
  if (!iso) {
    return <span className={className ?? "text-slate-500"}>{fallback}</span>;
  }
  return <span className={className ?? "text-slate-300"}>{formatRelativeTime(iso)}</span>;
}

/**
 * Absolute timestamp with relative tooltip. Always renders absolute on server,
 * relative after mount. Use when you want consistency and don't mind hydration.
 */
export function AbsoluteTime({
  iso,
  className,
}: {
  iso: string | null | undefined;
  className?: string;
}) {
  if (!iso) {
    return <span className={className ?? "text-slate-500"}>—</span>;
  }
  const date = new Date(iso);
  const formatted = date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <time dateTime={iso} title={iso} className={className ?? "text-slate-300"}>
      {formatted}
    </time>
  );
}