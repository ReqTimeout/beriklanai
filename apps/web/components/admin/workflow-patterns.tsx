"use client";

import { useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, Sparkles, Lightbulb } from "lucide-react";
import { cn } from "@/lib/utils";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { ShimmerButton } from "@/components/ui/magic/shimmer-button";
import { DotPattern } from "@/components/ui/magic/dot-pattern";

/**
 * WorkflowGuide — Premium collapsible workflow guide with animated steps.
 */
export function WorkflowGuide({
  title = "Cara pakai halaman ini",
  steps,
  tips,
  defaultOpen = false,
}: {
  title?: string;
  steps: Array<{ emoji?: string; title: string; description: string }>;
  tips?: string[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);

  return (
    <BlurFade delay={0.15} inView>
      <MagicCard gradientFrom="#8b5cf6" gradientTo="#d946ef" className="h-full">
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpen((p) => !p)}
            className="flex w-full items-center justify-between gap-2 p-3 text-left transition-colors hover:bg-violet-500/[0.03]"
            aria-expanded={open}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-violet-500" />
              <span className="text-sm font-semibold">{title}</span>
              <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold tabular-nums text-violet-700 dark:text-violet-300">
                {steps.length} step
              </span>
            </div>
            <ChevronDown
              className={cn("size-4 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
            />
          </button>
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden border-t border-violet-500/15"
              >
                <div className="space-y-3 p-3">
                  <ol className="space-y-1.5">
                    {steps.map((s, i) => {
                      const isActive = hoveredStep === i;
                      return (
                        <li
                          key={i}
                          onMouseEnter={() => setHoveredStep(i)}
                          onMouseLeave={() => setHoveredStep(null)}
                          className={cn(
                            "group flex items-start gap-2.5 rounded-lg p-1.5 text-sm transition-all duration-200",
                            isActive && "bg-violet-500/[0.06]",
                          )}
                        >
                          <span
                            className={cn(
                              "relative flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-all duration-300",
                              isActive
                                ? "scale-110 bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-[0_0_12px_rgba(139,92,246,0.5)]"
                                : "bg-violet-500/15 text-violet-700 dark:text-violet-300 group-hover:bg-violet-500/25",
                            )}
                          >
                            {s.emoji ?? i + 1}
                          </span>
                          <div className="min-w-0 flex-1 pt-0.5">
                            <div className="font-medium">{s.title}</div>
                            <div className="text-xs text-muted-foreground">{s.description}</div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  {tips && tips.length > 0 && (
                    <div className="rounded-lg border border-dashed border-amber-500/30 bg-gradient-to-br from-amber-500/[0.04] to-transparent p-2.5 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                        <Lightbulb className="size-3.5" />
                        <span>Tips</span>
                      </div>
                      <ul className="mt-1.5 ml-1 list-disc space-y-0.5 pl-4 text-muted-foreground marker:text-amber-500/50">
                        {tips.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </MagicCard>
    </BlurFade>
  );
}

/**
 * EmptyStateV2 — Premium empty state with dot pattern background and shimmer CTA.
 */
export function EmptyStateV2({
  emoji = "📭",
  title,
  description,
  action,
  className,
}: {
  emoji?: string;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <BlurFade delay={0.2} inView>
      <div
        className={cn(
          "relative isolate flex flex-col items-center justify-center gap-4 overflow-hidden rounded-xl border border-dashed bg-gradient-to-br from-muted/40 via-muted/15 to-background p-10 text-center",
          className,
        )}
      >
        <DotPattern
          className="opacity-30"
          width={20}
          height={20}
          glow={false}
        />
        <div className="flex size-16 items-center justify-center rounded-2xl border border-border/60 bg-background/80 text-4xl shadow-sm backdrop-blur-sm relative z-10">
          {emoji}
        </div>
        <div className="max-w-sm space-y-1.5 relative z-10">
          <h3 className="text-lg font-semibold tracking-tight text-foreground">{title}</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>
        {action && <div className="mt-1 flex items-center justify-center relative z-10">{action}</div>}
      </div>
    </BlurFade>
  );
}

/**
 * SectionHeader — Premium section header with count badge.
 */
export function SectionHeader({
  title,
  subtitle,
  emoji,
  actions,
  count,
  className,
}: {
  title: string;
  subtitle?: string;
  emoji?: string;
  actions?: ReactNode;
  count?: ReactNode;
  className?: string;
}) {
  return (
    <BlurFade delay={0.05} inView>
      <div className={cn("flex items-center justify-between gap-2 border-b border-border/40 pb-2", className)}>
        <div className="flex items-center gap-2">
          {emoji && <span className="text-base">{emoji}</span>}
          <div>
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {count != null && (
            <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs font-bold tabular-nums text-muted-foreground">
              {count}
            </span>
          )}
        </div>
        {actions && <div className="flex items-center gap-1.5">{actions}</div>}
      </div>
    </BlurFade>
  );
}
