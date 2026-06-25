"use client";

import { useEffect } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";
import Link from "next/link";
import { trackError } from "@/components/admin";

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    trackError(error, undefined, { component: "AdminErrorBoundary" });
  }, [error]);

  return (
    <div className="flex min-h-[400px] flex-col items-center justify-center p-6">
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-8 text-center max-w-lg">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10">
          <AlertTriangle size={22} className="text-rose-300" />
        </div>
        <h2 className="text-lg font-semibold text-slate-100">
          Admin page could not be displayed
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          An unexpected error occurred. Try refreshing the page. If the issue persists,
          check the runtime logs at <code className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-slate-300">/root/.openclaw/workspace/logs</code>.
        </p>
        {error.digest && (
          <p className="mt-2 text-xs text-slate-500">
            Ref: <code className="text-slate-400">{error.digest}</code>
          </p>
        )}
        <div className="mt-5 flex justify-center gap-2">
          <button
            onClick={reset}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw size={14} />
            Try Again
          </button>
          <Link
            href="/admin/dashboard"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Home size={14} />
            Dashboard
          </Link>
        </div>
        {process.env.NODE_ENV !== "production" && error.message && (
          <pre className="mt-4 max-h-40 overflow-auto rounded bg-slate-900 p-3 text-left text-xs text-rose-300">
            {error.message}
          </pre>
        )}
      </div>
    </div>
  );
}