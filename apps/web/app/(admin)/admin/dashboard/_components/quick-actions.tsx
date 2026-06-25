"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bulkQueueAction } from "@/lib/api/admin";
import { clientFetch } from "@/lib/api/client";

export function QuickActions() {
  const router = useRouter();
  const [approving, setApproving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const handleApproveAll = async () => {
    setApproving(true);
    try {
      await bulkQueueAction("approve", []);
      router.refresh();
    } catch {
      // silent
    } finally {
      setApproving(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const script = "queue-processor";
      await clientFetch(`/api/admin/executor/run`, {
        method: "POST",
        body: { script },
      });
      router.refresh();
    } catch {
      // silent
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground mr-1">
        Quick Action:
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={handleApproveAll}
        disabled={approving}
      >
        <CheckCircle2 className="mr-1.5 size-3.5 text-success" />
        {approving ? "Approving..." : "Approve All Low Risk"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={handleSync}
        disabled={syncing}
      >
        <RefreshCw className={`mr-1.5 size-3.5 ${syncing ? "animate-spin" : ""}`} />
        {syncing ? "Syncing..." : "Sync Stale Data"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => router.push("/admin/queues")}
      >
        <RefreshCw className="mr-1.5 size-3.5" />
        Review Queue
      </Button>
    </div>
  );
}
