"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
} from "react";
import type { ReactNode } from "react";
import {
  ToastContainer,
  type ToastMessage,
  type ToastType,
  type ToastOptions,
  type ToastPosition,
} from "@/components/admin/toast";

interface ToastContextValue {
  success: (input: string | ToastOptions) => string;
  error: (input: string | ToastOptions) => string;
  warning: (input: string | ToastOptions) => string;
  info: (input: string | ToastOptions) => string;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const DEFAULT_DURATION = 4000;
const DEFAULT_POSITION: ToastPosition = "top-right";

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeInput(
  type: ToastType,
  input: string | ToastOptions
): ToastMessage {
  if (typeof input === "string") {
    return {
      id: generateId(),
      type,
      title: input,
      duration: DEFAULT_DURATION,
      position: DEFAULT_POSITION,
      dismissible: true,
      createdAt: Date.now(),
    };
  }
  return {
    id: generateId(),
    type,
    title: input.title ?? input.message ?? "",
    description: input.description ?? input.message,
    duration: input.duration ?? DEFAULT_DURATION,
    position: input.position ?? DEFAULT_POSITION,
    action: input.action,
    icon: input.icon,
    dismissible: input.dismissible ?? true,
    createdAt: Date.now(),
  };
}

export function ToastProvider({
  children,
  defaultPosition = "top-right",
  maxToasts = 5,
}: {
  children: ReactNode;
  defaultPosition?: ToastPosition;
  maxToasts?: number;
}) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const addToast = useCallback(
    (type: ToastType, input: string | ToastOptions): string => {
      const toast = normalizeInput(type, input);
      if (typeof input === "object" && input.position) {
        toast.position = input.position;
      } else {
        toast.position = defaultPosition;
      }

      setToasts((prev) => {
        const next = [...prev, toast];
        return next.length > maxToasts ? next.slice(-maxToasts) : next;
      });

      if (toast.duration > 0) {
        const timer = setTimeout(() => {
          dismiss(toast.id);
        }, toast.duration);
        timersRef.current.set(toast.id, timer);
      }

      return toast.id;
    },
    [defaultPosition, maxToasts, dismiss]
  );

  const success = useCallback(
    (input: string | ToastOptions) => addToast("success", input),
    [addToast]
  );

  const error = useCallback(
    (input: string | ToastOptions) => addToast("error", input),
    [addToast]
  );

  const warning = useCallback(
    (input: string | ToastOptions) => addToast("warning", input),
    [addToast]
  );

  const info = useCallback(
    (input: string | ToastOptions) => addToast("info", input),
    [addToast]
  );

  const toastsByPosition = toasts.reduce<Record<ToastPosition, ToastMessage[]>>(
    (acc, t) => {
      acc[t.position].push(t);
      return acc;
    },
    {
      "top-right": [],
      "top-left": [],
      "bottom-right": [],
      "bottom-left": [],
      "top-center": [],
      "bottom-center": [],
    }
  );

  return (
    <ToastContext.Provider value={{ success, error, warning, info, dismiss, dismissAll }}>
      {children}
      {(Object.keys(toastsByPosition) as ToastPosition[]).map((pos) => (
        <ToastContainer
          key={pos}
          position={pos}
          toasts={toastsByPosition[pos]}
          onDismiss={dismiss}
        />
      ))}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a <ToastProvider>");
  }
  return ctx;
}
