import { Sparkles } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const RECOMMENDATIONS = [
  {
    title: "Increase budget on Campaign X",
    description: "ROAS is 4.2x, well above target. Recommend 30% budget increase.",
    impact: "High",
    effort: "Low",
    icon: "💰",
  },
  {
    title: "Pause underperforming ad set",
    description: "Ad set Y has 0.5x ROAS after 7 days. Consider pausing.",
    impact: "Medium",
    effort: "Low",
    icon: "⏸️",
  },
  {
    title: "Test new audience segment",
    description: "Lookalike audience from converters shows 2.3x better performance.",
    impact: "High",
    effort: "Medium",
    icon: "🎯",
  },
];

export function BrainRecommendations() {
  return (
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" />
          <CardTitle className="text-base font-semibold">
            ✨ AI Recommendations
          </CardTitle>
        </div>
        <CardDescription className="mt-0.5">
          Actionable suggestions based on current campaign data
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {RECOMMENDATIONS.map((rec, idx) => (
            <div
              key={idx}
              className="flex items-start gap-3 p-3 rounded-lg bg-background border hover:border-primary/50 transition-colors"
            >
              <span className="text-2xl">{rec.icon}</span>
              <div className="flex-1">
                <div className="font-medium mb-1">{rec.title}</div>
                <div className="text-sm text-muted-foreground mb-2">
                  {rec.description}
                </div>
                <div className="flex gap-2">
                  <AdminBadge
                    tone={rec.impact === "High" ? "emerald" : rec.impact === "Medium" ? "amber" : "slate"}
                    label={`Impact: ${rec.impact}`}
                  />
                  <AdminBadge
                    tone={rec.effort === "Low" ? "emerald" : rec.effort === "Medium" ? "amber" : "red"}
                    label={`Effort: ${rec.effort}`}
                  />
                </div>
              </div>
              <Button size="sm" variant="outline">
                Apply
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
