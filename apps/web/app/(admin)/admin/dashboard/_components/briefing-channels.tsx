import { Send, CheckCircle2, Clock, XCircle, Mail, MessageCircle, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge } from "@/components/admin/admin-badge";
import { summarizeBriefings, relativeTime } from "@/lib/api/admin";
import type { BriefingChannel } from "@/lib/api/types";
import { cn } from "@/lib/utils";

interface BriefingChannelsProps {
  channels: BriefingChannel[];
}

const CHANNEL_ICON: Record<string, LucideIcon> = {
  telegram: Send,
  whatsapp: MessageCircle,
  email: Mail,
};

const CHANNEL_LABEL: Record<string, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  email: "Email",
};

export function BriefingChannels({ channels }: BriefingChannelsProps) {
  const summary = summarizeBriefings(channels);
  const hasFailures = summary.failed > 0;
  const tone: "emerald" | "amber" = hasFailures ? "amber" : "emerald";
  const statusLabel = summary.total > 0
    ? `${summary.sent} sent · ${summary.failed} failed · ${summary.pending} pending`
    : "No activity yet";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">Briefing Dispatch</CardTitle>
            <CardDescription className="mt-0.5">{statusLabel}</CardDescription>
          </div>
          <AdminBadge
            tone={tone}
            label={hasFailures ? "Perlu dicek" : "Semua aman"}
          />
        </div>
      </CardHeader>
      <CardContent>
        {summary.channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No briefings sent in the last 24 hours.
          </p>
        ) : (
          <div className="space-y-2">
            {summary.channels.map((c) => {
              const s = (c.status ?? "").toLowerCase();
              const isOk = s === "sent" || s === "delivered";
              const isFail = s === "failed" || s === "error";
              const Icon = CHANNEL_ICON[c.channel] ?? Send;
              const channelLabel = CHANNEL_LABEL[c.channel] ?? c.channel;
              return (
                <div
                  key={c.channel}
                  className="flex items-center justify-between rounded-lg border border-border/60 p-3"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={cn(
                        "flex size-9 items-center justify-center rounded-md",
                        isOk && "bg-success/10 text-success",
                        isFail && "bg-destructive/10 text-destructive",
                        !isOk && !isFail && "bg-muted text-muted-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                    </div>
                    <div>
                      <div className="text-sm font-medium">{channelLabel}</div>
                      {c.last && (
                        <div className="text-xs text-muted-foreground">
                          terakhir {relativeTime(c.last)}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <AdminBadge
                      tone={isOk ? "emerald" : isFail ? "red" : "slate"}
                      label={c.status}
                    />
                    <div className="text-right">
                      <div className="font-mono text-base font-semibold tabular-nums">
                        {c.cnt}
                      </div>
                      <div className="text-xs uppercase tracking-wider text-muted-foreground">
                        kirim
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="grid grid-cols-3 gap-2 border-t pt-3">
              <Stat
                icon={CheckCircle2}
                label="Sent"
                value={summary.sent}
                tone="text-success"
              />
              <Stat
                icon={XCircle}
                label="Failed"
                value={summary.failed}
                tone={summary.failed > 0 ? "text-destructive" : "text-muted-foreground"}
              />
              <Stat
                icon={Clock}
                label="Pending"
                value={summary.pending}
                tone="text-muted-foreground"
              />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  tone: string;
}) {
  return (
    <div className="space-y-0.5 text-center">
      <Icon className={cn("mx-auto size-4", tone)} />
      <div className="font-mono text-base font-semibold tabular-nums">{value}</div>
      <div className="text-xs uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
    </div>
  );
}