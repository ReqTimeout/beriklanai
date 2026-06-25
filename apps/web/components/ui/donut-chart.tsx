"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export interface DonutChartProps {
  data: DonutSlice[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
  className?: string;
  emptyMessage?: string;
}

/**
 * Lightweight SVG donut chart with a center label.
 */
export function DonutChart({
  data,
  size = 160,
  thickness = 22,
  centerLabel,
  centerValue,
  className,
  emptyMessage = "No data",
}: DonutChartProps) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const radius = (size - thickness) / 2;
  const c = size / 2;
  const circumference = 2 * Math.PI * radius;

  if (total === 0) {
    return (
      <div
        className={cn(
          "text-muted-foreground flex items-center justify-center text-xs",
          className,
        )}
        style={{ width: size, height: size }}
      >
        {emptyMessage}
      </div>
    );
  }

  let offset = 0;
  return (
    <div
      className={cn("relative inline-flex items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={c}
          cy={c}
          r={radius}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeOpacity={0.25}
          strokeWidth={thickness}
        />
        <g transform={`rotate(-90 ${c} ${c})`}>
          {data.map((d, i) => {
            const len = (d.value / total) * circumference;
            const dasharray = `${len} ${circumference - len}`;
            const dashoffset = -offset;
            offset += len;
            return (
              <circle
                key={`sl-${i}`}
                cx={c}
                cy={c}
                r={radius}
                fill="none"
                stroke={d.color}
                strokeWidth={thickness}
                strokeDasharray={dasharray}
                strokeDashoffset={dashoffset}
                strokeLinecap="butt"
              >
                <title>
                  {d.label}: {d.value} ({Math.round((d.value / total) * 100)}%)
                </title>
              </circle>
            );
          })}
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {centerValue && (
          <div className="text-foreground text-2xl font-semibold tabular-nums">
            {centerValue}
          </div>
        )}
        {centerLabel && (
          <div className="text-muted-foreground text-xs uppercase tracking-wider">
            {centerLabel}
          </div>
        )}
      </div>
    </div>
  );
}
