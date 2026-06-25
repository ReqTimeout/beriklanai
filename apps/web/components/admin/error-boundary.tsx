"use client";

import { Component, useState, useCallback, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";

// ============================================================================
// Error Tracking Utility
// ============================================================================

export interface ErrorContext {
  component?: string;
  page?: string;
  action?: string;
  userId?: string;
  [key: string]: unknown;
}

export function trackError(error: Error, errorInfo?: ErrorInfo, context?: ErrorContext): void {
  const payload = {
    message: error.message,
    stack: error.stack,
    componentStack: errorInfo?.componentStack,
    context,
    timestamp: new Date().toISOString(),
    url: typeof window !== "undefined" ? window.location.href : undefined,
    userAgent: typeof window !== "undefined" ? window.navigator.userAgent : undefined,
  };

  console.error("[ErrorBoundary]", payload);

  if (process.env.NODE_ENV === "development") {
    console.debug("[ErrorBoundary] Full context:", JSON.stringify(payload, null, 2));
  }

  // Future: Sentry.captureException(error, { extra: { ...payload } })
  // Future: LogRocket.captureException(error, { extra: { ...payload } })
}

// ============================================================================
// Base ErrorBoundary
// ============================================================================

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  context?: ErrorContext;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    trackError(error, errorInfo, this.props.context);
    this.props.onError?.(error, errorInfo);
  }

  reset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback) {
      if (typeof this.props.fallback === "function") {
        return this.props.fallback({ error: this.state.error!, reset: this.reset });
      }
      return this.props.fallback;
    }

    return (
      <DefaultErrorFallback error={this.state.error!} reset={this.reset} />
    );
  }
}

// ============================================================================
// Default Error Fallback UI
// ============================================================================

function DefaultErrorFallback({ error, reset }: { error: Error; reset: () => void }) {
  const isDev = process.env.NODE_ENV !== "production";
  return (
    <div className="flex min-h-[240px] items-center justify-center p-6">
      <div className="relative w-full max-w-md overflow-hidden rounded-xl border border-rose-500/25 bg-gradient-to-br from-rose-500/[0.06] via-background to-background p-6 text-center shadow-sm">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 opacity-60"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 50% 0%, color-mix(in oklch, var(--destructive) 10%, transparent) 0%, transparent 65%)",
          }}
        />
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 shadow-inner">
          <AlertTriangle size={20} className="text-rose-500" />
        </div>
        <h3 className="text-base font-semibold tracking-tight text-foreground">
          Something went wrong
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          We couldn&apos;t load this section. Please try again — if the issue persists,
          the team has been notified.
        </p>
        {isDev && error.message && (
          <pre className="mt-3 max-h-32 overflow-auto rounded-md border border-rose-500/20 bg-rose-500/[0.04] p-2.5 text-left text-xs text-rose-600 dark:text-rose-300">
            {error.message}
          </pre>
        )}
        <div className="mt-5 flex items-center justify-center gap-2">
          <Button onClick={reset} size="sm" variant="default">
            <RefreshCw />
            Try Again
          </Button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PageErrorBoundary — Full-page error fallback
// ============================================================================

