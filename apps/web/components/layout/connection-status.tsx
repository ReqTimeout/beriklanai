"use client";

import { useWS } from "@/components/providers/ws-provider";
import { Wifi, WifiOff, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const stateMap = {
  open: { label: "Live", color: "bg-success/15 text-success", icon: Wifi },
  connecting: {
    label: "Connecting",
    color: "bg-warning/15 text-warning",
    icon: Loader2,
  },
  closing: {
    label: "Closing",
    color: "bg-muted text-muted-foreground",
    icon: Loader2,
  },
  closed: {
    label: "Offline",
    color: "bg-muted text-muted-foreground",
    icon: WifiOff,
  },
  error: { label: "Error", color: "bg-destructive/15 text-destructive", icon: WifiOff },
} as const;

export function ConnectionStatus() {
  const { state } = useWS();
  const meta = stateMap[state];
  const Icon = meta.icon;
  const isLoading = state === "connecting" || state === "closing";

  return (
    <Badge variant="muted" className={cn("gap-1.5 font-medium", meta.color)}>
      <Icon className={cn("size-3", isLoading && "animate-spin")} />
      {meta.label}
    </Badge>
  );
}
