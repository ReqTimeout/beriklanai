import { cn } from "@/lib/utils";

interface HealthScoreProps {
  score: number; // 0-100
  label?: string;
  className?: string;
  hideWhenUnknown?: boolean;
}

export function HealthScore({
  score,
  label,
  className,
  hideWhenUnknown,
}: HealthScoreProps) {
  if (hideWhenUnknown && (score == null || Number.isNaN(score))) {
    return (
      <div className={cn("flex items-center justify-between text-xs", className)}>
        <span className="text-muted-foreground">{label || "Health"}</span>
        <span className="text-muted-foreground">—</span>
      </div>
    );
  }
  const clamped = Math.max(0, Math.min(100, score));
  const color =
    clamped >= 80
      ? "bg-success"
      : clamped >= 60
        ? "bg-warning"
        : "bg-destructive";
  const labelColor =
    clamped >= 80
      ? "text-success"
      : clamped >= 60
        ? "text-warning"
        : "text-destructive";

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label || "Health"}</span>
        <span className={cn("font-semibold tabular-nums", labelColor)}>
          {clamped}/100
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full transition-all", color)}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
