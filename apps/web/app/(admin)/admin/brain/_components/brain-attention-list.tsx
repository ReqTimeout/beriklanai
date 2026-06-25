import { AlertCircle, AlertTriangle, Info } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { BrainStatusAttention } from "@/lib/api/types";

const ICON_FOR: Record<string, React.ComponentType<{ className?: string }>> = {
  action: AlertCircle,
  critical: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

const TONE_FOR: Record<string, "rose" | "amber" | "blue"> = {
  critical: "rose",
  action: "amber",
  warning: "amber",
  info: "blue",
};

export function BrainAttentionList({
  attention,
}: {
  attention: BrainStatusAttention[];
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Brain Attention
            </CardTitle>
            <CardDescription className="mt-0.5">
              Yang perlu diketahui Brain — by priority
            </CardDescription>
          </div>
          <AdminBadge tone="violet" label={`${attention.length} item`} />
        </div>
      </CardHeader>
      <CardContent>
        {attention.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            No attention items.
          </p>
        ) : (
          <ul className="space-y-2">
            {attention.map((a, i) => {
              const Icon = ICON_FOR[a.level?.toLowerCase()] ?? Info;
              const tone = TONE_FOR[a.level?.toLowerCase()] ?? "blue";
              return (
                <li
                  key={i}
                  className="border-border/60 flex items-start gap-3 rounded-md border px-3 py-2.5"
                >
                  <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <AdminBadge tone={tone} label={a.level ?? "info"} />
                      <AdminBadge tone="slate" label={a.type ?? "general"} />
                    </div>
                    <p className="mt-1 text-sm">{a.message}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}