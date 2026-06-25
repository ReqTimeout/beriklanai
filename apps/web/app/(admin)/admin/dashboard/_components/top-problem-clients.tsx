import Link from "next/link";
import { AlertTriangle, AlertCircle, Clock, ExternalLink, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AdminBadge } from "@/components/admin/admin-badge";
import { cn } from "@/lib/utils";
import type { ClientRow } from "@/lib/api/types";

interface TopProblemClientsProps {
  clients: ClientRow[];
}

function problemScore(c: ClientRow): number {
  const spend = Number(c.kpi?.spend30d ?? 0);
  const conv = Number(c.kpi?.conversions30d ?? 0);
  const health = Number(c.kpi?.businessHealthScore ?? 0);
  const hasData = spend > 0 || conv > 0;
  if (c.adsPaused) return 90;
  if (c.status === "pending") return 80;
  if (hasData && health > 0 && health < 50) return 70 - health;
  if (!hasData && c.status === "active") return 60;
  return 0;
}

export function TopProblemClients({ clients }: TopProblemClientsProps) {
  const problematic = (clients ?? [])
    .slice()
    .map((c) => ({ c, score: problemScore(c) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const totalWithProblems = (clients ?? []).filter(
    (c) => problemScore(c) > 0,
  ).length;

  if (problematic.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Perlu Perhatian</CardTitle>
              <CardDescription className="mt-0.5">Client dengan masalah</CardDescription>
            </div>
            <CheckCircle2 className="text-success size-4" />
          </div>
        </CardHeader>
        <CardContent>
          <p className="py-4 text-center text-sm text-muted-foreground">
            No problematic clients. All good.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              Perlu Perhatian
              <AdminBadge tone="rose" label={`${totalWithProblems} client`} />
            </CardTitle>
            <CardDescription className="mt-0.5">
              Top 3 client dengan masalah — prioritas tertinggi
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1">
            <Link href="/admin/clients">
              Semua client <ExternalLink className="size-3" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {problematic.map(({ c, score }) => {
            const spend = Number(c.kpi?.spend30d ?? 0);
            const health = Math.round(Number(c.kpi?.businessHealthScore ?? 0));
            const isPaused = c.adsPaused;
            const isPending = c.status === "pending";
            const hasData = spend > 0 || Number(c.kpi?.conversions30d ?? 0) > 0;

            let reason: string;
            let icon: React.ReactNode;
            let tone: "rose" | "amber" | "slate";

            if (isPaused) {
              reason = "Ads di-pause";
              icon = <AlertTriangle className="size-4 text-warning" />;
              tone = "amber";
            } else if (isPending) {
              reason = "Belum onboard";
              icon = <Clock className="size-4 text-slate-500" />;
              tone = "slate";
            } else if (health > 0 && health < 50) {
              reason = `Health skor ${health}/100`;
              icon = <AlertCircle className="size-4 text-rose-500" />;
              tone = "rose";
            } else {
              reason = "No performance data yet";
              icon = <Clock className="size-4 text-warning" />;
              tone = "amber";
            }

            return (
              <div
                key={c.clientId}
                className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/20"
              >
                <div className="shrink-0">{icon}</div>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/admin/clients/${c.clientId}`}
                    className="text-sm font-medium hover:underline"
                  >
                    {c.nama}
                  </Link>
                  <p className="text-xs text-muted-foreground">{c.domain}</p>
                </div>
                <div className="shrink-0">
                  <AdminBadge tone={tone} label={reason} />
                </div>
                <Button asChild variant="ghost" size="sm" className="h-7 shrink-0">
                  <Link href={`/admin/clients/${c.clientId}`}>Detail</Link>
                </Button>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
