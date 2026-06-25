"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import {
  CheckCircle2,
  Circle,
  ChevronLeft,
  ChevronRight,
  Building2,
  Globe,
  Plug,
  Calendar,
  Sparkles,
  Loader2,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/admin";
import { AdminBadge } from "@/components/admin/admin-badge";
import { onboardClient } from "@/lib/api/admin";

// ============================================================================
// Step schemas — progressive validation
// ============================================================================

const Step1Schema = z.object({
   nama: z.string().min(2, "Name must be at least 2 characters").max(100),
  domain: z
    .string()
    .min(3, "Domain is required")
    .regex(
      /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/,
      "Format domain salah (contoh: perusahaanku.com)",
    ),
  email: z.string().email("Email tidak valid"),
  whatsapp_number: z.string().optional().or(z.literal("")),
});

const Step2Schema = z.object({
  layanan: z
    .array(z.enum(["google-ads", "seo", "analytics", "meta-ads", "gsc", "backlink"]))
    .min(1, "Select at least 1 service"),
});

const Step3Schema = z.object({
  ga4_property_id: z.string().optional().or(z.literal("")),
  gsc_site_url: z.string().optional().or(z.literal("")),
  google_ads_customer_id: z.string().optional().or(z.literal("")),
  meta_ad_account_id: z.string().optional().or(z.literal("")),
});

const Step4Schema = z.object({
  telegram_chat_id: z.string().optional().or(z.literal("")),
  email_reporting: z.string().email().optional().or(z.literal("")),
  briefing_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format HH:MM").optional().or(z.literal("08:00")),
  report_schedule: z.enum(["daily", "weekly", "monthly", "off"]).default("weekly"),
});

const FullSchema = Step1Schema.merge(Step2Schema)
  .merge(Step3Schema)
  .merge(Step4Schema);

type FormValues = z.infer<typeof FullSchema>;

// ============================================================================
// Step components
// ============================================================================

const STEPS = [
  { id: 1, label: "Identitas", icon: Building2, desc: "Nama, domain, kontak" },
  { id: 2, label: "Services", icon: Plug, desc: "Select services" },
  { id: 3, label: "Integrasi", icon: Globe, desc: "ID platform iklan & analytics" },
  { id: 4, label: "Reporting", icon: Calendar, desc: "Briefing & report schedule" },
  { id: 5, label: "Review", icon: Sparkles, desc: "Konfirmasi & submit" },
] as const;

const SERVICE_OPTIONS: Array<{
  key: FormValues["layanan"][number];
  label: string;
  desc: string;
}> = [
  {
    key: "google-ads",
    label: "Google Ads",
    desc: "Search, Display, Performance Max",
  },
  { key: "meta-ads", label: "Meta Ads", desc: "Facebook & Instagram" },
  { key: "seo", label: "SEO & Content", desc: "Organic search optimization" },
  {
    key: "analytics",
    label: "Analytics",
    desc: "GA4 + GSC + measurement",
  },
  { key: "gsc", label: "Search Console", desc: "Google Search Console only" },
  { key: "backlink", label: "Backlink", desc: "Off-page SEO" },
];

