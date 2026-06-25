"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

/* ─── TrendChart (line + area) ──────────────────────────────────── */
export function TrendChart({
  data,
  height = 120,
  color = "var(--primary)",
  showAxis = false,
  className,
}: {
  data: number[];
  height?: number;
  color?: string;
  showAxis?: boolean;
  className?: string;
}) {
  if (!data || data.length < 2) {
    return <div className={cn("text-xs text-muted-foreground text-center", className)}>No data</div>;
  }
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const width = 300;
  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * width;
    const y = height - ((v - min) / range) * (height - 10) - 5;
    return [x, y];
  });
  const pathD = points.map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`)).join(" ");
  const areaD = `${pathD} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={cn("w-full", className)} preserveAspectRatio="none" style={{ height }}>
      <defs>
        <linearGradient id="trend-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <motion.path
        d={areaD}
        fill="url(#trend-area)"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6 }}
      />
      <motion.path
        d={pathD}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
      {points.map(([x, y], i) => (
        <motion.circle
          key={i}
          cx={x}
          cy={y}
          r="2"
          fill={color}
          initial={{ opacity: 0, scale: 0 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.8 + i * 0.02, duration: 0.2 }}
        />
      ))}
    </svg>
  );
}

/* ─── HeatmapChart (24h x 7d) ───────────────────────────────────── */
export function HeatmapChart({
  data,
  rows = 7,
  cols = 24,
  labels,
  className,
}: {
  data: number[][];
  rows?: number;
  cols?: number;
  labels?: { rowLabels?: string[]; colLabels?: string[] };
  className?: string;
}) {
  const max = useMemo(() => Math.max(...data.flat(), 1), [data]);

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex gap-1">
        <div className="w-12 shrink-0" />
        {Array.from({ length: cols }).map((_, c) => (
          <div key={c} className="flex-1 text-center text-[9px] text-muted-foreground tabular-nums">
            {c % 4 === 0 ? `${c}h` : ""}
          </div>
        ))}
      </div>
      {data.map((row, r) => (
        <div key={r} className="flex gap-1 items-center">
          <div className="w-12 text-[10px] text-muted-foreground shrink-0">{labels?.rowLabels?.[r] || `R${r}`}</div>
          {row.map((value, c) => {
            const intensity = value / max;
            const opacity = 0.05 + intensity * 0.9;
            return (
              <motion.div
                key={c}
                className="flex-1 aspect-square rounded-sm bg-primary"
                initial={{ opacity: 0 }}
                animate={{ opacity }}
                transition={{ delay: (r * cols + c) * 0.003, duration: 0.2 }}
                style={{ minWidth: 8, minHeight: 8 }}
                title={`${value}`}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

/* ─── BarList (vertical bars, responsive) ───────────────────────── */
export function BarList({
  data,
  height = 200,
  formatValue = (v: number) => v.toString(),
  className,
}: {
  data: { label: string; value: number; tone?: "primary" | "success" | "warning" | "danger" }[];
  height?: number;
  formatValue?: (v: number) => string;
  className?: string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const toneClass = {
    primary: "bg-primary",
    success: "bg-emerald-500",
    warning: "bg-amber-500",
    danger: "bg-rose-500",
  };
  return (
    <div className={cn("space-y-2", className)} style={{ minHeight: height }}>
      {data.map((item, i) => {
        const pct = (item.value / max) * 100;
        return (
          <div key={i} className="flex items-center gap-3">
            <div className="w-24 sm:w-32 text-xs truncate text-muted-foreground">{item.label}</div>
            <div className="flex-1 h-6 rounded bg-muted/30 overflow-hidden relative">
              <motion.div
                className={cn("h-full rounded", toneClass[item.tone || "primary"])}
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ delay: i * 0.06, duration: 0.6, ease: "easeOut" }}
              />
            </div>
            <div className="w-16 text-right text-xs font-semibold tabular-nums">{formatValue(item.value)}</div>
          </div>
        );
      })}
    </div>
  );
}
