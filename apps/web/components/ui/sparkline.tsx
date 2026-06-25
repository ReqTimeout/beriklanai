"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Sparkline — minimal Vercel-style mini chart for KPI cards.
 * Pure SVG, no deps, ~30 lines.
 *
 * Use:
 *   <Sparkline data={[1, 2, 3, 5, 8]} tone="ok" />
 *
 * Tone controls stroke color via semantic class:
 *   - ok      = success (green)
 *   - warn    = warning (amber)
 *   - bad     = destructive (red)
 *   - neutral = foreground (slate)
 *   - accent  = primary (blue)
 */
export type SparklineTone = "ok" | "warn" | "bad" | "neutral" | "accent";

const TONE_STROKE: Record<SparklineTone, string> = {
  ok: "stroke-success",
  warn: "stroke-warning",
  bad: "stroke-destructive",
  neutral: "stroke-foreground",
  accent: "stroke-primary",
};

const TONE_FILL: Record<SparklineTone, string> = {
  ok: "fill-success/15",
  warn: "fill-warning/15",
  bad: "fill-destructive/15",
  neutral: "fill-foreground/10",
  accent: "fill-primary/15",
};

export interface SparklineProps {
  data: number[];
  tone?: SparklineTone;
  height?: number;
  showFill?: boolean;
  showLastPoint?: boolean;
  className?: string;
}

export function Sparkline({
  data,
  tone = "neutral",
  height = 32,
  showFill = true,
  showLastPoint = true,
  className,
}: SparklineProps) {
  if (!data || data.length < 2) {
    return (
      <div
        className={cn("h-8 w-full", className)}
        style={{ height }}
        aria-hidden
      />
    );
  }

  const width = 100;
  const padding = 2;
  const innerH = height - padding * 2;
  const innerW = width - padding * 2;

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((v, i) => {
    const x = padding + (i / (data.length - 1)) * innerW;
    const y = padding + innerH - ((v - min) / range) * innerH;
    return { x, y };
  });

  const pathD = points
    .map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`))
    .join(" ");

  const fillD =
    `${pathD} L ${padding + innerW} ${padding + innerH} ` +
    `L ${padding} ${padding + innerH} Z`;

  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("h-8 w-full", className)}
      style={{ height }}
      role="img"
      aria-label="Trend sparkline"
    >
      {showFill && <path d={fillD} className={TONE_FILL[tone]} />}
      <path
        d={pathD}
        fill="none"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        className={cn(TONE_STROKE[tone])}
      />
      {showLastPoint && (
        <circle
          cx={last.x}
          cy={last.y}
          r="2"
          vectorEffect="non-scaling-stroke"
          className={cn(TONE_STROKE[tone], "fill-background")}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}