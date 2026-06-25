import {
  Megaphone,
  Search,
  Smartphone,
  BarChart3,
  MessageSquare,
  AlertCircle,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AdminBadge } from "@/components/admin/admin-badge";

interface DivisionHealthCardProps {
  divisionHealth: Record<string, number>;
}

interface Division {
  key: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

const DIVISIONS: Division[] = [
  {
    key: "google_ads",
    label: "Google Ads",
    icon: Megaphone,
    description: "Search, display & performance max",
  },
  {
    key: "seo",
    label: "SEO",
    icon: Search,
    description: "Organic search & content",
  },
  {
    key: "meta_ads",
    label: "Meta Ads",
    icon: Smartphone,
    description: "Facebook & Instagram paid social",
  },
  {
    key: "analytics",
    label: "Analytics",
    icon: BarChart3,
    description: "GA4, GSC & measurement",
  },
  {
    key: "outbound",
    label: "Outbound",
    icon: MessageSquare,
    description: "WhatsApp & Telegram messaging",
  },
];

function bucket(score: number): "healthy" | "degraded" | "critical" | "unknown" {
  if (score <= 0) return "unknown";
  if (score >= 80) return "healthy";
  if (score >= 50) return "degraded";
  return "critical";
}

const BUCKET_TONE: Record<
  ReturnType<typeof bucket>,
  "emerald" | "amber" | "rose" | "slate"
> = {
  healthy: "emerald",
  degraded: "amber",
  critical: "rose",
  unknown: "slate",
};

const BUCKET_LABEL: Record<ReturnType<typeof bucket>, string> = {
  healthy: "Sehat",
  degraded: "Perlu perhatian",
  critical: "Kritis",
  unknown: "No data yet",
};

export function DivisionHealthCard({
  divisionHealth,
}: DivisionHealthCardProps) {
  const measured = DIVISIONS.filter(
    (d) => Number(divisionHealth?.[d.key] ?? 0) > 0,
  );
  const allMissing = measured.length === 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Division Health
            </CardTitle>
            <CardDescription className="mt-0.5">
              {allMissing
                ? "No data in the last 6 hours"
                : `${measured.length}/${DIVISIONS.length} divisi terukur`}
            </CardDescription>
          </div>
          {allMissing ? (
            <AdminBadge tone="amber" label="Stale" icon={<AlertCircle className="size-3" />} />
          ) : (
            <AdminBadge tone="slate" label="Live" />
          )}
        </div>
      </CardHeader>
      <CardContent>
        {allMissing ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-warning/40 bg-warning/5 p-4">
            <div className="flex items-center gap-2">
              <AlertCircle className="size-4 text-warning" />
              <span className="text-sm font-medium text-foreground">
                Ingestion belum jalan
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Cron patrol untuk SEMUA divisi (Google Ads, SEO, Meta, Analytics,
              Outbound) belum tereksekusi dalam 6 jam terakhir. Cek worker{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                patrol-ads
              </code>{" "}
              /{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                gsc
              </code>{" "}
              di halaman Workers.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {DIVISIONS.map((d) => {
              const raw = Number(divisionHealth?.[d.key] ?? 0);
              const score = Math.round(raw);
              const Icon = d.icon;
              const b = bucket(score);
              const tone = BUCKET_TONE[b];
              const displayValue = score > 0 ? score : "—";
              return (
                <div
                  key={d.key}
                  className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2"
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className="size-4 text-muted-foreground" />
                    <div>
                      <div className="text-sm font-medium">{d.label}</div>
                      <div className="text-xs text-muted-foreground">
                        {BUCKET_LABEL[b]}
                      </div>
                    </div>
                  </div>
                  <AdminBadge
                    tone={tone}
                    label={score > 0 ? `${displayValue}/100` : "—"}
                  />
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}