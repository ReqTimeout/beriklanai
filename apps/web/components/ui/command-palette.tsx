"use client";

import * as React from "react";
import { Command as CommandPrimitive } from "cmdk";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/**
 * CommandPalette — Vercel-style Cmd+K global search/action launcher.
 *
 * Usage:
 *   <CommandPalette open={open} onOpenChange={setOpen} groups={...} />
 *
 * Groups shape:
 *   { heading: "Pages", items: [{ id, label, shortcut?, onSelect, icon? }] }
 */
export interface CommandPaletteItem {
  id: string;
  label: string;
  hint?: string;
  shortcut?: string;
  icon?: React.ReactNode;
  onSelect: () => void;
}

export interface CommandPaletteGroup {
  heading: string;
  items: CommandPaletteItem[];
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: CommandPaletteGroup[];
  placeholder?: string;
  emptyMessage?: string;
}

export function CommandPalette({
  open,
  onOpenChange,
  groups,
  placeholder = "Search pages, clients, or actions…",
  emptyMessage = "No results.",
}: CommandPaletteProps) {
  const [query, setQuery] = React.useState("");

  React.useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <CommandPrimitive
          shouldFilter
          className={cn(
            "flex max-h-[min(70vh,520px)] w-full flex-col overflow-hidden",
            "[&_[cmdk-group-heading]]:text-muted-foreground",
            "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2",
            "[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold",
            "[&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider",
            "[&_[cmdk-group]]:px-1",
            "[&_[cmdk-input-wrapper]]:border-b [&_[cmdk-input-wrapper]]:border-border/60",
            "[&_[cmdk-item]]:rounded-md [&_[cmdk-item]]:px-3 [&_[cmdk-item]]:py-2",
            "[&_[cmdk-item]_svg]:text-muted-foreground [&_[cmdk-item]_svg]:size-4",
          )}
        >
          <div className="flex items-center gap-2 border-b border-border/60 px-4">
            <Search className="text-muted-foreground size-4" />
            <CommandPrimitive.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder={placeholder}
              className="placeholder:text-muted-foreground flex h-12 w-full bg-transparent text-sm outline-none disabled:cursor-not-allowed disabled:opacity-50"
            />
            <kbd className="text-muted-foreground bg-muted hidden rounded border px-1.5 py-0.5 text-xs font-medium sm:inline-block">
              ESC
            </kbd>
          </div>
          <CommandPrimitive.List className="max-h-[420px] flex-1 overflow-y-auto p-2">
            <CommandPrimitive.Empty className="text-muted-foreground py-12 text-center text-sm">
              {emptyMessage}
            </CommandPrimitive.Empty>
            {groups.map((g) => (
              <CommandPrimitive.Group key={g.heading} heading={g.heading}>
                {g.items.map((item) => (
                  <CommandPrimitive.Item
                    key={item.id}
                    value={`${item.label} ${item.hint ?? ""}`}
                    onSelect={() => {
                      item.onSelect();
                      onOpenChange(false);
                    }}
                    className={cn(
                      "data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground",
                      "relative flex cursor-pointer select-none items-center gap-3 text-sm outline-none",
                      "transition-colors",
                    )}
                  >
                    {item.icon && (
                      <span className="flex shrink-0 items-center">
                        {item.icon}
                      </span>
                    )}
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.hint && (
                      <span className="text-muted-foreground truncate text-xs">
                        {item.hint}
                      </span>
                    )}
                    {item.shortcut && (
                      <kbd className="text-muted-foreground bg-muted ml-auto rounded border px-1.5 py-0.5 text-xs font-medium">
                        {item.shortcut}
                      </kbd>
                    )}
                  </CommandPrimitive.Item>
                ))}
              </CommandPrimitive.Group>
            ))}
          </CommandPrimitive.List>
          <div className="text-muted-foreground border-t border-border/60 px-4 py-2 text-xs">
            <kbd className="bg-muted rounded border px-1.5 py-0.5 font-medium">↑↓</kbd>{" "}
            navigasi ·{" "}
            <kbd className="bg-muted rounded border px-1.5 py-0.5 font-medium">↵</kbd>{" "}
            pilih ·{" "}
            <kbd className="bg-muted rounded border px-1.5 py-0.5 font-medium">esc</kbd>{" "}
            tutup
          </div>
        </CommandPrimitive>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Hook to bind Cmd+K / Ctrl+K to open the palette.
 * Returns [open, setOpen].
 */
export function useCommandPalette(): [
  boolean,
  React.Dispatch<React.SetStateAction<boolean>>,
] {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    function handler(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((p) => !p);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  return [open, setOpen];
}