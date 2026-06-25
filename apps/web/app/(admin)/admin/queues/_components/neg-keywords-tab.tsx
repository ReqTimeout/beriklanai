"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Ban, AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApprovalCard, EmptyState, SkeletonCard } from "@/components/admin";
import { relativeTime } from "@/lib/api/admin";

type NegKeywordItem = {
  id: number | string;
  keyword?: string;
  client?: string;
  client_id?: string;
  client_name?: string;
  match_type?: string;
  status?: string;
  created_at?: string;
  reason?: string;
};

export interface NegKeywordsTabProps {
  onCountChange?: (n: number) => void;
}

export function NegKeywordsTab({ onCountChange }: NegKeywordsTabProps) {
  const [items, setItems] = useState<NegKeywordItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; message: string }>>({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/queues/negative-keywords", {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as NegKeywordItem[] | { items?: NegKeywordItem[] };
      const list = Array.isArray(data) ? data : (data?.items ?? []);
      setItems(list);
      onCountChange?.(list.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
      setItems([]);
      onCountChange?.(0);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const act = useCallback(
    async (item: NegKeywordItem, action: "approve" | "reject") => {
      const id = item.id;
      const key = String(id);
      setBusyId(key);
      setFeedback((prev) => ({ ...prev, [key]: { ok: true, message: `${action}...` } }));
      try {
        const res = await fetch(`/api/admin/queues/${id}/${action}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: action }),
        });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || json?.error) {
          setFeedback((prev) => ({
            ...prev,
            [key]: { ok: false, message: json?.error || `HTTP ${res.status}` },
          }));
        } else {
          setFeedback((prev) => ({
            ...prev,
            [key]: { ok: true, message: action === "approve" ? "Approved." : "Rejected." },
          }));
          fetchData();
        }
      } catch (e) {
        setFeedback((prev) => ({
          ...prev,
          [key]: { ok: false, message: e instanceof Error ? e.message : "unknown" },
        }));
      } finally {
        setBusyId(null);
      }
    },
    [fetchData],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {items ? `${items.length} negative keyword approval(s)` : "Loading..."}
        </p>
        <Button size="sm" variant="outline" onClick={fetchData} disabled={loading}>
          <RefreshCw className={`size-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {loading && <SkeletonCard rows={3} />}

      {error && !loading && (
        <Card>
          <CardContent className="p-6 text-center">
            <AlertTriangle className="size-8 text-warning mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">{error}</p>
          </CardContent>
        </Card>
      )}

      {!loading && !error && (items?.length ?? 0) === 0 && (
        <EmptyState
          icon={<Ban className="size-8" />}
          title="No negative keyword approvals"
          description="AI-flagged negative keywords pending review will appear here."
        />
      )}

      {!loading && !error && (items?.length ?? 0) > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {items!.map((item) => {
            const key = String(item.id);
            const fb = feedback[key];
            const client = item.client_name || item.client || item.client_id || "—";
            const summary = [
              item.match_type ? `Match: ${item.match_type}` : null,
              item.status ? `Status: ${item.status}` : null,
              item.created_at ? `Created: ${relativeTime(item.created_at)}` : null,
              item.reason ? `Reason: ${item.reason}` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div key={key} className="space-y-1">
                <ApprovalCard
                  title={item.keyword || "—"}
                  client={client}
                  division={item.match_type ? `match: ${item.match_type}` : undefined}
                  summary={summary || "No details"}
                  onApprove={() => act(item, "approve")}
                  onReject={() => act(item, "reject")}
                  busy={busyId === key}
                />
                {fb && (
                  <p className={`text-xs ${fb.ok ? "text-green-500" : "text-destructive/80"}`}>
                    {fb.message}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}