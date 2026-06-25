"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface BarChartItem {
  label: string;
  value: number;
  color?: string;
  sublabel?: string;
  href?: string;
}

export interface BarChartProps {
  data: BarChartItem[];
  height?: number;
  className?: string;
  maxValue?: number;
  showValues?: boolean;
  formatValue?: (v: number) => string;
  emptyMessage?: string;
}

/**
 * Lightweight, dependency-free SVG horizontal bar chart.
 * Each bar is rendered as a single rounded rect with a track background.
 */
export function BarChart({
  data,
  height,
  className,
  maxValue,
  showValues = true,
  formatValue,
  emptyMessage = "No data yet",
}: BarChartProps) {
  if (!data || data.length === 0) {
    return (
      <div
        className={cn(
          "text-muted-foreground flex items-center justify-center rounded-md border border-dashed py-8 text-sm",
          className,
        )}
      >
        {emptyMessage}
      </div>
    );
  }

  const computedMax = Math.max(
    1,
    maxValue ?? Math.max(...data.map((d) => d.value)),
  );
  const barH = 18;
  const gap = 14;
  const labelColW = 120;
  const valueColW = 80;
  const width = 720;
  const padding = { top: 8, right: 8, bottom: 8, left: 8 };
  const barAreaW = width - padding.left - padding.right - labelColW - valueColW;
  const totalH = padding.top + padding.bottom + data.length * (barH + gap);

  return (
    <div className={cn("w-full overflow-hidden", className)}>
      <svg
        viewBox={`0 0 ${width} ${totalH}`}
        width="100%"
        height={height ?? totalH}
        preserveAspectRatio="xMinYMin meet"
        role="img"
        aria-label="Bar chart"
      >
        {data.map((d, i) => {
          const y = padding.top + i * (barH + gap);
          const w = (d.value / computedMax) * barAreaW;
          const color = d.color ?? "hsl(var(--primary))";
          return (
            <g key={`bar-${i}`}>
              {/* Label */}
              <text
                x={padding.left}
                y={y + barH / 2 + 4}
                className="fill-foreground text-xs font-medium"
              >
                {d.label}
              </text>
              {/* Track */}
              <rect
                x={padding.left + labelColW}
                y={y}
                width={barAreaW}
                height={barH}
                rx={4}
                className="fill-muted"
                fillOpacity={0.25}
              />
              {/* Bar */}
              <rect
                x={padding.left + labelColW}
                y={y}
                width={Math.max(2, w)}
                height={barH}
                rx={4}
                fill={color}
              >
                <title>
                  {d.label}: {d.value}
                  {d.sublabel ? ` (${d.sublabel})` : ""}
                </title>
              </rect>
              {/* Value */}
              {showValues && (
                <text
                  x={padding.left + labelColW + barAreaW + 8}
                  y={y + barH / 2 + 4}
                  className="fill-foreground text-xs font-mono tabular-nums"
                >
                  {formatValue ? formatValue(d.value) : d.value.toLocaleString("id-ID")}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
