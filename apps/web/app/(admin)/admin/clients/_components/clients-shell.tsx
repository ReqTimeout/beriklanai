"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AdminBadge, ConfirmationDialog, type AdminBadgeTone, HeroKpi } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { AnimatedGradientText } from "@/components/ui/magic/animated-gradient-text";
import { ShimmerButton } from "@/components/ui/magic/shimmer-button";
import { DotPattern } from "@/components/ui/magic/dot-pattern";
import {
  Users,
  CircleDollarSign,
  TrendingUp,
  HeartPulse,
  ShieldCheck,
  Activity,
  Search,
  RefreshCw,
  Settings,
  ExternalLink,
  Clock,
  PauseCircle,
  PlayCircle,
  Pencil,
  Trash2,
  Loader2,
  Plus,
} from "lucide-react";
import type {
  ClientRow,
  ClientRowBasic,
  ClientsAggregate,
} from "@/lib/api/types";
import {
  formatIdr,
  formatServices,
  healthTone,
  pauseClient,
  resumeClient,
  updateClient,
  deleteClient,
} from "@/lib/api/admin";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";

interface ClientsShellProps {
  rich: ClientRow[];
  basic: ClientRowBasic[];
  aggregate: ClientsAggregate;
}

type Tab = "all" | "active" | "pending" | "paused";

