import { Brain, CheckCircle2, AlertTriangle, XCircle, Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { summarizeLearningAudit, relativeTime } from "@/lib/api/admin";
import type { LearningAuditHealth } from "@/lib/api/types";

interface LearningAuditCardProps {
  audit: LearningAuditHealth;
}

export function LearningAuditCard({ audit }: LearningAuditCardProps) {
  const s = summarizeLearningAudit(audit);
  const total = s.total || 1;
  const okPct = Math.round((s.ok / total) * 100);
  const errPct = Math.round((s.error / total) * 100);
  const incPct = Math.round((s.incomplete / total) * 100);
  const tone =
    s.error > 5 ? "destructive" : s.error > 0 || s.incomplete > 5 ? "warning" : "success";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">Learning Audit</CardTitle>
            <CardDescription>
              {s.total} events · {s.ok} ok · {s.error} error
              {s.lastEventAt && ` · last ${relativeTime(s.lastEventAt)}`}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Brain className="text-muted-foreground h-4 w-4" />
            <Badge variant={tone} className="font-mono text-xs uppercase">
              {tone === "destructive" ? "Critical" : tone === "warning" ? "Warning" : "Healthy"}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-2.5">
          <Row
            icon={CheckCircle2}
            label="OK"
            value={s.ok}
            percent={okPct}
            tone="text-success"
          />
          <Row
            icon={Clock}
            label="Incomplete"
            value={s.incomplete}
            percent={incPct}
            tone="text-warning"
          />
          <Row
            icon={XCircle}
            label="Error"
            value={s.error}
            percent={errPct}
            tone="text-destructive"
          />
          {s.stuck > 0 && (
            <Row
              icon={AlertTriangle}
              label="Stuck"
              value={s.stuck}
              percent={Math.round((s.stuck / total) * 100)}
              tone="text-destructive"
            />
          )}
          {s.pending > 0 && (
            <Row
              icon={Clock}
              label="Pending"
              value={s.pending}
              percent={Math.round((s.pending / total) * 100)}
              tone="text-muted-foreground"
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Row({
  icon: Icon,
  label,
  value,
  percent,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  percent: number;
  tone: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-1.5">
          <Icon className={`h-3.5 w-3.5 ${tone}`} />
          <span className="font-medium">{label}</span>
        </div>
        <span className="tabular-nums text-muted-foreground">
          {value} <span className="opacity-50">({percent}%)</span>
        </span>
      </div>
      <Progress value={percent} className="h-1.5" />
    </div>
  );
}
