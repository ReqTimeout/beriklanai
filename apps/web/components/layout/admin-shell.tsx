"use client";

import { useState, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { AdminSidebar } from "./admin-sidebar";
import { AdminTopbar } from "./admin-topbar";
import { AppFooter } from "@/components/admin/footer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CommandMenu } from "@/components/command-menu";
import { ScrollToTop } from "./scroll-to-top";
import { KeyboardShortcutsHelp } from "./keyboard-shortcuts-help";
import { PageErrorBoundary } from "@/components/admin";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion } from "framer-motion";

export function AdminShell({ children }: { children: React.ReactNode }) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let pendingG = false;
    let gTimeout: number | undefined;
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (!pendingG && (e.key === "g" || e.key === "G")) {
        pendingG = true;
        gTimeout = window.setTimeout(() => { pendingG = false; }, 1500);
        return;
      }
      if (pendingG) {
        window.clearTimeout(gTimeout);
        pendingG = false;
        const k = e.key.toLowerCase();
        const map: Record<string, string> = {
          d: "/admin/dashboard",
          c: "/admin/clients",
          q: "/admin/queues",
          w: "/admin/workers",
          n: "/admin/ops/notifications",
          a: "/admin/alerts",
          j: "/admin/jobs",
          s: "/admin/schedules",
          t: "/admin/teams",
          r: "/admin/reports",
          k: "/admin/intel/keywords",
        };
        if (map[k]) { e.preventDefault(); router.push(map[k]); }
        return;
      }

      if (e.key === "1") { e.preventDefault(); router.push("/admin/channels/google-ads"); }
      else if (e.key === "2") { e.preventDefault(); router.push("/admin/channels/seo"); }
      else if (e.key === "3") { e.preventDefault(); router.push("/admin/meta-ads"); }
      else if (e.key === "r" || e.key === "R") { e.preventDefault(); router.refresh(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [router]);

  return (
    <PageErrorBoundary>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Skip to main content
      </a>
      <div className="flex h-screen w-full overflow-hidden bg-background">
      <AdminSidebar />
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 md:hidden",
          mobileSidebarOpen ? "block" : "hidden",
        )}
        onClick={() => setMobileSidebarOpen(false)}
      />
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-60 -translate-x-full transition-transform md:hidden",
          mobileSidebarOpen && "translate-x-0",
        )}
      >
        <div className="flex h-14 items-center justify-end border-b bg-sidebar px-4">
          <button
            onClick={() => setMobileSidebarOpen(false)}
            className="text-sidebar-foreground/80 hover:text-sidebar-foreground"
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="h-[calc(100vh-3.5rem)] overflow-y-auto bg-sidebar">
          <AdminSidebar mobile />
        </div>
      </aside>
      <div className="flex flex-1 flex-col overflow-hidden">
        <AdminTopbar onMenuClick={() => setMobileSidebarOpen((p) => !p)} />
        <main id="main-content" className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1600px] p-4 md:p-6">
            <TooltipProvider>
              <AnimatePresence mode="wait">
                <motion.div
                  key={pathname}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  {children}
                </motion.div>
              </AnimatePresence>
            </TooltipProvider>
          </div>
        </main>
        <AppFooter />
      </div>
      <ScrollToTop />
      <KeyboardShortcutsHelp />
      <CommandMenu />
    </div>
    </PageErrorBoundary>
  );
}
