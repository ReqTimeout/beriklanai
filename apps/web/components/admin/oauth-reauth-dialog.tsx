"use client";

import { useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AdminBadge } from "@/components/admin/admin-badge";
import { ExternalLink, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { exchangeOAuthCode } from "@/lib/api/admin";

interface OAuthReAuthDialogProps {
  service:
    | "google_ads"
    | "ga4"
    | "gsc"
    | "meta_ads"
    | "drive"
    | "sheets"
    | "whatsapp"
    | string;
  clientName?: string;
  onSuccess?: () => void;
}

const SERVICE_LABEL: Record<string, { name: string; scope: string; helpUrl: string }> = {
  google_ads: {
    name: "Google Ads",
    scope: "https://www.googleapis.com/auth/adwords",
    helpUrl: "https://ads.google.com",
  },
  ga4: {
    name: "Google Analytics 4",
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    helpUrl: "https://analytics.google.com",
  },
  gsc: {
    name: "Google Search Console",
    scope: "https://www.googleapis.com/auth/webmasters.readonly",
    helpUrl: "https://search.google.com/search-console",
  },
  meta_ads: {
    name: "Meta Ads",
    scope: "ads_management,ads_read,business_management",
    helpUrl: "https://business.facebook.com",
  },
  drive: {
    name: "Google Drive",
    scope: "https://www.googleapis.com/auth/drive",
    helpUrl: "https://drive.google.com",
  },
  sheets: {
    name: "Google Sheets",
    scope: "https://www.googleapis.com/auth/spreadsheets",
    helpUrl: "https://sheets.google.com",
  },
  whatsapp: {
    name: "WhatsApp Business",
    scope: "whatsapp_business_management",
    helpUrl: "https://business.whatsapp.com",
  },
};

export function OAuthReAuthDialog({
  service,
  clientName,
  onSuccess,
}: OAuthReAuthDialogProps) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"select" | "auth" | "submit" | "done">(
    "select",
  );
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{
    ok: boolean;
    message?: string;
  } | null>(null);

  const label = SERVICE_LABEL[service] ?? {
    name: service,
    scope: "default",
    helpUrl: "",
  };

  const startAuth = () => {
    setStep("auth");
    setResult(null);
    startTransition(async () => {
      const fetchUrl = async (param: string) => {
        const r = await fetch(
          `/api/admin/credentials/oauth/url?${param}=${encodeURIComponent(service)}`,
          {
            credentials: "include",
            headers: { Accept: "application/json" },
          },
        );
        if (!r.ok) return null;
        const d = await r.json();
        return d.url as string;
      };
      try {
        const url =
          (await fetchUrl("service")) ?? (await fetchUrl("platform"));
        if (!url) throw new Error("Failed to generate OAuth URL");
        setAuthUrl(url);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown";
        toast.error("Failed to start OAuth", { description: msg });
        setStep("select");
      }
    });
  };

  const submitCode = () => {
    if (!code.trim()) {
      toast.error("Authorization code is required");
      return;
    }
    setResult(null);
    startTransition(async () => {
      try {
        const res = await exchangeOAuthCode({
          code: code.trim(),
          service,
        });
        if (!res?.ok) {
          throw new Error(res?.error?.message ?? "Exchange failed");
        }
        setResult({ ok: true, message: "Token berhasil di-refresh" });
        setStep("done");
        toast.success(`${label.name} connected!`);
        onSuccess?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown";
        setResult({ ok: false, message: msg });
        toast.error("Exchange failed", { description: msg });
      }
    });
  };

  const reset = () => {
    setStep("select");
    setCode("");
    setAuthUrl(null);
    setResult(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 text-xs">
          Re-auth
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogTitle className="flex items-center gap-2">
          <KeyRound className="text-primary size-5" />
          Re-authenticate {label.name}
        </DialogTitle>
        <DialogDescription>
          {clientName ? `Client: ${clientName}` : "Setup ulang OAuth token untuk lanjut sync data"}
        </DialogDescription>

        {/* Step 1: Select + confirm */}
        {step === "select" && (
          <div className="space-y-4 pt-2">
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="mb-2 font-medium">Yang akan terjadi:</p>
              <ol className="text-muted-foreground ml-4 list-decimal space-y-1 text-xs">
                <li>Klik "Mulai Auth" untuk membuka halaman OAuth Google/Meta</li>
                <li>Login dengan akun yang punya akses ke {label.name}</li>
                <li>Copy authorization code yang muncul di callback</li>
                <li>Paste di sini & klik "Submit"</li>
                <li>Token baru akan auto-update di .env</li>
                <li>Worker patrol akan pakai token baru di siklus berikutnya</li>
              </ol>
            </div>
            <div className="flex items-center gap-2">
              <AdminBadge tone="violet" label={`Scope: ${label.scope.slice(0, 40)}...`} />
              {label.helpUrl && (
                <a
                  href={label.helpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs underline"
                >
                  Buka {label.name}
                  <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={startAuth}>
                <KeyRound className="mr-1.5 size-3.5" />
                Mulai Auth
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Open URL + paste code */}
        {step === "auth" && (
          <div className="space-y-4 pt-2">
            {authUrl ? (
              <div className="rounded-lg border-2 border-dashed border-primary/30 bg-primary/5 p-3">
                <p className="mb-2 text-sm font-medium">
                  Step 1: Buka link ini di browser & authorize
                </p>
                <a
                  href={authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 break-all rounded bg-background p-2 text-xs font-mono hover:underline"
                >
                  {authUrl.slice(0, 80)}…
                  <ExternalLink className="size-3 shrink-0" />
                </a>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(authUrl);
                    toast.success("URL copied");
                  }}
                  className="ml-2"
                >
                  Copy URL
                </Button>
              </div>
            ) : (
              <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="size-4 animate-spin" />
                Generating OAuth URL…
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="oauth-code">
                Step 2: Paste authorization code
              </Label>
              <Input
                id="oauth-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="4/0AeaYSHB-rGc... (panjang, dari callback URL)"
                className="font-mono text-xs"
              />
              <p className="text-muted-foreground text-xs">
                Code biasanya panjang &copy; di akhir URL callback setelah authorize.
              </p>
            </div>

            <div className="flex justify-between gap-2 pt-2">
              <Button variant="ghost" onClick={() => setStep("select")}>
                ← Back
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={submitCode} disabled={pending || !code.trim()}>
                  {pending ? (
                    <>
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      Submitting…
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="mr-1.5 size-3.5" />
                      Submit & Exchange
                    </>
                  )}
                </Button>
              </div>
            </div>

            {result && !result.ok && (
              <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm">
                {result.message}
              </div>
            )}
          </div>
        )}

        {/* Step 3: Done */}
        {step === "done" && (
          <div className="space-y-3 py-4 text-center">
            <ShieldCheck className="text-success mx-auto size-12" />
            <p className="text-base font-medium">{label.name} berhasil di-reconnect!</p>
            <p className="text-muted-foreground text-sm">
              Token baru sudah dipakai worker patrol di siklus berikutnya.
            </p>
            <Button onClick={() => setOpen(false)} variant="outline">
              Completed
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}