import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format IDR currency (Indonesian Rupiah).
 * Rounds to nearest integer and uses standard id-ID grouping
 * (period as thousand separator, no sub-rupiah fractions).
 *
 * NOTE: Node 22's `id-ID` Intl is buggy — `toLocaleString('id-ID')` on
 * integers renders as "973.805" with three extra digits. We work around it
 * by formatting with `en-US` (which uses commas) then swapping to periods.
 */
export function formatIDR(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "Rp 0";
  const rounded = Math.round(value);
  return "Rp " + rounded.toLocaleString("en-US").replace(/,/g, ".");
}

/**
 * Format USD currency
 */
export function formatUSD(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "$0";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Format compact number (1.2K, 3.4M)
 */
export function formatCompact(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

/**
 * Format percentage
 */
export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value == null || !Number.isFinite(value)) return "0%";
  return `${value.toFixed(decimals)}%`;
}

/**
 * Format relative time (e.g., "2 hours ago")
 */
export function formatRelativeTime(date: Date | string | number | null): string {
  if (!date) return "—";
  const d = typeof date === "string" || typeof date === "number" ? new Date(date) : date;
  const now = Date.now();
  const diff = now - d.getTime();
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const month = Math.floor(day / 30);
  if (month < 12) return `${month}mo ago`;
  return `${Math.floor(month / 12)}y ago`;
}
