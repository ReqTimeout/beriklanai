"use client";

import { useState } from "react";
import { Brain, Database, Layers, Network, Search } from "lucide-react";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { BrainMemoryEntry } from "@/lib/api/types";

const TIER_META: Record<
  string,
  { tone: "red" | "amber" | "emerald" | "violet" | "slate"; icon: React.ComponentType<{ className?: string }> }
> = {
  hot: { tone: "red", icon: Database },
  warm: { tone: "amber", icon: Layers },
  cold: { tone: "emerald", icon: Database },
  patterns: { tone: "violet", icon: Network },
  insights: { tone: "violet", icon: Brain },
};

const DEFAULT_META = TIER_META.hot;

export function BrainMemoryViewer({
  entries,
}: {
  entries: BrainMemoryEntry[];
}) {
  const [query, setQuery] = useState("");

  const filtered = query.trim()
    ? entries.filter((e) =>
        [e.title, e.content, e.client_id, e.tier].some(
          (f) => f && f.toLowerCase().includes(query.toLowerCase()),
        ),
      )
    : entries;

  const groups = filtered.reduce<Record<string, BrainMemoryEntry[]>>(
    (acc, e) => {
      const tier = (e.tier ?? "hot").toLowerCase();
      acc[tier] = acc[tier] ?? [];
      acc[tier].push(e);
      return acc;
    },
    {},
  );

  const total = filtered.length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Memory Tiers
            </CardTitle>
            <CardDescription className="mt-0.5">
              HOT/WARM/COLD + patterns
            </CardDescription>
          </div>
          <AdminBadge tone="violet" label={`${total} entri`} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative">
          <Search className="text-muted-foreground absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search memory..."
            className="h-8 pl-8 text-xs"
          />
        </div>
        {total === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            {query ? "No results." : "No memory entries yet."}
          </p>
        ) : (
          <div className="space-y-4">
            {Object.entries(groups).map(([tier, items]) => {
              const meta = TIER_META[tier] ?? DEFAULT_META;
              const Icon = meta.icon;
              const COLOR_MAP: Record<string, string> = {
                red: "text-destructive",
                amber: "text-warning",
                emerald: "text-success",
                violet: "text-primary",
              };
              return (
                <div key={tier}>
                  <div className="mb-2 flex items-center gap-2">
                    <Icon className={`${COLOR_MAP[meta.tone] ?? "text-muted-foreground"} size-3.5`} />
                    <span className="text-xs font-semibold uppercase tracking-wider">
                      {tier}
                    </span>
                    <AdminBadge tone={meta.tone} label={`${items.length}`} />
                  </div>
                  <ul className="space-y-1.5">
                    {items.slice(0, 3).map((e, i) => (
                      <li
                        key={i}
                        className="border-border/60 rounded-md border px-3 py-2"
                      >
                        <p className="line-clamp-2 text-xs leading-relaxed">
                          {e.content ?? e.title ?? "—"}
                        </p>
                        {e.client_id && (
                          <p className="text-muted-foreground mt-1 text-xs">
                            {e.client_id} · {e.updated_at}
                          </p>
                        )}
                      </li>
                    ))}
                    {items.length > 3 && (
                      <li className="text-muted-foreground text-xs">
                        +{items.length - 3} lainnya
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}