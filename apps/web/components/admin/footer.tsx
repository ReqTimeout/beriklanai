import { format } from "date-fns";
import { id as idLocale } from "date-fns/locale";
import { Cpu, Database, Server } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * AppFooter — shadboard-style footer with build info.
 * Renders inside the layout shell, below main content.
 */
export interface AppFooterProps {
  className?: string;
}

export function AppFooter({ className }: AppFooterProps) {
  const year = new Date().getFullYear();
  const buildTime = process.env.NEXT_PUBLIC_BUILD_TIME ?? format(new Date(), "yyyy-MM-dd HH:mm");

  return (
    <footer
      className={cn(
        "border-t bg-background/60",
        "px-4 py-3 md:px-6",
        className,
      )}
    >
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3">
          <span>© {year} AgencyOS</span>
          <span className="text-muted-foreground/50">·</span>
          <span className="font-mono text-xs">build {buildTime}</span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1">
            <Server className="size-3" />
            agency-os
          </span>
          <span className="inline-flex items-center gap-1">
            <Cpu className="size-3" />
            agency-web
          </span>
          <span className="inline-flex items-center gap-1">
            <Database className="size-3" />
            SQLite WAL
          </span>
          <span className="text-muted-foreground/50">·</span>
          <span className="inline-flex items-center gap-1">
            <Database className="size-3" />
            SQLite WAL
          </span>
          <span className="text-muted-foreground/50">·</span>
          <span className="hover:text-foreground inline-flex items-center gap-1 cursor-default">
            <Cpu className="size-3" />
            v2.0.0
          </span>
        </div>
      </div>
    </footer>
  );
}

/** Helper for last-updated timestamp */
export function LastUpdated({
  iso,
  className,
}: {
  iso?: string | null;
  className?: string;
}) {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    return (
      <span className={cn("text-muted-foreground font-mono text-xs", className)}>
        Last updated{" "}
        {format(d, "dd MMM yyyy HH:mm:ss", { locale: idLocale })}
      </span>
    );
  } catch {
    return null;
  }
}