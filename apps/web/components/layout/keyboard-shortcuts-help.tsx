"use client";

import { useEffect, useState } from "react";
import { Keyboard } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

const SHORTCUTS = [
  { keys: "⌘K / Ctrl+K", label: "Command palette (search pages)" },
  { keys: "?", label: "Keyboard shortcuts help" },
  { keys: "G then D", label: "Dashboard" },
  { keys: "G then C", label: "Clients" },
  { keys: "G then Q", label: "Queues" },
  { keys: "G then W", label: "Workers" },
  { keys: "G then N", label: "Notifications" },
  { keys: "G then A", label: "Alerts" },
  { keys: "G then J", label: "Jobs" },
  { keys: "G then S", label: "Schedules" },
  { keys: "G then T", label: "Teams" },
  { keys: "G then R", label: "Reports" },
  { keys: "G then K", label: "Keywords" },
  { keys: "1", label: "Google Ads" },
  { keys: "2", label: "SEO" },
  { keys: "3", label: "Meta Ads" },
  { keys: "R", label: "Refresh page" },
  { keys: "⌘R / Ctrl+R", label: "Force refresh browser" },
  { keys: "←/→", label: "Navigate tabs (left/right)" },
  { keys: "Home/End", label: "Jump to first/last tab" },
  { keys: "Esc", label: "Close modal / clear selection" },
  { keys: "⌘A / Ctrl+A", label: "Select all (in selectable lists)" },
  { keys: "Shift+A", label: "Approve selected (queues)" },
  { keys: "Shift+R", label: "Reject selected (queues)" },
  { keys: "Shift+A", label: "Acknowledge selected (alerts)" },
  { keys: "Shift+D", label: "Dismiss selected (alerts)" },
  { keys: "Shift+S", label: "Snooze selected (alerts)" },
];

export function KeyboardShortcutsHelp() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        setOpen((p) => !p);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Keyboard className="size-4" />
            Pintasan Keyboard
          </DialogTitle>
          <div className="space-y-1 pt-2">
            {SHORTCUTS.map((s) => (
              <div
                key={s.keys}
                className="flex items-center justify-between rounded px-2 py-1.5 text-sm hover:bg-muted/50"
              >
                <span className="text-muted-foreground">{s.label}</span>
                <kbd className="rounded border bg-muted px-2 py-0.5 text-xs font-medium">
                  {s.keys}
                </kbd>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Button
        variant="ghost"
        size="icon"
        aria-label="Keyboard shortcuts"
        onClick={() => setOpen(true)}
        className="hidden md:inline-flex"
        title="Shortcuts (?)"
      >
        <Keyboard className="size-4" />
      </Button>
    </>
  );
}
