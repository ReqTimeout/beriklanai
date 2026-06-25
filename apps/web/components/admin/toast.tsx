"use client";

import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  X,
} from "lucide-react";
import type { ReactNode } from "react";

export type ToastType = "success" | "error" | "warning" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title?: string;
  message?: string;
  description?: string;
  duration?: number;
  position?: ToastPosition;
  action?: ToastAction;
  icon?: ReactNode;
  dismissible?: boolean;
}

export type ToastPosition =
  | "top-right"
  | "top-left"
  | "bottom-right"
  | "bottom-left"
  | "top-center"
  | "bottom-center";

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  duration: number;
  position: ToastPosition;
  action?: ToastAction;
  icon?: ReactNode;
  dismissible: boolean;
  createdAt: number;
}

const TOAST_STYLES: Record<ToastType, string> = {
  success:
    "border-success/50/30 bg-success/10 text-success dark:text-success/80",
  error: "border-rose-500/30 bg-rose-500/10 text-rose-950 dark:text-rose-100",
  warning:
    "border-warning/50/30 bg-warning/10 text-warning dark:text-warning/80",
  info: "border-blue-500/30 bg-blue-500/10 text-blue-950 dark:text-blue-100",
};

const TOAST_ICON: Record<ToastType, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

const TOAST_ICON_COLOR: Record<ToastType, string> = {
  success: "text-success",
  error: "text-rose-500",
  warning: "text-warning",
  info: "text-blue-500",
};

const TOAST_ROLE: Record<ToastType, string> = {
  success: "status",
  error: "alert",
  warning: "alert",
  info: "status",
};

export function ToastItem({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}) {
  const DefaultIcon = TOAST_ICON[toast.type];
  const iconColor = TOAST_ICON_COLOR[toast.type];

  return (
    <div
      role={TOAST_ROLE[toast.type]}
      aria-live={toast.type === "error" || toast.type === "warning" ? "assertive" : "polite"}
      aria-atomic="true"
      aria-label={`${toast.type}: ${toast.title}`}
      className={cn(
        "group relative flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border p-4 shadow-lg backdrop-blur-sm",
        "animate-in slide-in-from-right duration-300",
        "data-[state=closing]:animate-out data-[state=closing]:fade-out data-[state=closing]:slide-out-to-right",
        TOAST_STYLES[toast.type]
      )}
      data-state="open"
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Delete") {
          onDismiss(toast.id);
        }
      }}
      tabIndex={0}
    >
      <div className="shrink-0 mt-0.5">
        {toast.icon ?? <DefaultIcon className={cn("size-5", iconColor)} />}
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold leading-tight">{toast.title}</p>
        {toast.description && (
          <p className="mt-1 text-xs opacity-80 leading-relaxed">
            {toast.description}
          </p>
        )}
        {toast.action && (
          <button
            onClick={() => {
              toast.action!.onClick();
              onDismiss(toast.id);
            }}
            className={cn(
              "mt-2 inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold",
              "bg-white/20 hover:bg-white/30 dark:bg-white/10 dark:hover:bg-white/20",
              "transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-current"
            )}
          >
            {toast.action.label}
          </button>
        )}
      </div>

      {toast.dismissible && (
        <button
          onClick={() => onDismiss(toast.id)}
          className="shrink-0 rounded-md p-0.5 opacity-60 transition-opacity hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-current"
          aria-label="Dismiss notification"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

export function ToastContainer({
  toasts,
  position,
  onDismiss,
}: {
  toasts: ToastMessage[];
  position: ToastPosition;
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  const positionClasses: Record<ToastPosition, string> = {
    "top-right": "top-4 right-4",
    "top-left": "top-4 left-4",
    "bottom-right": "bottom-4 right-4",
    "bottom-left": "bottom-4 left-4",
    "top-center": "top-4 left-1/2 -translate-x-1/2",
    "bottom-center": "bottom-4 left-1/2 -translate-x-1/2",
  };

  return (
    <div
      className={cn(
        "fixed z-[9999] flex flex-col gap-2 pointer-events-none",
        positionClasses[position]
      )}
      aria-label={`${position.replace("-", " ")} notifications`}
    >
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto">
          <ToastItem toast={t} onDismiss={onDismiss} />
        </div>
      ))}
    </div>
  );
}
