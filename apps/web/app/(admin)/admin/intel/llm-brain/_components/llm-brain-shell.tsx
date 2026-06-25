"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Brain,
  Cpu,
  Zap,
  Activity,
  KeyRound,
  FlaskConical,
  ListChecks,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Play,
  Save,
  RefreshCcw,
  Star,
  ChevronRight,
  Sparkles,
  Gauge,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { AdminBadge, type AdminBadgeTone, HeroKpi, KpiCard, RelativeTime, useToast } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { cn } from "@/lib/utils";
import {
  updateBrainConfig,
  testBrain,
} from "@/lib/api/admin";
import type {
  BrainProvider,
  BrainConfig,
  BrainUsageStats,
  BrainCallLogResponse,
} from "@/lib/api/types";

type Tab = "config" | "playground" | "usage" | "calls";

interface Props {
  providers: BrainProvider[];
  config: BrainConfig | null;
  usage: BrainUsageStats;
  callLog: BrainCallLogResponse;
}

const PROVIDER_GRADIENT: Record<string, string> = {
  openrouter:
    "from-violet-500/30 via-fuchsia-500/20 to-indigo-500/10",
  gemini:
    "from-blue-500/30 via-cyan-500/20 to-emerald-500/10",
  openclaw_brain:
    "from-amber-500/30 via-orange-500/20 to-rose-500/10",
};

const PROVIDER_ICON: Record<string, string> = {
  openrouter: "🌐",
  gemini: "✨",
  openclaw_brain: "🧠",
};

function providerTone(p: string): AdminBadgeTone {
  if (p === "gemini") return "blue";
  if (p === "openrouter") return "violet";
  if (p === "openclaw_brain") return "amber";
  return "slate";
}

function statusTone(s: string | undefined): AdminBadgeTone {
  if (!s) return "slate";
  const x = s.toLowerCase();
  if (x === "ok" || x === "success") return "emerald";
  if (x === "error" || x === "failed") return "red";
  return "slate";
}

