import { Suspense } from "react";
import { LoginForm } from "./login-form";
import { Sparkles, Activity, Brain, Zap } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = {
  title: "Sign In",
};

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Left — branding */}
      <div className="relative hidden flex-col overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="absolute inset-0 grid-bg opacity-20" />
        <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-transparent to-info/20" />
        <div className="relative z-20 flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <span className="text-sm font-bold">OC</span>
          </div>
          <div>
            <p className="text-sm font-semibold">OpenClaw</p>
            <p className="text-xs text-muted-foreground">Agency OS</p>
          </div>
        </div>
        <div className="relative z-20 mt-auto space-y-6">
          <h2 className="text-3xl font-bold tracking-tight text-balance">
            Operations intelligence
            <br />
            for modern agencies.
          </h2>
          <p className="max-w-md text-sm text-muted-foreground text-balance">
            One cockpit for Google Ads, Meta, WhatsApp, SEO, and your
            human-in-the-loop strategy. Real-time data. AI-driven actions.
            Human oversight always one click away.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-4">
            <Feature
              icon={Activity}
              title="Real-time"
              desc="Live WebSocket events from every worker"
            />
            <Feature
              icon={Brain}
              title="AI Strategy"
              desc="Auto-approve with human override"
            />
            <Feature
              icon={Zap}
              title="Auto-Execute"
              desc="Plans to actions in seconds"
            />
            <Feature
              icon={Sparkles}
              title="Learnings"
              desc="Every run makes the system smarter"
            />
          </div>
        </div>
        <div className="relative z-20 mt-8 text-xs text-muted-foreground">
          © 2026 OpenClaw · v2.0.0 · Phase 0
        </div>
      </div>

      {/* Right — login form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <Suspense fallback={<div className="h-64 animate-pulse rounded-md bg-muted" />}>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

function Feature({
  icon: Icon,
  title,
  desc,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
}) {
  return (
    <Card className="border-sidebar-border bg-sidebar/50 backdrop-blur">
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-primary" />
          <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
            {title}
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent>
        <CardDescription className="text-xs text-foreground/80">
          {desc}
        </CardDescription>
      </CardContent>
    </Card>
  );
}