export function ClientsShell({ rich, basic, aggregate }: ClientsShellProps) {
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [editClient, setEditClient] = useState<ClientRow | null>(null);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    let list = rich;
    if (tab === "active") list = list.filter((c) => c.status === "active");
    else if (tab === "pending") list = list.filter((c) => c.status === "pending");
    else if (tab === "paused") list = list.filter((c) => c.adsPaused);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (c) =>
          c.nama.toLowerCase().includes(q) ||
          (c.domain && c.domain.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [rich, tab, search]);

  const tabCounts = useMemo(
    () => ({
      all: rich.length,
      active: rich.filter((c) => c.status === "active").length,
      pending: rich.filter((c) => c.status === "pending").length,
      paused: rich.filter((c) => c.adsPaused).length,
    }),
    [rich],
  );

  const tabs: Array<{ key: Tab; label: string; count: number }> = [
    { key: "all", label: "All", count: tabCounts.all },
    { key: "active", label: "Active", count: tabCounts.active },
    { key: "pending", label: "Pending", count: tabCounts.pending },
    { key: "paused", label: "Paused", count: tabCounts.paused },
  ];

  const statusLine = aggregate.pending > 0
    ? `🟡 ${aggregate.pending} client belum onboard · ${aggregate.active} aktif`
    : `🟢 ${aggregate.active} client aktif · semua onboard`;

  return (
    <div className="relative space-y-6 p-6">
      <DotPattern className="opacity-30 [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_70%)]" />

      {/* Page Header — premium SaaS style */}
      <BlurFade delay={0} inView>
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <Users className="size-3.5" />
              <span>Clients</span>
              <span className="text-border">/</span>
              <span>Portfolio</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              <AnimatedGradientText>Daftar Client</AnimatedGradientText>
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/admin/clients/onboard">
              <ShimmerButton shimmerDuration="3s" background="hsl(var(--primary))" className="h-8 px-3 text-xs">
                <Plus className="size-3.5 mr-1" />
                Add Client
              </ShimmerButton>
            </Link>
            <Button variant="outline" size="sm" onClick={() => router.refresh()}>
              <RefreshCw className="size-3.5 mr-1" />
              Refresh
            </Button>
          </div>
        </div>
      </BlurFade>

      <BlurFade delay={0.1} inView>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <HeroKpi
            label="💼 Total"
            value={<NumberTicker value={aggregate.total} className="text-2xl font-bold" />}
            icon={<Users className="size-5" />}
            sub={`${aggregate.active} aktif`}
            hint="Semua client"
            tone="neutral"
            variant="compact"
          />
          <HeroKpi
            label="💰 Spend 30d"
            value={formatIdr(aggregate.totalSpend30d)}
            icon={<CircleDollarSign className="size-5" />}
            sub={`${aggregate.totalConversions30d} conv`}
            hint="Pengeluaran 30 hari"
            tone="neutral"
            variant="compact"
          />
          <HeroKpi
            label="📈 Avg CPA"
            value={aggregate.avgCpa != null ? formatIdr(aggregate.avgCpa) : "—"}
            icon={<TrendingUp className="size-5" />}
            sub="Across active"
            hint="Rata-rata CPA"
            tone="neutral"
            variant="compact"
          />
          <HeroKpi
            label="❤️ Avg Health"
            value={aggregate.avgHealth != null ? `${Math.round(aggregate.avgHealth)}/100` : "—"}
            icon={<HeartPulse className="size-5" />}
            sub="Business health"
            hint="Rata-rata health"
            tone={(aggregate.avgHealth ?? 100) >= 80 ? "ok" : (aggregate.avgHealth ?? 100) >= 60 ? "warn" : "bad"}
            variant="compact"
          />
        </div>
      </BlurFade>

      <BlurFade delay={0.2} inView>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <MagicCard className="relative overflow-hidden">
            <BorderBeam size={120} duration={8} colorFrom="#ffaa40" colorTo="#9c40ff" />
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">
                Top Spender (30d)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {aggregate.topSpender ? (
                <div>
                  <div className="font-semibold text-lg">
                    {aggregate.topSpender.nama}
                  </div>
                  <div className="text-xs text-muted-foreground mb-2">
                    {aggregate.topSpender.domain}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <AdminBadge label={formatIdr(aggregate.topSpender.kpi?.spend30d ?? 0)} tone="blue" className="text-sm" />
                    {aggregate.topSpender.kpi?.conversions30d != null && (
                      <AdminBadge
                        label={`${aggregate.topSpender.kpi.conversions30d} conv`}
                        tone="slate"
                        className="text-sm"
                      />
                    )}
                    {aggregate.topSpender.kpi?.cpa30d != null && (
                      <AdminBadge
                        label={`CPA ${formatIdr(aggregate.topSpender.kpi.cpa30d)}`}
                        tone="slate"
                        className="text-sm"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-sm text-muted-foreground">No data</div>
              )}
            </CardContent>
          </MagicCard>

          <MagicCard className="relative overflow-hidden">
            <BorderBeam size={120} duration={8} delay={4} colorFrom="#9c40ff" colorTo="#ffaa40" />
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Most Services</CardTitle>
            </CardHeader>
            <CardContent>
              {aggregate.mostServices ? (
                <div>
                  <div className="font-semibold text-lg">
                    {aggregate.mostServices.nama}
                  </div>
                  <div className="text-xs text-muted-foreground mb-2">
                    {aggregate.mostServices.domain} ·{" "}
                    {aggregate.mostServices.services?.length || 0} services
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(formatServices(aggregate.mostServices.services || []).length > 0
                      ? formatServices(aggregate.mostServices.services || [])
                      : ["—"]
                    ).map((s) => (
                      <AdminBadge key={s} label={s} tone="slate" className="text-xs" />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-sm text-muted-foreground">No data</div>
              )}
            </CardContent>
          </MagicCard>
        </div>
      </BlurFade>

      {/* Search + Tabs */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search client by name or domain..."
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-2 border-b">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={
                tab === t.key
                  ? "px-4 py-2 text-sm font-medium border-b-2 border-primary text-foreground"
                  : "px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground"
              }
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
      </div>

      {/* WORKFLOW GUIDE — explains how to use this page */}
      <WorkflowGuide
        title="Cara manage client"
        steps={[
          {
            emoji: "1",
            title: "Lihat overview KPI di atas",
            description: "Total client, active, pending, total spend, top spenders. Health score per client ada di card.",
          },
          {
            emoji: "2",
            title: "Filter by status (All/Active/Pending/Paused)",
            description: "Pending = perlu onboard. Paused = di-pause manual. Active = running normal.",
          },
          {
            emoji: "3",
            title: "Klik client card untuk lihat detail",
            description: "Masuk ke Client Detail page: ada 10+ tab (Ads, SEO, AI Insights, Workers, Credentials, dll).",
          },
          {
            emoji: "4",
            title: "Aksi cepat: Sync / Pause / Delete",
            description: "Sync = pull data terbaru dari API. Pause = stop sementara. Delete = hapus permanent (hati-hati).",
          },
        ]}
        tips={[
          "Client dengan health score <60 perlu investigasi — biasanya data stale atau worker error.",
          "Completeness bar nunjukin seberapa lengkap credential & data client. Target 100%.",
          "Klik 'Onboard Client' untuk tambah client baru (wizard 4 step).",
        ]}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((client, i) => (
          <BlurFade key={client.clientId} delay={0.05 * i} inView>
            <ClientCard
              client={client}
              onEdit={() => setEditClient(client)}
              startTransition={startTransition}
            />
          </BlurFade>
        ))}
        {filtered.length === 0 && (
          <div className="col-span-full text-center py-12 text-sm text-muted-foreground">
            {search ? "No matching clients." : "No clients in this filter"}
          </div>
        )}
      </div>

      {editClient && (
        <EditClientDialog
          client={editClient}
          onClose={() => setEditClient(null)}
          onSaved={() => {
            setEditClient(null);
            startTransition(() => router.refresh());
          }}
        />
      )}

      <BlurFade delay={0.3} inView>
        <MagicCard className="relative overflow-hidden">
          <BorderBeam size={100} duration={10} colorFrom="#22c55e" colorTo="#3b82f6" />
          <CardHeader>
            <CardTitle className="text-base">Connectivity Snapshot</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <ConnectivityStat
                rich={rich}
                keyName="googleAds"
                label="Google Ads"
              />
              <ConnectivityStat rich={rich} keyName="ga4" label="GA4" />
              <ConnectivityStat rich={rich} keyName="gsc" label="GSC" />
              <ConnectivityStat rich={rich} keyName="sheetId" label="Sheet" />
            </div>
          </CardContent>
        </MagicCard>
      </BlurFade>
    </div>
  );
}

function ClientCard({
  client,
  onEdit,
  startTransition,
}: {
  client: ClientRow;
  onEdit: () => void;
  startTransition: (cb: () => void) => void;
}) {
  const kpi = client.kpi;
  const health = kpi?.businessHealthScore;
  const services = formatServices(client.services || []);
  const hasData = !!(kpi && (kpi.spend30d ?? 0) > 0);
  const router = useRouter();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  async function handlePauseResume() {
    setBusyAction("pause-resume");
    try {
      if (client.adsPaused) {
        await resumeClient(client.clientId);
      } else {
        await pauseClient(client.clientId);
      }
      startTransition(() => router.refresh());
    } catch (err) {
      console.error("Pause/Resume failed:", err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDelete() {
    setBusyAction("delete");
    try {
      await deleteClient(client.clientId);
      startTransition(() => router.refresh());
    } catch (err) {
      console.error("Delete failed:", err);
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <MagicCard className="h-full">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <CardTitle className="text-base truncate">{client.nama}</CardTitle>
              <FreshnessDot hasData={hasData} />
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {client.domain}
            </p>
          </div>
          <div className="flex flex-col gap-1 items-end">
            <StatusBadge status={client.status} paused={!!client.adsPaused} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {services.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {services.map((s) => (
              <AdminBadge
                key={s}
                label={s}
                tone="slate"
                className="text-xs"
              />
            ))}
          </div>
        )}

        {kpi && (
          <div className="grid grid-cols-2 gap-2 text-sm">
            {kpi.spend30d != null && (
              <div>
                <div className="text-xs text-muted-foreground">
                  Spend 30d
                </div>
                <div className="font-medium">{formatIdr(kpi.spend30d)}</div>
              </div>
            )}
            {kpi.conversions30d != null && (
              <div>
                <div className="text-xs text-muted-foreground">
                  Conv 30d
                </div>
                <div className="font-medium">{kpi.conversions30d}</div>
              </div>
            )}
            {kpi.cpa30d != null && (
              <div>
                <div className="text-xs text-muted-foreground">CPA</div>
                <div className="font-medium">{formatIdr(kpi.cpa30d)}</div>
              </div>
            )}
            {health != null && (
              <div>
                <div className="text-xs text-muted-foreground">Health</div>
                <AdminBadge
                  label={`${Math.round(health)}/100`}
                  tone={HEALTH_TONE[healthTone(health)] ?? "slate"}
                  className="text-xs"
                />
              </div>
            )}
          </div>
        )}

        {/* Connectivity + Quick Actions */}
        <div className="flex items-center justify-between pt-2 border-t">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <ConnIcon active={!!client.connectivity?.googleAds} label="Ads" />
            <ConnIcon active={!!client.connectivity?.ga4} label="GA4" />
            <ConnIcon active={!!client.connectivity?.gsc} label="GSC" />
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              title={client.adsPaused ? "Resume client" : "Pause client"}
              aria-label={client.adsPaused ? "Resume client" : "Pause client"}
              onClick={handlePauseResume}
              disabled={busyAction !== null}
            >
              {busyAction === "pause-resume" ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : client.adsPaused ? (
                <PlayCircle className="size-3" aria-hidden="true" />
              ) : (
                <PauseCircle className="size-3" aria-hidden="true" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              title="Edit client"
              aria-label="Edit client"
              onClick={onEdit}
              disabled={busyAction !== null}
            >
              <Pencil className="size-3" aria-hidden="true" />
            </Button>
            <ConfirmationDialog
              title={`Delete ${client.nama}?`}
              description="This action cannot be undone. The client will be soft-deleted."
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0 text-destructive hover:text-destructive"
                  title="Delete client"
                  aria-label="Delete client"
                  disabled={busyAction !== null}
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                </Button>
              }
              onConfirm={handleDelete}
              confirmLabel="Delete"
              destructive
            />
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              title="View client"
              aria-label="View client details"
            >
              <Link href={`/admin/clients/${client.clientId}`} tabIndex={-1}>
                <RefreshCw className="size-3" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              title="Client dashboard"
              aria-label="View client dashboard"
            >
              <Link href={`/admin/clients/${client.clientId}`} tabIndex={-1}>
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0"
              title="Client settings"
              aria-label="Client settings"
            >
              <Link href={`/admin/clients/${client.clientId}`} tabIndex={-1}>
                <Settings className="size-3" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </CardContent>
    </MagicCard>
  );
}

const HEALTH_TONE: Record<
  "default" | "warning" | "destructive" | "secondary",
  AdminBadgeTone
> = {
  default: "emerald",
  warning: "amber",
  destructive: "red",
  secondary: "slate",
};

function StatusBadge({ status, paused }: { status?: string; paused?: boolean }) {
  if (paused) {
    return (
      <AdminBadge
        label="Paused"
        tone="red"
        icon={<Clock className="size-2.5" />}
        className="text-xs"
      />
    );
  }
  const tone: AdminBadgeTone =
    status === "active"
      ? "emerald"
      : status === "pending"
        ? "amber"
        : "slate";
  const icon =
    status === "active" ? (
      <span className="size-1.5 rounded-full bg-success/50" />
    ) : status === "pending" ? (
      <span className="size-1.5 rounded-full bg-warning/50" />
    ) : null;
  return (
    <AdminBadge
      label={status || "Unknown"}
      tone={tone}
      icon={icon}
      className="text-xs"
    />
  );
}

function FreshnessDot({ hasData }: { hasData: boolean }) {
  return hasData ? (
    <span className="size-1.5 rounded-full bg-success shrink-0" title="Data aktif" />
  ) : (
    <span className="size-1.5 rounded-full bg-zinc-400 shrink-0" title="No data yet" />
  );
}

function ConnIcon({ active, label }: { active: boolean; label: string }) {
  return (
    <span
      className={
        active
          ? "flex items-center gap-0.5 text-success dark:text-success/80"
          : "flex items-center gap-0.5 text-zinc-400"
      }
    >
      {active ? (
        <ShieldCheck className="h-3 w-3" />
      ) : (
        <Activity className="h-3 w-3" />
      )}
      {label}
    </span>
  );
}

function ConnectivityStat({
  rich,
  keyName,
  label,
}: {
  rich: ClientRow[];
  keyName: string;
  label: string;
}) {
  const yes = rich.filter((c) => {
    const v = (c.connectivity as Record<string, unknown> | undefined)?.[
      keyName
    ];
    return v === true || (typeof v === "string" && v.length > 0);
  }).length;
  const pct = rich.length > 0 ? Math.round((yes / rich.length) * 100) : 0;
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">
        <NumberTicker value={yes} className="text-lg font-semibold" />/{rich.length}
      </div>
      <div className="text-xs text-muted-foreground">
        <NumberTicker value={pct} className="text-xs" />%
      </div>
    </div>
  );
}

function EditClientDialog({
  client,
  onClose,
  onSaved,
}: {
  client: ClientRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [nama, setNama] = useState(client.nama);
  const [domain, setDomain] = useState(client.domain || "");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const modalRef = useModalKeyboard(true, onClose);

  async function handleSave() {
    setBusy(true);
    try {
      await updateClient(client.clientId, { nama, domain, contact });
      onSaved();
    } catch (err) {
      console.error("Update failed:", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold">Edit Client</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Update client information for {client.nama}
        </p>
        <div className="space-y-3">
          <div>
            <label htmlFor="edit-client-name" className="text-sm font-medium">Name</label>
            <Input
              autoFocus
              id="edit-client-name"
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              placeholder="Client name"
            />
          </div>
          <div>
            <label htmlFor="edit-client-domain" className="text-sm font-medium">Domain</label>
            <Input
              id="edit-client-domain"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="example.com"
            />
          </div>
          <div>
            <label htmlFor="edit-client-contact" className="text-sm font-medium">Contact</label>
            <Input
              id="edit-client-contact"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Email or phone"
            />
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={busy}>
            {busy ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
