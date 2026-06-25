import Link from "next/link";
import { Construction, ArrowLeft, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default function AdminNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <div className="mb-3 flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted">
              <Construction className="size-5 text-muted-foreground" />
            </div>
            <Badge variant="secondary">Phase 0.5</Badge>
          </div>
          <CardTitle className="text-2xl">This page is in the next wave</CardTitle>
          <CardDescription>
            We&apos;re shipping the foundation in Phase 0 (auth, dashboard,
            shell, real-time, theming). Detailed admin modules land in Phase 0.5.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-4">
            <p className="mb-2 flex items-center gap-2 text-sm font-medium">
              <Sparkles className="size-4 text-primary" />
              What works right now
            </p>
            <ul className="ml-6 list-disc space-y-1 text-sm text-muted-foreground">
              <li>
                <Link
                  href="/admin/dashboard"
                  className="text-foreground underline-offset-2 hover:underline"
                >
                  Dashboard
                </Link>{" "}
                — system health, queues, alerts, live activity
              </li>
              <li>Admin shell with sidebar, topbar, theme toggle</li>
              <li>Login / logout with admin access key</li>
            </ul>
          </div>

          <div className="rounded-md border p-4">
            <p className="mb-2 text-sm font-medium">Halaman tidak ditemukan</p>
            <p className="text-sm text-muted-foreground">
              The page you're looking for is not in the sidebar. Try using Cmd+K
              untuk mencari halaman lain.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button asChild>
              <Link href="/admin/dashboard">
                <ArrowLeft className="mr-2 size-4" />
                Back to dashboard
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