export function LLMBrainShell({ providers, config, usage, callLog }: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const [tab, setTab] = useState<Tab>("config");
  const [, startTransition] = useTransition();
  const [refreshKey, setRefreshKey] = useState(0);

  const totalCalls = usage.totals.calls_24h;
  const avgLatency = usage.totals.avg_latency_ms_24h;
  const errRate = usage.totals.error_rate_24h;

  const lastTestLabel = config
    ? `${config.provider_name} · ${config.model}`
    : "Belum ada provider aktif";

  const refresh = () => {
    setRefreshKey((k) => k + 1);
    startTransition(() => router.refresh());
  };

  return (
    <div className="space-y-6">
      <BlurFade delay={0} inView>
        <motion.div
          key={refreshKey}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <Brain className="size-3.5" />
              <span>Intelligence</span>
              <span className="text-border">/</span>
              <span>LLM Brain</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              LLM Control Panel
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {totalCalls > 0
                ? `🟢 ${totalCalls} calls 24h · avg ${Math.round(avgLatency)}ms · error ${errRate.toFixed(1)}%`
                : "Belum ada LLM usage 24 jam terakhir"}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            className="gap-1.5"
          >
            <RefreshCcw className="size-3.5" />
            Refresh
          </Button>
        </div>
      </motion.div>
      </BlurFade>

      {/* HERO KPI — 4 cards (Sentry-style gradient borders) */}
      <BlurFade delay={0.1} inView>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className={cn(
            "relative rounded-xl border bg-card p-4 overflow-hidden",
            "border-violet-500/30 bg-gradient-to-br",
            PROVIDER_GRADIENT[config?.provider ?? "openrouter"],
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                🤖 Current Provider
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="text-2xl">
                  {PROVIDER_ICON[config?.provider ?? "openrouter"] ?? "🤖"}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">
                    {config?.provider_name ?? "Not set"}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {config?.model ?? "—"}
                  </div>
                </div>
              </div>
              {config?.api_key_set && (
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="relative flex size-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                  </span>
                  <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    API key set · {config.api_key_suffix}
                  </span>
                </div>
              )}
            </div>
          </div>
        </motion.div>

        <HeroKpi
          label="🔄 Last Test Result"
          value={
            <span className="text-base font-semibold">
              {lastTestLabel}
            </span>
          }
          icon={<FlaskConical className="size-5" />}
          sub={
            config?.api_key_source === "env"
              ? "Using ENV key"
              : config?.api_key_source === "none"
                ? "⚠️ No key configured"
                : "Using app_settings key"
          }
          tone={config?.api_key_set ? "ok" : "warn"}
          variant="compact"
        />

        <HeroKpi
          label="📊 Calls Today"
          value={<NumberTicker value={totalCalls} className="text-base font-semibold" />}
          icon={<Activity className="size-5" />}
          sub={`${usage.totals.calls_7d.toLocaleString()} calls / 7d`}
          tone={totalCalls > 0 ? "neutral" : "warn"}
          variant="compact"
        />

        <HeroKpi
          label="⏱️ Avg Latency"
          value={<span><NumberTicker value={Math.round(avgLatency)} className="text-base font-semibold" />ms</span>}
          icon={<Gauge className="size-5" />}
          sub={`Error rate ${errRate.toFixed(1)}%`}
          tone={
            errRate > 10
              ? "bad"
              : errRate > 5
                ? "warn"
                : avgLatency > 5000
                  ? "warn"
                  : "ok"
          }
          variant="compact"
        />
      </div>
      </BlurFade>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara setup LLM Brain"
        steps={[
          {
            emoji: "1",
            title: "Pilih provider di tab Provider Config",
            description:
              "OpenRouter Free (default, $0), Gemini (butuh GOOGLE_API_KEY), atau OpenClaw Brain (managed GPT-4.1).",
          },
          {
            emoji: "2",
            title: "Set API key (encrypted di app_settings)",
            description:
              "Klik 'Edit Key' pada provider, paste key, lalu 'Test Connection' untuk verifikasi sebelum di-save.",
          },
          {
            emoji: "3",
            title: "Test prompt di tab Test Playground",
            description:
              "Coba prompt sederhana + optional system prompt. Output menampilkan provider, model, latency, tokens.",
          },
          {
            emoji: "4",
            title: "Semua AI agent pakai provider ini",
            description:
              "Setelah save, semua script (strategy, learning, briefing) otomatis pakai provider aktif + fallback chain.",
          },
        ]}
        tips={[
          "Fallback chain aktif otomatis: jika primary gagal, fallback ke provider berikutnya.",
          "API key disimpan terenkripsi di tabel app_settings (bukan di env file).",
          "Pantau Usage tab untuk liat cost, latency, error rate per provider / model / agent.",
        ]}
      />

      {/* TABS */}
      <BlurFade delay={0.2} inView>
      <MagicCard className="relative">
        <BorderBeam size={120} duration={8} colorFrom="#9E7AFF" colorTo="#FE8BBB" />
        <CardHeader className="pb-2">
          <div role="tablist" className="flex flex-wrap items-center gap-2">
            <TabButton
              active={tab === "config"}
              onClick={() => setTab("config")}
              icon={<KeyRound className="size-3.5" />}
              label="Provider Config"
              count={providers.length}
            />
            <TabButton
              active={tab === "playground"}
              onClick={() => setTab("playground")}
              icon={<FlaskConical className="size-3.5" />}
              label="Test Playground"
            />
            <TabButton
              active={tab === "usage"}
              onClick={() => setTab("usage")}
              icon={<ListChecks className="size-3.5" />}
              label="Usage Stats"
              count={totalCalls}
            />
            <TabButton
              active={tab === "calls"}
              onClick={() => setTab("calls")}
              icon={<Activity className="size-3.5" />}
              label="Call Log"
              count={callLog.entries.length}
            />
          </div>
        </CardHeader>
        <CardContent>
          <AnimatePresence mode="wait">
            {tab === "config" && (
              <motion.div
                key="config"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
              >
                <ConfigTab
                  providers={providers}
                  config={config}
                  onSaved={refresh}
                />
              </motion.div>
            )}
            {tab === "playground" && (
              <motion.div
                key="playground"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
              >
                <PlaygroundTab config={config} />
              </motion.div>
            )}
            {tab === "usage" && (
              <motion.div
                key="usage"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
              >
                <UsageTab usage={usage} />
              </motion.div>
            )}
            {tab === "calls" && (
              <motion.div
                key="calls"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
              >
                <CallLogTab entries={callLog.entries} />
              </motion.div>
            )}
          </AnimatePresence>
        </CardContent>
      </MagicCard>
      </BlurFade>
    </div>
  );
}

/* ──────────────────────────  Tab Button  ────────────────────────── */

function TabButton({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count?: number;
}) {
  return (
    <Button
      role="tab"
      aria-selected={active}
      size="sm"
      variant={active ? "default" : "outline"}
      onClick={onClick}
      className="gap-1.5"
    >
      {icon}
      {label}
      {count != null && (
        <span
          className={cn(
            "ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
            active
              ? "bg-primary-foreground/20 text-primary-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      )}
    </Button>
  );
}

/* ──────────────────────────  Provider Config Tab  ────────────────────────── */

function ConfigTab({
  providers,
  config,
  onSaved,
}: {
  providers: BrainProvider[];
  config: BrainConfig | null;
  onSaved: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Provider Configuration</h3>
          <p className="text-xs text-muted-foreground">
            Pilih provider, atur API key, dan pilih model. Klik "Set as Active"
            untuk menjadi provider utama.
          </p>
        </div>
      </div>

      {providers.length === 0 ? (
        <EmptyState
          emoji="🛰️"
          title="Belum ada provider terdaftar"
          description="Backend tidak mengembalikan provider list. Cek route /api/admin/brain/providers."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {providers.map((p) => (
            <ProviderCard
              key={p.id}
              provider={p}
              config={config}
              isActive={config?.provider === p.id}
              onSaved={onSaved}
            />
          ))}
        </div>
      )}

      {config?.fallback_chain_detail && config.fallback_chain_detail.length > 0 && (
        <FallbackChainVisual
          chain={config.fallback_chain_detail}
          activeId={config.provider}
        />
      )}
    </div>
  );
}

function ProviderCard({
  provider,
  config,
  isActive,
  onSaved,
}: {
  provider: BrainProvider;
  config: BrainConfig | null;
  isActive: boolean;
  onSaved: () => void;
}) {
  const { addToast } = useToast();
  const [editingKey, setEditingKey] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [selectedModel, setSelectedModel] = useState(
    isActive ? config?.model ?? provider.defaultModel : provider.defaultModel,
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const apiKeySet = isActive && config?.api_key_set;

  const save = async (clearKey = false) => {
    setSaving(true);
    try {
      const payload: Parameters<typeof updateBrainConfig>[0] = {
        provider: provider.id,
        model: selectedModel,
      };
      if (clearKey) {
        payload.clear_api_key = true;
      } else if (keyInput) {
        payload.api_key = keyInput;
      }
      const res = await updateBrainConfig(payload);
      if (res?.success) {
        addToast("success", `Provider ${provider.name} updated.`);
        setEditingKey(false);
        setKeyInput("");
        onSaved();
      } else {
        addToast("error", "Save gagal. Cek format API key atau backend log.");
      }
    } catch (err) {
      addToast(
        "error",
        `Save error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    try {
      const res = await testBrain({
        prompt: "Reply with the single word: OK",
        provider: provider.id,
        model: selectedModel,
        apiKey: keyInput || undefined,
        maxTokens: 16,
      });
      if (res?.success) {
        addToast(
          "success",
          `✅ ${provider.name} OK · ${res.model} · ${res.latency_ms}ms`,
        );
      } else {
        addToast(
          "error",
          `❌ ${provider.name} gagal: ${res?.error ?? "unknown"}`,
        );
      }
    } catch (err) {
      addToast(
        "error",
        `Test error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
      className={cn(
        "relative overflow-hidden rounded-xl border bg-card",
        isActive
          ? "border-violet-500/40 shadow-md shadow-violet-500/10"
          : "border-border",
      )}
    >
      {/* Gradient ribbon */}
      <div
        className={cn(
          "h-1 w-full bg-gradient-to-r",
          PROVIDER_GRADIENT[provider.id] ??
            "from-slate-500/30 via-slate-500/20 to-slate-500/10",
        )}
      />

      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-xl">
              {PROVIDER_ICON[provider.id] ?? "🔌"}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold truncate">{provider.name}</h4>
                {isActive && (
                  <AdminBadge
                    label="ACTIVE"
                    tone={providerTone(provider.id)}
                    pulse
                    icon={<Sparkles className="size-2.5" />}
                  />
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {provider.protocol} · env: {provider.envKey}
              </p>
            </div>
          </div>
          {apiKeySet ? (
            <AdminBadge
              label={`Key ${config?.api_key_suffix ?? "***"}`}
              tone="emerald"
              icon={<CheckCircle2 className="size-3" />}
            />
          ) : (
            <AdminBadge label="No key" tone="amber" icon={<KeyRound className="size-3" />} />
          )}
        </div>

        {/* Model dropdown */}
        <div className="space-y-1">
          <Label className="text-xs uppercase tracking-wide text-muted-foreground">
            Model
          </Label>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="w-full h-9 rounded-md border border-border bg-background px-2 text-xs font-mono"
          >
            {provider.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        {/* API key */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">
              API Key
            </Label>
            {!editingKey && (
              <button
                type="button"
                onClick={() => setEditingKey(true)}
                className="text-[10px] font-semibold text-violet-600 hover:underline dark:text-violet-300"
              >
                {apiKeySet ? "Edit Key" : "+ Set Key"}
              </button>
            )}
          </div>
          {editingKey ? (
            <div className="flex gap-1.5">
              <Input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder={`Paste ${provider.envKey}`}
                className="h-9 text-xs font-mono"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={testConnection}
                disabled={testing || !keyInput}
                className="gap-1"
              >
                {testing ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <Zap className="size-3" />
                )}
                Test
              </Button>
            </div>
          ) : (
            <div className="flex h-9 items-center rounded-md border border-dashed bg-muted/20 px-3 text-xs text-muted-foreground">
              {apiKeySet
                ? `••••••••••••${config?.api_key_suffix?.replace("...", "") ?? ""}`
                : "Belum di-set — klik Edit Key"}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <Button
            size="sm"
            onClick={() => save(false)}
            disabled={saving || (!keyInput && !isActive)}
            className="gap-1.5"
          >
            {saving ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Save className="size-3" />
            )}
            {isActive ? "Update Config" : `Set as Active`}
          </Button>
          {isActive && config?.api_key_set && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => save(true)}
              disabled={saving}
              className="gap-1 text-destructive hover:text-destructive"
            >
              <XCircle className="size-3" />
              Clear Key
            </Button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function FallbackChainVisual({
  chain,
  activeId,
}: {
  chain: Array<{ id: string; name: string; env_key_set: boolean }>;
  activeId: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-muted/20 p-4">
      <div className="mb-3 flex items-center gap-2">
        <Zap className="size-4 text-amber-500" />
        <h4 className="text-sm font-semibold">Fallback Chain</h4>
        <span className="text-xs text-muted-foreground">
          (urutan eksekusi jika provider sebelumnya gagal)
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {chain.map((node, i) => {
          const isActive = node.id === activeId;
          return (
            <div key={node.id} className="flex items-center gap-2">
              <div
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium",
                  isActive
                    ? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                    : "border-border bg-card",
                )}
              >
                <span>{PROVIDER_ICON[node.id] ?? "🔌"}</span>
                <span>{node.name}</span>
                {node.env_key_set ? (
                  <CheckCircle2 className="size-3 text-emerald-500" />
                ) : (
                  <AlertTriangle className="size-3 text-amber-500" />
                )}
                {isActive && <Star className="size-3 text-amber-500" />}
              </div>
              {i < chain.length - 1 && (
                <ChevronRight className="size-4 text-muted-foreground" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ──────────────────────────  Test Playground Tab  ────────────────────────── */

interface TestOutput {
  content: string;
  provider: string;
  model: string;
  latency_ms: number;
  total_ms?: number;
  fallback_used?: boolean;
  error?: string;
  timestamp: string;
}

function PlaygroundTab({ config }: { config: BrainConfig | null }) {
  const { addToast } = useToast();
  const [prompt, setPrompt] = useState("Halo, perkenalkan dirimu");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<TestOutput | null>(null);
  const [templates, setTemplates] = useState<
    Array<{ name: string; prompt: string; systemPrompt: string }>
  >([
    {
      name: "Perkenalan",
      prompt: "Halo, perkenalkan dirimu",
      systemPrompt: "Kamu adalah AI assistant untuk agency digital marketing.",
    },
    {
      name: "Cek logika",
      prompt: "Jika 2 + 2 = 4, dan 4 * 3 = 12, berapa 12 + 8?",
      systemPrompt: "",
    },
    {
      name: "Translate ID→EN",
      prompt: "Translate to English: 'Saya ingin meningkatkan ROAS campaign Google Ads saya.'",
      systemPrompt: "You are a professional translator.",
    },
  ]);
  const [templateName, setTemplateName] = useState("");

  const run = async () => {
    if (!prompt.trim()) {
      addToast("error", "Prompt kosong.");
      return;
    }
    setRunning(true);
    setOutput(null);
    try {
      const res = await testBrain({
        prompt,
        systemPrompt: systemPrompt || undefined,
        maxTokens: 200,
        temperature: 0.3,
      });
      if (res?.success) {
        setOutput({
          content: res.response ?? "(empty response)",
          provider: res.provider ?? config?.provider ?? "?",
          model: res.model ?? config?.model ?? "?",
          latency_ms: res.latency_ms ?? 0,
          total_ms: res.total_ms,
          fallback_used: res.fallback_used,
          timestamp: res.timestamp ?? new Date().toISOString(),
        });
        addToast("success", `✅ ${res.latency_ms}ms · ${res.model}`);
      } else {
        setOutput({
          content: res?.error ?? "Unknown error",
          provider: "?",
          model: "?",
          latency_ms: 0,
          error: res?.error,
          timestamp: new Date().toISOString(),
        });
        addToast("error", res?.error ?? "Test failed.");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown";
      setOutput({
        content: msg,
        provider: "?",
        model: "?",
        latency_ms: 0,
        error: msg,
        timestamp: new Date().toISOString(),
      });
      addToast("error", msg);
    } finally {
      setRunning(false);
    }
  };

  const saveTemplate = () => {
    const name = templateName.trim();
    if (!name) {
      addToast("error", "Template name kosong.");
      return;
    }
    setTemplates((prev) => [
      ...prev.filter((t) => t.name !== name),
      { name, prompt, systemPrompt },
    ]);
    setTemplateName("");
    addToast("success", `Template "${name}" disimpan.`);
  };

  const applyTemplate = (t: { prompt: string; systemPrompt: string }) => {
    setPrompt(t.prompt);
    setSystemPrompt(t.systemPrompt);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Input column */}
      <div className="lg:col-span-2 space-y-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <FlaskConical className="size-4" />
              Prompt Input
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                System Prompt (optional)
              </Label>
              <textarea
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Kamu adalah AI assistant untuk agency…"
                rows={3}
                className="w-full rounded-md border border-border bg-background p-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                Prompt
              </Label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                className="w-full rounded-md border border-border bg-background p-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={run} disabled={running} className="gap-1.5">
                {running ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5" />
                )}
                {running ? "Running…" : "Run"}
              </Button>
              <div className="flex items-center gap-1.5">
                <Input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Template name…"
                  className="h-8 text-xs w-40"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={saveTemplate}
                  className="gap-1"
                >
                  <Save className="size-3" />
                  Save as template
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Output */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Cpu className="size-4" />
              Output
            </CardTitle>
          </CardHeader>
          <CardContent>
            {running && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
                <Loader2 className="size-4 animate-spin" />
                Memanggil {config?.provider_name ?? "provider"}…
              </div>
            )}
            {!running && !output && (
              <EmptyState
                emoji="🧪"
                title="Belum ada output"
                description="Klik Run untuk kirim prompt ke provider aktif."
              />
            )}
            {output && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  <AdminBadge
                    label={`Provider: ${output.provider}`}
                    tone={providerTone(output.provider)}
                  />
                  <AdminBadge label={`Model: ${output.model}`} tone="slate" />
                  <AdminBadge
                    label={`${output.latency_ms}ms`}
                    tone={output.latency_ms < 3000 ? "emerald" : output.latency_ms < 8000 ? "amber" : "red"}
                    icon={<Gauge className="size-2.5" />}
                  />
                  {output.fallback_used && (
                    <AdminBadge label="Fallback used" tone="amber" />
                  )}
                  <AdminBadge
                    label={output.error ? "ERROR" : "OK"}
                    tone={output.error ? "red" : "emerald"}
                    icon={
                      output.error ? (
                        <XCircle className="size-3" />
                      ) : (
                        <CheckCircle2 className="size-3" />
                      )
                    }
                  />
                </div>
                <pre className="rounded-md border border-border bg-muted/30 p-3 text-xs whitespace-pre-wrap font-mono">
                  {output.content}
                </pre>
                <div className="text-[10px] text-muted-foreground">
                  {new Date(output.timestamp).toLocaleString()}
                  {output.total_ms ? ` · total ${output.total_ms}ms` : ""}
                </div>
        </div>
      )}
      </CardContent>
    </Card>
      </div>

      {/* Templates column */}
      <div className="space-y-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Templates ({templates.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {templates.length === 0 ? (
              <div className="text-xs text-muted-foreground py-4 text-center">
                Belum ada template
              </div>
            ) : (
              templates.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => applyTemplate(t)}
                  className="w-full text-left rounded-md border border-border bg-card p-2 hover:border-violet-500/40 hover:bg-violet-500/5 transition-colors"
                >
                  <div className="text-xs font-semibold">{t.name}</div>
                  <div className="text-[10px] text-muted-foreground line-clamp-2">
                    {t.prompt}
                  </div>
                </button>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* ──────────────────────────  Usage Tab  ────────────────────────── */

function UsageTab({ usage }: { usage: BrainUsageStats }) {
  return (
    <div className="space-y-4">
      {/* Totals */}
      <BlurFade delay={0} inView>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          label="Calls 24h"
          value={<NumberTicker value={usage.totals.calls_24h} className="text-2xl font-semibold" />}
          icon={<Activity className="size-4 text-violet-500" />}
        />
        <KpiCard
          label="Calls 7d"
          value={<NumberTicker value={usage.totals.calls_7d} className="text-2xl font-semibold" />}
          icon={<Activity className="size-4 text-blue-500" />}
        />
        <KpiCard
          label="Calls 30d"
          value={<NumberTicker value={usage.totals.calls_30d} className="text-2xl font-semibold" />}
          icon={<Activity className="size-4 text-cyan-500" />}
        />
        <KpiCard
          label="Cost 24h"
          value={`$${usage.totals.cost_24h.toFixed(4)}`}
          icon={<Zap className="size-4 text-warning" />}
          tone="warn"
        />
        <KpiCard
          label="Tokens In (24h)"
          value={usage.totals.tokens_in_24h.toLocaleString()}
          icon={<Cpu className="size-4 text-cyan-500" />}
        />
        <KpiCard
          label="Tokens Out (24h)"
          value={usage.totals.tokens_out_24h.toLocaleString()}
          icon={<Cpu className="size-4 text-violet-500" />}
        />
        <KpiCard
          label="Error rate (24h)"
          value={`${usage.totals.error_rate_24h.toFixed(1)}%`}
          icon={<AlertTriangle className="size-4 text-destructive" />}
          tone={
            usage.totals.error_rate_24h > 10
              ? "bad"
              : usage.totals.error_rate_24h > 5
                ? "warn"
                : "ok"
          }
        />
        <KpiCard
          label="Avg latency (24h)"
          value={<span><NumberTicker value={Math.round(usage.totals.avg_latency_ms_24h)} className="text-2xl font-semibold" />ms</span>}
          icon={<Gauge className="size-4 text-blue-500" />}
          tone={
            usage.totals.avg_latency_ms_24h > 5000
              ? "bad"
              : usage.totals.avg_latency_ms_24h > 2500
                ? "warn"
                : "ok"
          }
        />
      </div>
      </BlurFade>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <BreakdownCard title="By Provider (7d)" rows={usage.byProvider} unitLabel="calls" />
        <BreakdownCard title="By Model (7d)" rows={usage.byModel} unitLabel="calls" />
        <BreakdownCard title="By Agent / Source (7d)" rows={usage.byAgent} unitLabel="calls" />
      </div>
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
  unitLabel,
}: {
  title: string;
  rows: Array<{
    label: string;
    calls: number;
    tokens_in?: number;
    tokens_out?: number;
    cost?: number;
    avg_ms?: number;
    error_rate?: number;
  }>;
  unitLabel: string;
}) {
  return (
    <MagicCard className="relative">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <div className="text-xs text-muted-foreground py-6 text-center">
            No data
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border/50">
                  <th className="py-2 pr-2">Label</th>
                  <th className="py-2 pr-2 text-right">{unitLabel}</th>
                  <th className="py-2 pr-2 text-right">Cost</th>
                  <th className="py-2 pr-2 text-right">Avg ms</th>
                  <th className="py-2 pr-2 text-right">Err%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label} className="border-b border-border/30">
                    <td className="py-1.5 pr-2 font-mono truncate max-w-[140px]" title={r.label}>
                      {r.label}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {r.calls.toLocaleString()}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      ${(r.cost ?? 0).toFixed(4)}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {Math.round(r.avg_ms ?? 0)}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {(r.error_rate ?? 0).toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </MagicCard>
  );
}

/* ──────────────────────────  Call Log Tab  ────────────────────────── */

function CallLogTab({
  entries,
}: {
  entries: BrainCallLogResponse["entries"];
}) {
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const providers = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      if (e.provider) set.add(e.provider);
    });
    return Array.from(set).sort();
  }, [entries]);

  const agents = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      const a = e.agent ?? e.source;
      if (a) set.add(a);
    });
    return Array.from(set).sort();
  }, [entries]);

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (providerFilter !== "all" && e.provider !== providerFilter) return false;
      if (
        agentFilter !== "all" &&
        (e.agent ?? e.source) !== agentFilter
      )
        return false;
      if (statusFilter !== "all" && (e.status ?? "ok") !== statusFilter)
        return false;
      return true;
    });
  }, [entries, providerFilter, agentFilter, statusFilter]);

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect
          label="Provider"
          value={providerFilter}
          onChange={setProviderFilter}
          options={[
            { value: "all", label: "All providers" },
            ...providers.map((p) => ({ value: p, label: p })),
          ]}
        />
        <FilterSelect
          label="Agent / Source"
          value={agentFilter}
          onChange={setAgentFilter}
          options={[
            { value: "all", label: "All agents" },
            ...agents.map((a) => ({ value: a, label: a })),
          ]}
        />
        <FilterSelect
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "all", label: "All" },
            { value: "ok", label: "OK" },
            { value: "error", label: "Error" },
          ]}
        />
        <div className="ml-auto text-xs text-muted-foreground">
          Showing {filtered.length} / {entries.length}
        </div>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <EmptyState
          emoji="📭"
          title="Belum ada LLM call"
          description="Belum ada call tercatat. Trigger AI agent atau gunakan Test Playground."
        />
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40">
              <tr className="text-left text-muted-foreground border-b border-border/50">
                <th className="py-2 px-2">When</th>
                <th className="py-2 px-2">Provider</th>
                <th className="py-2 px-2">Model</th>
                <th className="py-2 px-2">Agent</th>
                <th className="py-2 px-2 text-right">In/Out</th>
                <th className="py-2 px-2 text-right">Cost</th>
                <th className="py-2 px-2 text-right">Latency</th>
                <th className="py-2 px-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr
                  key={e.id}
                  className="border-b border-border/30 hover:bg-muted/30"
                >
                  <td className="py-1.5 px-2 text-muted-foreground">
                    <RelativeTime iso={e.requested_at} />
                  </td>
                  <td className="py-1.5 px-2">
                    {e.provider ? (
                      <AdminBadge
                        label={e.provider}
                        tone={providerTone(e.provider)}
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 font-mono">{e.model}</td>
                  <td className="py-1.5 px-2 text-muted-foreground">
                    {e.agent ?? e.source ?? "—"}
                  </td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-muted-foreground">
                    {(e.tokens_in ?? 0).toLocaleString()}/
                    {(e.tokens_out ?? 0).toLocaleString()}
                  </td>
                  <td className="py-1.5 px-2 text-right tabular-nums">
                    ${(e.cost_usd ?? 0).toFixed(4)}
                  </td>
                  <td className="py-1.5 px-2 text-right tabular-nums">
                    {e.latency_ms ?? 0}ms
                  </td>
                  <td className="py-1.5 px-2">
                    <AdminBadge
                      label={(e.status ?? "ok").toUpperCase()}
                      tone={statusTone(e.status)}
                      icon={
                        e.status === "error" ? (
                          <XCircle className="size-3" />
                        ) : (
                          <CheckCircle2 className="size-3" />
                        )
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 rounded-md border border-border bg-background px-2 text-xs"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ──────────────────────────  Shared Empty State  ────────────────────────── */

function EmptyState({
  emoji,
  title,
  description,
}: {
  emoji: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/20 p-8 text-center">
      <div className="text-3xl">{emoji}</div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="max-w-md text-xs text-muted-foreground">{description}</p>
    </div>
  );
}