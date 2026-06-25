"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Clock, RefreshCw, AlertTriangle, Filter } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { cn } from "@/lib/utils";
import { getStaleTriageClient } from "@/lib/api/admin";

export function StaleTab() {
  const router = useRouter();
  const [data, setData] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [riskFilter, setRiskFilter] = useState<string>("all");
  const [error, setError] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStaleTriageClient(24);
      setData(res?.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
      setData([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const filtered = riskFilter === "all" ? (data ?? []) : (data ?? []).filter((i: any) => (i.risk_level ?? "unknown").toLowerCase() === riskFilter);
  const riskLevels = [...new Set((data ?? []).map((i: any) => (i.risk_level ?? "unknown").toLowerCase()))];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {data ? `${data.length} item stale >24h` : "Loading..."}
        </p>
        <Button size="sm" variant="outline" onClick={fetchData} disabled={loading}>
          <RefreshCw className={cn("size-3.5 mr-1", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {riskLevels.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="size-3.5 text-muted-foreground" />
          <button
            onClick={() => setRiskFilter("all")}
            aria-pressed={riskFilter === "all"}
            className={cn(
              "px-2.5 py-1 text-xs rounded-full border transition-colors",
              riskFilter === "all" ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-muted"
            )}
          >
            All ({data?.length ?? 0})
          </button>
          {riskLevels.map((level) => {
            const count = (data ?? []).filter((i: any) => (i.risk_level ?? "unknown").toLowerCase() === level).length;
            return (
              <button
                key={level}
                onClick={() => setRiskFilter(level)}
                aria-pressed={riskFilter === level}
                className={cn(
                  "px-2.5 py-1 text-xs rounded-full border transition-colors capitalize",
                  riskFilter === level ? "bg-primary text-primary-foreground border-primary" : "border-border hover:bg-muted"
                )}
              >
                {level} ({count})
              </button>
            );
          })}
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
          <RefreshCw className="size-4 animate-spin mr-2" />
          Loading stale items...
        </div>
      )}

      {error && (
        <Card>
          <CardContent className="p-6 text-center">
            <AlertTriangle className="size-8 text-warning mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">{error}</p>
          </CardContent>
        </Card>
      )}

      {!loading && !error && filtered.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center">
            <Clock className="size-8 text-muted-foreground mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">No stale items found</p>
          </CardContent>
        </Card>
      )}

      {!loading && filtered.length > 0 && (
        <div className="space-y-2">
          {filtered.map((item: any, idx: number) => (
            <Card key={item.id ?? idx}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-medium text-sm">{item.client_id ?? "—"}</span>
                      <AdminBadge
                        tone={
                          (item.risk_level ?? "").toLowerCase() === "high" ? "red" :
                          (item.risk_level ?? "").toLowerCase() === "medium" ? "amber" : "slate"
                        }
                        label={item.risk_level ?? "unknown"}
                        className="text-xs capitalize"
                      />
                      <Badge variant="outline" className="text-xs">{item.action_area ?? "—"}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {item.recommendation ?? item.description ?? "—"}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                      <span>Created: {item.created_at ? new Date(item.created_at).toLocaleDateString("id-ID") : "—"}</span>
                      {item.priority && <span>Priority: {item.priority}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="default"
                      className="h-7 text-xs"
                      onClick={() => router.push(`/admin/queues?highlight=${item.id}`)}
                    >
                      Review
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
