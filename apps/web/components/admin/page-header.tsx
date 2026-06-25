import type { ReactNode } from "react";
import { Breadcrumbs, type BreadcrumbItem } from "./breadcrumbs";
import { LastUpdated } from "./footer";
import { cn } from "@/lib/utils";

/**
 * PageHeader — shadboard-style page header.
 *
 *   [Breadcrumbs]              [LastUpdated | Actions]
 *   <Title>                     [Primary Button]
 *   <Description>
 */
export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  /** Right-aligned buttons (Primary, Secondary, etc.) */
  actions?: ReactNode;
  /** Optional breadcrumb trail (rendered above title) */
  breadcrumbs?: BreadcrumbItem[];
  /** Last-updated timestamp (rendered next to title) */
  lastUpdated?: string | null;
  /** Optional subtitle (e.g. client name) */
  subtitle?: ReactNode;
  /** Compact mode for nested pages */
  compact?: boolean;
  className?: string;
}

export function PageHeader({
  title,
  description,
  icon,
  actions,
  breadcrumbs,
  lastUpdated,
  subtitle,
  compact = false,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3",
        !compact && "pb-2",
        className,
      )}
    >
      {/* Top row: breadcrumbs + actions */}
      {(breadcrumbs || lastUpdated) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
          {lastUpdated && (
            <LastUpdated iso={lastUpdated} className="shrink-0" />
          )}
        </div>
      )}

      {/* Title row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            {icon && (
              <span className="text-muted-foreground shrink-0">{icon}</span>
            )}
            <h1
              className={cn(
                "tracking-tight",
                compact ? "text-lg font-semibold" : "text-2xl font-bold",
              )}
            >
              {title}
            </h1>
            {subtitle && (
              <span className="text-muted-foreground text-sm">{subtitle}</span>
            )}
          </div>
          {description && (
            <p
              className={cn(
                "text-muted-foreground",
                compact ? "text-xs" : "text-sm",
              )}
            >
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
    </header>
  );
}