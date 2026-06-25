"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Search, AlertTriangle, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AdminBadge, EmptyState, SkeletonCard, ImpactText } from "@/components/admin";
import { cn } from "@/lib/utils";

type KeywordIntelItem = {
  id: number | string;
  keyword?: string;
  client?: string;
  client_id?: string;
  client_name?: string;
  search_volume?: number | null;
  competition?: string | number | null;
  opportunity_score?: number | null;
  recommendation?: string;
};

export interface KeywordIntelTabProps {
  onCountChange?: (n: number) => void;
}

export function KeywordIntelTab({ onCountChange }: KeywordIntelTabProps) {
  const router = useRouter();
  const [items, setItems] = useState<KeywordIntelItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/queues/keyword-intelligence", {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as KeywordIntelItem[] | { items?: KeywordIntelItem[] };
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

  const competitionTone = (c: string | number | null | undefined): "emerald" | "amber" | "red" | "slate" => {
    const s = String(c ?? "").toLowerCase();
    if (s === "low" || Number(c) <= 0.33) return "emerald";
    if (s === "medium" || (Number(c) > 0.33 && Number(c) <= 0.66)) return "amber";
    if (s === "high" || Number(c) > 0.66) return "red";
    return "slate";
  };

  const scoreTone = (n: number | null | undefined): "critical" | "warning" | "info" => {
    if (n == null) return "info";
    if (n >= 70) return "warning";
    return "info";
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {items ? `${items.length} keyword intel item(s)` : "Loading..."}
        </p>
        <Button size="sm" variant="outline" onClick={fetchData} disabled={loading}>
          <RefreshCw className={cn("size-3.5 mr-1", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {loading && <SkeletonCard rows={4} />}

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
          icon={<Search className="size-8" />}
          title="No keyword intelligence"
          description="Keyword opportunity items surfaced by the AI will appear here."
        />
      )}

      {!loading && !error && (items?.length ?? 0) > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {items!.map((item) => {
            const client = item.client_name || item.client || item.client_id || "—";
            const vol =
              item.search_volume != null
                ? Number(item.search_volume).toLocaleString("id-ID")
                : "—";
            return (
              <Card key={String(item.id)} className="overflow-hidden transition-all hover:shadow-md">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm truncate">
                          {item.keyword || "—"}
                        </span>
                        {item.opportunity_score != null && (
                          <Badge variant="default" className="text-xs tabular-nums">
                            score {item.opportunity_score}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                        <span>👤 {client}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="text-xs text-muted-foreground">Vol:</span>
                    <Badge variant="outline" className="text-xs tabular-nums">
                      {vol}
                    </Badge>
                    <span className="text-xs text-muted-foreground">Competition:</span>
                    <AdminBadge
                      tone={competitionTone(item.competition)}
                      label={String(item.competition ?? "—")}
                      className="text-xs capitalize"
                    />
                  </div>
                  {item.recommendation && (
                    <p className="text-sm text-foreground/80 leading-snug mb-2 line-clamp-2">
                      {item.recommendation}
                    </p>
                  )}
                  {item.opportunity_score != null && (
                    <ImpactText severity={scoreTone(item.opportunity_score)}>
                      opportunity {item.opportunity_score}/100
                    </ImpactText>
                  )}
                  <div className="flex items-center gap-1 mt-3">
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => router.push("/admin/queues")}
                      className="h-7 gap-1 text-xs font-semibold"
                    >
                      Queue Action
                      <ChevronRight className="size-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}