export function PageErrorBoundary({ children, pageName }: { children: ReactNode; pageName?: string }) {
  const isDev = process.env.NODE_ENV !== "production";
  return (
    <ErrorBoundary
      context={{ component: "PageErrorBoundary", page: pageName }}
      fallback={({ error, reset }) => (
        <div className="flex min-h-[480px] flex-col items-center justify-center p-6">
          <div className="relative w-full max-w-lg overflow-hidden rounded-xl border border-rose-500/25 bg-gradient-to-br from-rose-500/[0.06] via-background to-background p-8 text-center shadow-sm">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 -z-10 opacity-70"
              style={{
                background:
                  "radial-gradient(ellipse 80% 60% at 50% 0%, color-mix(in oklch, var(--destructive) 12%, transparent) 0%, transparent 65%)",
              }}
            />
            <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 shadow-inner">
              <AlertTriangle size={24} className="text-rose-500" />
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">
              {pageName ? `${pageName} could not be loaded` : "This page could not be loaded"}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              An unexpected error interrupted this view. You can retry the action below,
              or head back to the dashboard while we look into it.
            </p>
            {isDev && error.message && (
              <p className="mt-3 text-xs text-muted-foreground">
                <span className="font-semibold uppercase tracking-wider text-muted-foreground/80">
                  Dev only
                </span>
                : <code className="rounded bg-rose-500/[0.06] px-1.5 py-0.5 text-rose-600 dark:text-rose-300">{error.message.slice(0, 120)}</code>
              </p>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              <Button onClick={reset} size="default">
                <RefreshCw />
                Try Again
              </Button>
              <Button asChild variant="outline" size="default">
                <a href="/admin/dashboard">
                  <Home />
                  Go to Dashboard
                </a>
              </Button>
            </div>
            {isDev && error.message && (
              <pre className="mt-5 max-h-40 overflow-auto rounded-md border border-rose-500/20 bg-rose-500/[0.04] p-3 text-left text-xs text-rose-600 dark:text-rose-300">
                {error.message}
              </pre>
            )}
          </div>
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

// ============================================================================
// ComponentErrorBoundary — Inline component-level error fallback
// ============================================================================

interface ComponentErrorBoundaryProps {
  children: ReactNode;
  componentName?: string;
  fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  compact?: boolean;
}

export function ComponentErrorBoundary({
  children,
  componentName = "Component",
  fallback,
  onError,
  compact = false,
}: ComponentErrorBoundaryProps) {
  const isDev = process.env.NODE_ENV !== "production";
  return (
    <ErrorBoundary
      context={{ component: componentName }}
      onError={onError}
      fallback={fallback ?? (({ error, reset }) => (
        <div
          className={
            compact
              ? "rounded-lg border border-rose-500/20 bg-rose-500/[0.04] p-3"
              : "rounded-xl border border-rose-500/25 bg-gradient-to-br from-rose-500/[0.06] to-transparent p-4 shadow-sm"
          }
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            <div
              className={
                compact
                  ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-rose-500/10"
                  : "flex size-8 shrink-0 items-center justify-center rounded-full bg-rose-500/10"
              }
            >
              <AlertTriangle size={compact ? 12 : 14} className="text-rose-500" />
            </div>
            <div className="flex-1 min-w-0">
              <p className={compact ? "text-xs font-semibold text-foreground" : "text-sm font-semibold text-foreground"}>
                {componentName} failed to load
              </p>
              {!compact && (
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  An error occurred while rendering this component.
                </p>
              )}
              {isDev && error.message && (
                <pre className="mt-2 max-h-20 overflow-auto rounded-md border border-rose-500/20 bg-rose-500/[0.04] p-2 text-left text-xs text-rose-600 dark:text-rose-300">
                  {error.message.slice(0, 200)}
                </pre>
              )}
              <Button
                onClick={reset}
                variant="outline"
                size={compact ? "sm" : "sm"}
                className="mt-2.5"
              >
                <RefreshCw />
                Try Again
              </Button>
            </div>
          </div>
        </div>
      ))}
    >
      {children}
    </ErrorBoundary>
  );
}

// ============================================================================
// AsyncErrorBoundary — For async operations with loading/error states
// ============================================================================

interface AsyncErrorBoundaryProps {
  children: ReactNode;
  asyncFn?: () => Promise<void>;
  componentName?: string;
  fallback?: ReactNode | ((props: { error: Error; retry: () => void }) => ReactNode);
}

export function AsyncErrorBoundary({
  children,
  asyncFn,
  componentName = "AsyncOperation",
  fallback,
}: AsyncErrorBoundaryProps) {
  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const executeAsync = useCallback(async () => {
    if (!asyncFn) return;
    setAsyncError(null);
    try {
      await asyncFn();
    } catch (err) {
      if (mountedRef.current) {
        const error = err instanceof Error ? err : new Error(String(err));
        trackError(error, undefined, { component: componentName, action: "async" });
        setAsyncError(error);
      }
    }
  }, [asyncFn, componentName]);

  useEffect(() => {
    if (asyncFn) {
      executeAsync();
    }
  }, [asyncFn, executeAsync]);

  const retry = useCallback(() => {
    setAsyncError(null);
    executeAsync();
  }, [executeAsync]);

  if (asyncError) {
    if (fallback) {
      if (typeof fallback === "function") {
        return <>{fallback({ error: asyncError, retry })}</>;
      }
      return <>{fallback}</>;
    }

    return (
      <div className="rounded-xl border border-amber-500/25 bg-gradient-to-br from-amber-500/[0.06] to-transparent p-4 shadow-sm" role="alert">
        <div className="flex items-start gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/10">
            <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-foreground">
              {componentName} failed to load data
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {asyncError.message || "An error occurred while loading data."}
            </p>
            <Button
              onClick={retry}
              variant="outline"
              size="sm"
              className="mt-2.5"
            >
              <RefreshCw />
              Try Again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ComponentErrorBoundary componentName={componentName}>
      {children}
    </ComponentErrorBoundary>
  );
}

// ============================================================================
// CollapsibleErrorDetails — Expandable error details for debugging
// ============================================================================

export function CollapsibleErrorDetails({ error, errorInfo }: { error: Error; errorInfo?: ErrorInfo }) {
  const [isOpen, setIsOpen] = useState(false);

  if (process.env.NODE_ENV === "production") return null;

  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-border/60 bg-muted/30">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-amber-500" />
          Error Details (Development)
        </span>
        {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {isOpen && (
        <div className="space-y-3 border-t border-border/60 bg-background/40 p-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Message</p>
            <pre className="mt-1 max-h-32 overflow-auto rounded border border-rose-500/20 bg-rose-500/[0.04] p-2 text-xs text-rose-600 dark:text-rose-300">
              {error.message}
            </pre>
          </div>
          {error.stack && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Stack</p>
              <pre className="mt-1 max-h-48 overflow-auto rounded border border-border/40 bg-muted/30 p-2 text-xs text-muted-foreground">
                {error.stack.slice(0, 500)}
              </pre>
            </div>
          )}
          {errorInfo?.componentStack && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Component Stack</p>
              <pre className="mt-1 max-h-48 overflow-auto rounded border border-border/40 bg-muted/30 p-2 text-xs text-muted-foreground">
                {String(errorInfo.componentStack).slice(0, 500)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// withErrorBoundary HOC — Wrap any component with error boundary
// ============================================================================

export function withErrorBoundary<P extends object>(
  WrappedComponent: React.ComponentType<P>,
  options?: {
    componentName?: string;
    fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  }
) {
  const displayName = options?.componentName || WrappedComponent.displayName || WrappedComponent.name || "Component";

  function WithErrorBoundary(props: P) {
    return (
      <ComponentErrorBoundary componentName={displayName} fallback={options?.fallback}>
        <WrappedComponent {...props} />
      </ComponentErrorBoundary>
    );
  }

  WithErrorBoundary.displayName = `withErrorBoundary(${displayName})`;
  return WithErrorBoundary;
}

// ============================================================================
// useErrorHandler — Hook for catching errors in functional components
// ============================================================================

export function useErrorHandler() {
  return useCallback((error: unknown, context?: ErrorContext) => {
    const normalizedError = error instanceof Error ? error : new Error(String(error));
    trackError(normalizedError, undefined, context);
    throw normalizedError;
  }, []);
}
