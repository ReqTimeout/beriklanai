"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ActionCenterItem } from "@/lib/api/types";
import { clientFetch } from "@/lib/api/client";

interface Props {
  items: ActionCenterItem[];
}

export function BulkActionBar({ items }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);

  const approvals = items.filter((i) => i.category === "approval");

  const handleBulkApprove = async () => {
    setLoading("approve");
    try {
      await clientFetch("/api/admin/queues/bulk", {
        method: "POST",
        body: JSON.stringify({ action: "approve", risk_level: "LOW" }),
      });
      router.refresh();
    } catch (e) {
      console.error("Bulk approve failed:", e);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 p-4">
      <span className="text-sm font-medium">Bulk Actions</span>

      {approvals.length > 0 && (
        <button
          onClick={handleBulkApprove}
          disabled={loading === "approve"}
          className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
        >
          {loading === "approve" ? "Processing..." : `Approve All Low Risk (${approvals.length})`}
        </button>
      )}

      <button
        onClick={() => {
          setLoading("sync");
          router.push("/admin/clients");
        }}
        disabled={loading === "sync"}
        className="inline-flex items-center gap-1.5 rounded-md bg-warning px-3 py-1.5 text-xs font-medium text-white hover:bg-warning disabled:opacity-50"
      >
        Sync All Stale
      </button>
    </div>
  );
}
