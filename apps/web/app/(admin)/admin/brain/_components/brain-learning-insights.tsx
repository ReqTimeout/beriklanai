import { GraduationCap, TrendingUp, Target, DollarSign, Video } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const LEARNINGS = [
  {
    pattern: "High ROAS Campaigns",
    insight: "Campaigns with ROAS > 3x typically have CTR > 5%",
    confidence: 87,
    icon: "📈",
    color: "border-success/50/50",
  },
  {
    pattern: "Budget Allocation",
    insight: "Increasing budget by 20% on top performers yields 15% more conversions",
    confidence: 92,
    icon: "💰",
    color: "border-warning/50/50",
  },
  {
    pattern: "Audience Targeting",
    insight: "Lookalike audiences from converters perform 2.3x better",
    confidence: 78,
    icon: "🎯",
    color: "border-violet-500/50",
  },
  {
    pattern: "Creative Performance",
    insight: "Video ads outperform static images by 40% in engagement",
    confidence: 85,
    icon: "🎬",
    color: "border-blue-500/50",
  },
];

export function BrainLearningInsights() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <GraduationCap className="size-4 text-primary" />
          <CardTitle className="text-base font-semibold">
            🎓 AI Learning Insights
          </CardTitle>
        </div>
        <CardDescription className="mt-0.5">
          Patterns and insights discovered by the AI
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {LEARNINGS.map((learning) => (
            <div
              key={learning.pattern}
              className={`p-4 rounded-lg border-2 ${learning.color} hover:shadow-md transition-shadow`}
            >
              <div className="flex items-start justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">{learning.icon}</span>
                  <div className="font-semibold">{learning.pattern}</div>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-sm font-mono tabular-nums">
                    {learning.confidence}%
                  </span>
                  <span className="text-xs text-muted-foreground">confidence</span>
                </div>
              </div>
              <div className="text-sm text-muted-foreground mb-3">
                {learning.insight}
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-500"
                  style={{ width: `${learning.confidence}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
