"use client";

import { cn } from "@/lib/utils";

interface Props {
  title: string;
  description: string;
  variant: "critical" | "warning" | "info";
  children: React.ReactNode;
}

const variantStyles = {
  critical: {
    border: "border-destructive/20",
    header: "bg-destructive/5",
    badge: "bg-destructive text-white",
    text: "text-destructive",
  },
  warning: {
    border: "border-warning/20",
    header: "bg-warning/5",
    badge: "bg-warning text-white",
    text: "text-warning",
  },
  info: {
    border: "border-blue-200",
    header: "bg-blue-50",
    badge: "bg-blue-600 text-white",
    text: "text-blue-800",
  },
};

export function ActionRequiredBlock({ title, description, variant, children }: Props) {
  const s = variantStyles[variant];
  return (
    <div className={cn("rounded-lg border", s.border)}>
      <div className={cn("flex items-center gap-3 rounded-t-lg px-4 py-2.5", s.header)}>
        <span className={cn("inline-flex rounded px-2 py-0.5 text-xs font-bold", s.badge)}>
          {title}
        </span>
        <span className={cn("text-xs", s.text)}>{description}</span>
      </div>
      <div className="flex flex-col gap-2 p-4">
        {children}
      </div>
    </div>
  );
}
