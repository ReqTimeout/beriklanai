"use client";

import { Search, Bell, Menu, RefreshCw, Sparkles, Command } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "./theme-toggle";
import { ConnectionStatus } from "./connection-status";
import { UserMenu } from "./user-menu";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

interface AdminTopbarProps {
  onMenuClick: () => void;
}

export function AdminTopbar({ onMenuClick }: AdminTopbarProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notifCount, setNotifCount] = useState<number | null>(null);

  useEffect(() => {
    let mounted = true;
    async function loadNotif() {
      try {
        const res = await fetch("/api/admin/notifications/stats", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (mounted && data?.pending != null) setNotifCount(data.pending);
      } catch {}
    }
    loadNotif();
    const i = setInterval(loadNotif, 60000);
    return () => {
      mounted = false;
      clearInterval(i);
    };
  }, []);

  const hasUnread = (notifCount ?? 0) > 0;

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border/40 bg-background/90 px-4 backdrop-blur-xl md:px-6">
      {/* Mobile menu */}
      <Button variant="ghost" size="icon" onClick={onMenuClick} className="md:hidden -ml-1 text-muted-foreground hover:text-foreground" aria-label="Toggle menu">
        <Menu className="size-5" />
      </Button>

      {/* Search bar — premium hover state with violet accent */}
      <motion.button
        type="button"
        aria-label="Buka global search (Cmd+K)"
        whileHover={{ scale: 1.005 }}
        whileTap={{ scale: 0.995 }}
        className="group relative flex h-10 max-w-xl flex-1 items-center gap-2.5 overflow-hidden rounded-xl border border-border/60 bg-muted/40 px-3.5 text-sm transition-all duration-200 hover:border-violet-500/50 hover:bg-violet-500/[0.04] hover:shadow-[0_0_0_3px_rgba(139,92,246,0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
        onClick={() => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
        }}
      >
        <Search className="size-4 shrink-0 text-muted-foreground transition-colors duration-200 group-hover:text-violet-600 dark:group-hover:text-violet-400" />
        <span className="flex-1 truncate text-left text-[13px] text-muted-foreground transition-colors group-hover:text-foreground/70">
          Cari client, queue, worker, atau apa aja…
        </span>
        {/* Keyboard shortcut hint — lebih prominent */}
        <kbd className="hidden items-center gap-0.5 rounded-md border border-border/70 bg-gradient-to-b from-background to-muted/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.06),0_1px_0_rgba(255,255,255,0.4)] transition-colors group-hover:border-violet-500/40 group-hover:text-violet-700 dark:group-hover:text-violet-300 sm:inline-flex">
          <Command className="size-2.5" />
          <span>K</span>
        </kbd>
        {/* Subtle violet glow on hover */}
        <span className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-transparent via-violet-500/[0.03] to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      </motion.button>

      {/* Right side actions */}
      <div className="flex items-center gap-1">
        {/* Quick action - Tanya Brain dengan gradient accent */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/admin/brain")}
          className="hidden gap-1.5 rounded-lg text-muted-foreground transition-all hover:-translate-y-px hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400 lg:inline-flex"
        >
          <Sparkles className="size-3.5" />
          <span className="text-xs font-medium">Brain</span>
        </Button>

        <div className="hidden h-5 w-px bg-border/60 sm:block" />

        {/* Refresh dengan spinner */}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Refresh data"
          disabled={isPending}
          onClick={() => startTransition(() => router.refresh())}
          className="size-9 text-muted-foreground transition-transform hover:-translate-y-px hover:text-foreground"
        >
          <RefreshCw className={cn("size-4", isPending && "animate-spin")} />
        </Button>

        {/* Connection status */}
        <ConnectionStatus />

        {/* Notifications dengan badge + subtle pulse if unread */}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Notifikasi${hasUnread ? ` (${notifCount} pending)` : ""}`}
          className="relative size-9 text-muted-foreground transition-transform hover:-translate-y-px hover:text-foreground"
          onClick={() => router.push("/admin/ops/notifications")}
        >
          {/* Subtle pulse ring when unread */}
          {hasUnread && (
            <span className="absolute inset-0.5 rounded-md bg-rose-500/10 animate-subtle-pulse" aria-hidden />
          )}
          <Bell className={cn("size-4 relative", hasUnread && "text-rose-600 dark:text-rose-400")} />
          {hasUnread && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gradient-to-br from-rose-500 to-red-600 px-1 text-[10px] font-bold tabular-nums text-white shadow-[0_0_0_2px_hsl(var(--background)),0_0_8px_rgba(244,63,94,0.5)]"
            >
              {notifCount && notifCount > 9 ? "9+" : notifCount}
            </motion.span>
          )}
        </Button>

        {/* Theme */}
        <ThemeToggle />

        <div className="hidden h-5 w-px bg-border/60 sm:block" />

        {/* User menu */}
        <UserMenu />
      </div>
    </header>
  );
}