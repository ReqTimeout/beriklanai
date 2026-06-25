"use client";

import { ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";

export function ScrollToTop() {
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className={cn(
        "fixed bottom-6 right-6 z-50 flex size-10 items-center justify-center",
        "rounded-full border bg-background shadow-lg",
        "text-muted-foreground hover:text-foreground hover:bg-accent",
        "transition-all duration-200",
      )}
      aria-label="Scroll to top"
      title="Back to top"
    >
      <ArrowUp className="size-4" />
    </button>
  );
}
