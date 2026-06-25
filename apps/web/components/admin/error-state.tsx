"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Error state UI with optional retry. Use when a section fails to load.
 */
export function ErrorState({
  title = "Failed to load data",
  message,
  onRetry,
  className,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={
        "rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 " + (className ?? "")
      }
      role="alert"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle size={20} className="mt-0.5 shrink-0 text-rose-300" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-rose-200">{title}</p>
          {message && <p className="mt-1 text-xs text-rose-300/80">{message}</p>}
          {onRetry && (
            <Button
              size="sm"
              variant="outline"
              onClick={onRetry}
              className="mt-3 border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20"
            >
              <RefreshCw size={12} className="mr-1" />
              Try Again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}