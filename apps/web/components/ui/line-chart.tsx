"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface LineChartPoint {
  label: string;
  [key: string]: number | string | null | undefined;
}

export type LineChartFormat = "currency-idr" | "number" | "percent" | "raw";

export interface LineChartSeries {
  dataKey: string;
  label: string;
  color: string;
  yAxisId?: "left" | "right";
  format?: LineChartFormat;
}

export interface LineChartProps {
  data: LineChartPoint[];
  series: LineChartSeries[];
  height?: number;
  className?: string;
  yLeftLabel?: string;
  yRightLabel?: string;
}

/**
 * Lightweight, dependency-free SVG line chart.
 * Supports dual y-axes (left/right) and a customizable point tooltip.
 */
export function LineChart({
  data,
  series,
  height = 220,
  className,
  yLeftLabel,
  yRightLabel,
}: LineChartProps) {
  const width = 720;
  const padding = { top: 20, right: 50, bottom: 32, left: 50 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const leftSeries = series.filter((s) => s.yAxisId !== "right");
  const rightSeries = series.filter((s) => s.yAxisId === "right");

  const leftMax = Math.max(
    1,
    ...leftSeries.flatMap((s) =>
      data.map((d) => Number(d[s.dataKey] ?? 0)),
    ),
  );
  const rightMax = Math.max(
    1,
    ...rightSeries.flatMap((s) =>
      data.map((d) => Number(d[s.dataKey] ?? 0)),
    ),
  );

  const xStep = data.length > 1 ? chartW / (data.length - 1) : 0;

  const toX = (i: number) => padding.left + i * xStep;
  const toYLeft = (v: number) =>
    padding.top + chartH - (v / leftMax) * chartH;
  const toYRight = (v: number) =>
    padding.top + chartH - (v / rightMax) * chartH;
  const toY = (s: LineChartSeries, v: number) =>
    s.yAxisId === "right" ? toYRight(v) : toYLeft(v);

  const yTicks = 4;
  const leftTicks = Array.from({ length: yTicks + 1 }, (_, i) =>
    Math.round((leftMax * (yTicks - i)) / yTicks),
  );
  const rightTicks = Array.from({ length: yTicks + 1 }, (_, i) =>
    Math.round((rightMax * (yTicks - i)) / yTicks),
  );

  return (
    <div className={cn("w-full overflow-hidden", className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Line chart"
      >
        {/* Grid lines + left y-axis ticks */}
        {leftTicks.map((t, i) => {
          const y = padding.top + (chartH * i) / yTicks;
          return (
            <g key={`gl-${i}`}>
              <line
                x1={padding.left}
                x2={padding.left + chartW}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeDasharray="2 3"
              />
              <text
                x={padding.left - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-muted-foreground text-xs font-mono"
              >
                {formatNum(t)}
              </text>
            </g>
          );
        })}

        {/* Right y-axis ticks */}
        {rightSeries.length > 0 &&
          rightTicks.map((t, i) => {
            const y = padding.top + (chartH * i) / yTicks;
            return (
              <text
                key={`gr-${i}`}
                x={padding.left + chartW + 8}
                y={y + 3}
                textAnchor="start"
                className="fill-muted-foreground text-xs font-mono"
              >
                {formatNum(t)}
              </text>
            );
          })}

        {/* X-axis labels */}
        {data.map((d, i) => (
          <text
            key={`x-${i}`}
            x={toX(i)}
            y={padding.top + chartH + 18}
            textAnchor="middle"
            className="fill-muted-foreground text-xs font-mono"
          >
            {d.label}
          </text>
        ))}

        {/* Series lines */}
        {series.map((s) => {
          const points = data.map((d, i) => ({
            x: toX(i),
            y: toY(s, Number(d[s.dataKey] ?? 0)),
            v: Number(d[s.dataKey] ?? 0),
          }));
          const path = points
            .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
            .join(" ");
          return (
            <g key={s.dataKey}>
              <path
                d={path}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {points.map((p, i) => (
                <g key={`pt-${s.dataKey}-${i}`}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={3.5}
                    fill="hsl(var(--background))"
                    stroke={s.color}
                    strokeWidth={2}
                  />
                  <title>
                    {s.label} · {data[i].label}:{" "}
                    {s.format ? formatByKind(s.format, p.v) : formatNum(p.v)}
                  </title>
                </g>
              ))}
            </g>
          );
        })}

        {/* Axis labels */}
        {yLeftLabel && (
          <text
            x={12}
            y={padding.top + chartH / 2}
            transform={`rotate(-90 12 ${padding.top + chartH / 2})`}
            textAnchor="middle"
            className="fill-muted-foreground text-xs"
          >
            {yLeftLabel}
          </text>
        )}
        {yRightLabel && rightSeries.length > 0 && (
          <text
            x={width - 12}
            y={padding.top + chartH / 2}
            transform={`rotate(90 ${width - 12} ${padding.top + chartH / 2})`}
            textAnchor="middle"
            className="fill-muted-foreground text-xs"
          >
            {yRightLabel}
          </text>
        )}
      </svg>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center gap-4 px-1">
        {series.map((s) => (
          <div key={`lg-${s.dataKey}`} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-3 rounded-sm"
              style={{ backgroundColor: s.color }}
            />
            <span className="text-muted-foreground text-xs">{s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatByKind(kind: LineChartFormat, n: number): string {
  if (kind === "currency-idr") {
    if (!Number.isFinite(n) || n === 0) return "Rp 0";
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(n);
  }
  if (kind === "number") {
    return n.toLocaleString("id-ID");
  }
  if (kind === "percent") {
    return `${n.toFixed(1)}%`;
  }
  return formatNum(n);
}
