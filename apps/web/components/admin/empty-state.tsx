import type { ReactNode } from "react";

/**
 * Empty state for admin pages. Shows icon, title, description, and optional CTA.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={
        "rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center " +
        (className ?? "")
      }
    >
      <div className="mx-auto flex max-w-md flex-col items-center gap-2">
        {icon && <div className="text-slate-600">{icon}</div>}
        <p className="text-sm font-medium text-slate-200">{title}</p>
        {description && <p className="text-xs text-slate-400">{description}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}