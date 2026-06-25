import { Sparkles, TrendingUp, AlertTriangle, Target, Star } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { BrainInsightItem } from "@/lib/api/types";

interface ParsedInsight {
  summary?: string;
  strengths?: string[];
  weaknesses?: string[];
  opportunities?: string[];
  winningStrategies?: string[];
  impact?: "high" | "medium" | "low";
}

function parseInsightData(raw?: string): ParsedInsight {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed as ParsedInsight;
  } catch {
    return { summary: raw };
  }
}

function insightPriority(it: BrainInsightItem): number {
  const parsed = parseInsightData(it.insight_data);
  if (parsed.impact === "high") return 0;
  if (parsed.winningStrategies && parsed.winningStrategies.length > 0) return 1;
  if (parsed.weaknesses && parsed.weaknesses.length > 0) return 2;
  if (parsed.opportunities && parsed.opportunities.length > 0) return 3;
  return 4;
}

const SECTION_META = {
  strengths: { icon: TrendingUp, tone: "emerald" as const, label: "Strengths" },
  weaknesses: { icon: AlertTriangle, tone: "amber" as const, label: "Weaknesses" },
  opportunities: { icon: Target, tone: "blue" as const, label: "Opportunities" },
  winningStrategies: {
    icon: Sparkles,
    tone: "violet" as const,
    label: "Winning Strategies",
  },
};

export function BrainInsightsList({
  insights,
}: {
  insights: BrainInsightItem[];
}) {
  const sorted = [...insights].sort((a, b) => insightPriority(a) - insightPriority(b));
  const top = sorted.slice(0, 3);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              AI Insights
            </CardTitle>
            <CardDescription className="mt-0.5">
              Top 3 insight prioritas dari Brain
            </CardDescription>
          </div>
          <AdminBadge tone="violet" label={`${insights.length} insight`} />
        </div>
      </CardHeader>
      <CardContent>
        {top.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            No insights yet. Trigger AI learning to generate.
          </p>
        ) : (
          <div className="space-y-3">
            {top.map((it, i) => {
              const parsed = parseInsightData(it.insight_data);
              const isHigh = parsed.impact === "high";
              const hasWinning = parsed.winningStrategies && parsed.winningStrategies.length > 0;
              return (
                <div
                  key={i}
                  className={`border-border/60 space-y-3 rounded-lg border p-4 ${isHigh ? "border-warning/50/40 bg-warning/5" : hasWinning ? "border-violet-500/30" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AdminBadge tone="violet" label="AI Insight" />
                      <AdminBadge
                        tone="blue"
                        label={it.client_name ?? it.client_id ?? "unknown"}
                      />
                      {isHigh && (
                        <AdminBadge tone="amber" label="High Priority" icon={<Star className="size-2.5" />} />
                      )}
                    </div>
                    {it.created_at && (
                      <span className="text-muted-foreground text-xs">
                        {it.created_at}
                      </span>
                    )}
                  </div>
                  {parsed.summary && (
                    <p className="text-sm leading-relaxed">{parsed.summary}</p>
                  )}
                  {hasWinning && (
                    <ul className="space-y-1.5">
                      {parsed.winningStrategies!.slice(0, 2).map((s, j) => (
                        <li
                          key={j}
                          className="text-muted-foreground flex gap-2 text-xs"
                        >
                          <Sparkles className="text-primary mt-0.5 size-3 shrink-0" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}