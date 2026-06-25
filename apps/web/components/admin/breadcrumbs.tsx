import * as React from "react";
import Link from "next/link";
import { ChevronRight, Home } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Breadcrumb — shadboard-style navigation breadcrumbs.
 *
 * Usage:
 *   <Breadcrumbs items={[
 *     { label: "Clients", href: "/admin/clients" },
 *     { label: "Best Property", href: "/admin/clients/123" },
 *     { label: "Edit" }, // current page (no href)
 *   ]} />
 */
export interface BreadcrumbItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
}

export interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumbs({ items, className }: BreadcrumbsProps) {
  if (!items || items.length === 0) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      className={cn(
        "text-muted-foreground flex items-center gap-1.5 text-xs",
        className,
      )}
    >
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        const isFirst = i === 0;
        return (
          <React.Fragment key={`${item.label}-${i}`}>
            {i > 0 && (
              <ChevronRight
                className="text-muted-foreground/40 size-3 shrink-0"
                aria-hidden
              />
            )}
            {item.href && !isLast ? (
              <Link
                href={item.href}
                className="hover:text-foreground inline-flex max-w-[180px] items-center gap-1 truncate transition-colors"
                title={item.label}
              >
                {isFirst && !item.icon ? (
                  <Home className="size-3 shrink-0" />
                ) : (
                  item.icon
                )}
                <span className="truncate">{item.label}</span>
              </Link>
            ) : (
              <span
                className={cn(
                  "inline-flex max-w-[200px] items-center gap-1 truncate",
                  isLast && "text-foreground font-medium",
                )}
                title={item.label}
                aria-current={isLast ? "page" : undefined}
              >
                {isFirst && !item.icon ? (
                  <Home className="size-3 shrink-0" />
                ) : (
                  item.icon
                )}
                <span className="truncate">{item.label}</span>
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

/**
 * Helper to auto-generate breadcrumbs from a path array.
 * Example: ["admin", "clients", "123"] →
 *   Home > Clients > 123
 */
export function pathToBreadcrumbs(
  segments: Array<{ label: string; href?: string }>,
): BreadcrumbItem[] {
  return segments.map((s) => ({
    label: s.label,
    href: s.href,
  }));
}