function StepIndicator({
  currentStep,
}: {
  currentStep: number;
}) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-2">
      {STEPS.map((s, i) => {
        const isCurrent = i + 1 === currentStep;
        const isPast = i + 1 < currentStep;
        const Icon = s.icon;
        return (
          <div key={s.id} className="flex items-center gap-2">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                isCurrent
                  ? "border-primary bg-primary text-primary-foreground"
                  : isPast
                    ? "border-success bg-success/10 text-success"
                    : "border-border text-muted-foreground"
              }`}
            >
              {isPast ? (
                <CheckCircle2 className="size-5" />
              ) : (
                <Icon className="size-4" />
              )}
            </div>
            <div className="min-w-0">
              <div
                className={`text-xs font-medium ${isCurrent ? "text-foreground" : "text-muted-foreground"}`}
              >
                {s.label}
              </div>
              <div className="text-xs text-muted-foreground">{s.desc}</div>
            </div>
            {i < STEPS.length - 1 && (
              <div className="mx-2 h-px w-6 bg-border" />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [submitting, startTransition] = useTransition();
  const [result, setResult] = useState<{
    clientId?: string;
    error?: string;
  } | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(FullSchema),
    mode: "onBlur",
    defaultValues: {
      nama: "",
      domain: "",
      email: "",
      whatsapp_number: "",
      layanan: ["seo", "analytics"],
      ga4_property_id: "",
      gsc_site_url: "",
      google_ads_customer_id: "",
      meta_ad_account_id: "",
      telegram_chat_id: "",
      email_reporting: "",
      briefing_time: "08:00",
      report_schedule: "weekly",
    },
  });

  const validateStep = async (targetStep: number): Promise<boolean> => {
    let fields: Array<keyof FormValues> = [];
    if (targetStep === 1)
      fields = ["nama", "domain", "email", "whatsapp_number"];
    if (targetStep === 2) fields = ["layanan"];
    if (targetStep === 3)
      fields = ["ga4_property_id", "gsc_site_url", "google_ads_customer_id", "meta_ad_account_id"];
    if (targetStep === 4)
      fields = ["telegram_chat_id", "email_reporting", "briefing_time", "report_schedule"];
    return await form.trigger(fields);
  };

  const next = async () => {
    if (step >= STEPS.length) return;
    const ok = await validateStep(step);
    if (!ok) {
      toast.error("Perbaiki error dulu");
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length));
  };

  const prev = () => setStep((s) => Math.max(1, s - 1));

  const submit = () => {
    if (!form.formState.isValid) {
      form.trigger();
      toast.error("Lengkapi semua field dulu");
      return;
    }
    const values = form.getValues();
    startTransition(async () => {
      try {
        const res = await onboardClient({
          nama: values.nama,
          email: values.email,
          domain: values.domain,
          layanan: values.layanan,
          whatsapp_number: values.whatsapp_number || undefined,
          telegram_chat_id: values.telegram_chat_id || undefined,
          email_reporting: values.email_reporting || undefined,
          ga4_property_id: values.ga4_property_id || undefined,
          gsc_site_url: values.gsc_site_url || undefined,
          google_ads_customer_id: values.google_ads_customer_id || undefined,
          meta_ad_account_id: values.meta_ad_account_id || undefined,
        });
        if (!res?.ok) {
          setResult({ error: res?.error?.message ?? "Onboarding failed" });
          toast.error("Onboarding failed", {
            description: res?.error?.message ?? "Cek backend log",
          });
          return;
        }
        setResult({ clientId: res.clientId });
        toast.success(`Client ${res.clientId} berhasil di-onboard!`);
        // Navigate after 2s
        setTimeout(() => {
          router.push(`/admin/clients/${res.clientId}`);
        }, 2000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "unknown";
        setResult({ error: msg });
        toast.error("Error", { description: msg });
      }
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Onboarding Client Baru"
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Clients", href: "/admin/clients" },
          { label: "Onboarding" },
        ]}
        description="Setup 5 langkah: identitas → layanan → integrasi → reporting → submit."
      />

      <Card>
        <CardContent className="p-4">
          <StepIndicator currentStep={step} />
        </CardContent>
      </Card>

      {result?.clientId ? (
        <Card>
          <CardContent className="space-y-3 p-6 text-center">
            <CheckCircle2 className="text-success mx-auto size-12" />
            <h2 className="text-xl font-semibold">Onboarding berhasil!</h2>
            <p className="text-sm text-muted-foreground">
              Client <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{result.clientId}</code>{" "}
              sudah masuk sistem. Membuka detail…
            </p>
            <div className="flex justify-center gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => router.push(`/admin/clients/${result.clientId}`)}
              >
                Buka detail client
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-6">
            {/* STEP 1: IDENTITAS */}
            {step === 1 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold">Identitas Client</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Nama Client"
                    required
                    error={form.formState.errors.nama?.message}
                  >
                    <Input
                      autoFocus
                      {...form.register("nama")}
                      placeholder="PT Lisaboy Gaya Cantika"
                    />
                  </Field>
                  <Field
                    label="Domain"
                    required
                    error={form.formState.errors.domain?.message}
                    hint="tanpa https:// (contoh: perusahaanku.com)"
                  >
                    <Input
                      {...form.register("domain")}
                      placeholder="perusahaanku.com"
                    />
                  </Field>
                  <Field
                    label="Email"
                    required
                    error={form.formState.errors.email?.message}
                  >
                    <Input
                      type="email"
                      {...form.register("email")}
                      placeholder="owner@perusahaanku.com"
                    />
                  </Field>
                  <Field
                    label="WhatsApp"
                    error={form.formState.errors.whatsapp_number?.message}
                    hint="format: 6281234567890 (opsional)"
                  >
                    <Input
                      {...form.register("whatsapp_number")}
                      placeholder="6281234567890"
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* STEP 2: LAYANAN */}
            {step === 2 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold">Enabled services</h3>
                <p className="text-sm text-muted-foreground">
                  Select the services to enable for this client.
                </p>
                <Controller
                  control={form.control}
                  name="layanan"
                  render={({ field }) => (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {SERVICE_OPTIONS.map((s) => {
                        const checked = field.value?.includes(s.key);
                        return (
                          <button
                            key={s.key}
                            type="button"
                            onClick={() => {
                              const next = checked
                                ? field.value?.filter((v) => v !== s.key)
                                : [...(field.value ?? []), s.key];
                              field.onChange(next);
                            }}
                            className={`flex items-start gap-3 rounded-lg border-2 p-4 text-left transition-colors ${
                              checked
                                ? "border-primary bg-primary/5"
                                : "border-border hover:border-foreground/30"
                            }`}
                          >
                            <div
                              className={`mt-0.5 size-5 shrink-0 rounded-full border-2 ${
                                checked
                                  ? "border-primary bg-primary"
                                  : "border-muted-foreground/30"
                              }`}
                            >
                              {checked && (
                                <CheckCircle2 className="size-5 -mt-0.5 text-primary-foreground" />
                              )}
                            </div>
                            <div className="flex-1">
                              <div className="text-sm font-medium">{s.label}</div>
                              <div className="text-xs text-muted-foreground">
                                {s.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                />
                {form.formState.errors.layanan && (
                  <p className="text-destructive text-xs">
                    {form.formState.errors.layanan.message}
                  </p>
                )}
              </div>
            )}

            {/* STEP 3: INTEGRASI */}
            {step === 3 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold">
                  ID Platform Iklan & Analytics
                </h3>
                <p className="text-sm text-muted-foreground">
                  Opsional — bisa diisi nanti. Skip jika belum punya.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Google Ads Customer ID"
                    hint="format: 123-456-7890"
                    error={form.formState.errors.google_ads_customer_id?.message}
                  >
                    <Input
                      autoFocus
                      {...form.register("google_ads_customer_id")}
                      placeholder="123-456-7890"
                    />
                  </Field>
                  <Field
                    label="Meta Ad Account ID"
                    hint="format: act_1234567890"
                    error={form.formState.errors.meta_ad_account_id?.message}
                  >
                    <Input
                      {...form.register("meta_ad_account_id")}
                      placeholder="act_1234567890"
                    />
                  </Field>
                  <Field
                    label="GA4 Property ID"
                    hint="numeric, dari GA4 admin"
                    error={form.formState.errors.ga4_property_id?.message}
                  >
                    <Input
                      {...form.register("ga4_property_id")}
                      placeholder="123456789"
                    />
                  </Field>
                  <Field
                    label="GSC Site URL"
                    hint="https://domain.com atau sc-domain:domain.com"
                    error={form.formState.errors.gsc_site_url?.message}
                  >
                    <Input
                      {...form.register("gsc_site_url")}
                      placeholder="https://perusahaanku.com"
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* STEP 4: REPORTING */}
            {step === 4 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold">Reporting & Briefing</h3>
                <p className="text-sm text-muted-foreground">
                  Kapan dan bagaimana client dapat laporan?
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Telegram Chat ID"
                    hint="opsional — untuk notifikasi Telegram"
                    error={form.formState.errors.telegram_chat_id?.message}
                  >
                    <Input
                      autoFocus
                      {...form.register("telegram_chat_id")}
                      placeholder="-1001234567890"
                    />
                  </Field>
                  <Field
                    label="Email Reporting"
                    error={form.formState.errors.email_reporting?.message}
                  >
                    <Input
                      type="email"
                      {...form.register("email_reporting")}
                      placeholder="opsional"
                    />
                  </Field>
                  <Field
                    label="Briefing Time"
                    hint="HH:MM (WIB)"
                    error={form.formState.errors.briefing_time?.message}
                  >
                    <Input
                      {...form.register("briefing_time")}
                      placeholder="08:00"
                    />
                  </Field>
                  <Field
                    label="Report Schedule"
                    error={form.formState.errors.report_schedule?.message}
                  >
                    <Controller
                      control={form.control}
                      name="report_schedule"
                      render={({ field }) => (
                        <select
                          {...field}
                          className="border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm"
                        >
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly</option>
                          <option value="monthly">Monthly</option>
                          <option value="off">Off</option>
                        </select>
                      )}
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* STEP 5: REVIEW */}
            {step === 5 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold">Review & Submit</h3>
                <p className="text-sm text-muted-foreground">
                  Cek semua data sebelum submit. Backend akan otomatis create
                  client + provision Drive + run validation.
                </p>
                <ReviewBlock
                  title="Identitas"
                  items={[
                    { label: "Nama", value: form.getValues("nama") },
                    { label: "Domain", value: form.getValues("domain") },
                    { label: "Email", value: form.getValues("email") },
                    {
                      label: "WhatsApp",
                      value: form.getValues("whatsapp_number") || "—",
                    },
                  ]}
                />
                <ReviewBlock
                  title="Services"
                  items={[
                    {
                      label: "Active",
                      value: (
                        <div className="flex flex-wrap gap-1">
                          {(form.getValues("layanan") ?? []).map((s) => (
                            <AdminBadge key={s} tone="violet" label={s} />
                          ))}
                        </div>
                      ),
                    },
                  ]}
                />
                <ReviewBlock
                  title="Integrasi (opsional)"
                  items={[
                    {
                      label: "Google Ads CID",
                      value:
                        form.getValues("google_ads_customer_id") || "—",
                    },
                    {
                      label: "Meta Ad Account",
                      value: form.getValues("meta_ad_account_id") || "—",
                    },
                    {
                      label: "GA4 Property",
                      value: form.getValues("ga4_property_id") || "—",
                    },
                    {
                      label: "GSC Site",
                      value: form.getValues("gsc_site_url") || "—",
                    },
                  ]}
                />
                <ReviewBlock
                  title="Reporting"
                  items={[
                    {
                      label: "Briefing time",
                      value: form.getValues("briefing_time") || "08:00",
                    },
                    {
                      label: "Report schedule",
                      value: form.getValues("report_schedule"),
                    },
                    {
                      label: "Telegram",
                      value: form.getValues("telegram_chat_id") || "—",
                    },
                    {
                      label: "Email",
                      value: form.getValues("email_reporting") || "—",
                    },
                  ]}
                />

                {result?.error && (
                  <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm">
                    {result.error}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Nav buttons */}
      {!result?.clientId && (
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            onClick={prev}
            disabled={step === 1 || submitting}
          >
            <ChevronLeft className="mr-1 size-3.5" />
            Previous
          </Button>
          {step < STEPS.length ? (
            <Button onClick={next} disabled={submitting}>
              Next
              <ChevronRight className="ml-1 size-3.5" />
            </Button>
          ) : (
            <Button onClick={submit} disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  Onboarding…
                </>
              ) : (
                <>
                  <Sparkles className="mr-1.5 size-3.5" />
                  Submit & Onboard
                </>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  required,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium">
        {label}
        {required && <span className="text-destructive ml-1">*</span>}
      </Label>
      {children}
      {hint && !error && (
        <p className="text-muted-foreground text-xs">{hint}</p>
      )}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}

function ReviewBlock({
  title,
  items,
}: {
  title: string;
  items: Array<{ label: string; value: React.ReactNode }>;
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h4>
      <dl className="grid gap-1.5 text-sm sm:grid-cols-2">
        {items.map((it, i) => (
          <div key={i} className="flex items-baseline gap-2">
            <dt className="text-muted-foreground min-w-[100px] text-xs">
              {it.label}
            </dt>
            <dd className="font-mono text-xs">{it.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}