"use client";

import { useMemo, useState } from "react";
import {
  FolderOpen,
  ExternalLink,
  FileText,
  Users,
  Clock,
  HardDrive,
  Plus,
  ChevronRight,
  Image as ImageIcon,
  Link2,
  BarChart3,
  StickyNote,
  Layers,
  Filter,
  Copy,
  CheckCircle2,
  CircleDot,
  ArrowRight,
  Search,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminBadge,
  EmptyState,
  HeroKpi,
  PageHeader,
  RelativeTime,
} from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { cn } from "@/lib/utils";

interface DriveFolderLink {
  id?: string;
  folder_id?: string;
  name?: string;
  division?: string;
  label?: string;
  url?: string;
}

interface ClientRowBasicLike {
  client_id: string;
  nama: string;
  domain?: string;
  drive_folder_id?: string | null;
  status?: string;
}

interface FolderEntry {
  client: ClientRowBasicLike;
  links: any;
  drive: { folders?: DriveFolderLink[] } | null;
}

interface DriveStats {
  totalFiles: number;
  totalClients: number;
  lastSync: string | null;
  storageBytes: number;
  storageFormatted: string;
  mappedFolders: number;
  totalFolders: number;
}

const DRIVE_DIVISIONS: Array<{
  key: string;
  label: string;
  icon: React.ReactNode;
  tone: "emerald" | "blue" | "violet" | "amber" | "rose" | "slate";
}> = [
  { key: "root", label: "Root", icon: <FolderOpen className="size-3" />, tone: "slate" },
  { key: "ads", label: "Google Ads", icon: <BarChart3 className="size-3" />, tone: "emerald" },
  { key: "seo", label: "SEO", icon: <Search className="size-3" />, tone: "blue" },
  { key: "analytics", label: "Analytics", icon: <Layers className="size-3" />, tone: "violet" },
  { key: "meta", label: "Meta Ads", icon: <ImageIcon className="size-3" />, tone: "amber" },
  { key: "docs", label: "Documents", icon: <StickyNote className="size-3" />, tone: "rose" },
];

type TabKey = "folders" | "recent" | "byType" | "storage";

const TABS: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
  { key: "folders", label: "Client Folders", icon: <FolderOpen className="size-3.5" /> },
  { key: "recent", label: "Recent Files", icon: <Clock className="size-3.5" /> },
  { key: "byType", label: "By Type", icon: <Layers className="size-3.5" /> },
  { key: "storage", label: "Storage", icon: <HardDrive className="size-3.5" /> },
];

const TYPE_META: Record<
  string,
  { label: string; emoji: string; tone: "blue" | "emerald" | "violet" | "amber" | "rose" | "slate"; description: string }
> = {
  reports: {
    label: "Reports",
    emoji: "📊",
    tone: "blue",
    description: "Weekly & monthly performance reports (PDF)",
  },
  articles: {
    label: "Articles",
    emoji: "📝",
    tone: "emerald",
    description: "SEO articles, drafts, and published posts",
  },
  backlinks: {
    label: "Backlinks",
    emoji: "🔗",
    tone: "violet",
    description: "Backlink outreach sheets & acquired links",
  },
  screenshots: {
    label: "Screenshots",
    emoji: "📸",
    tone: "amber",
    description: "Ad creatives, landing pages, dashboards",
  },
  other: {
    label: "Other",
    emoji: "📁",
    tone: "slate",
    description: "Misc documents, contracts, briefs",
  },
};

function DriveFolderUrl(folderId: string | null | undefined): string | null {
  if (!folderId) return null;
  return `https://drive.google.com/drive/folders/${folderId}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function DriveShell({
  folders,
  stats,
}: {
  folders: FolderEntry[];
  stats: DriveStats;
}) {
  const [tab, setTab] = useState<TabKey>("folders");
  const [selectedClient, setSelectedClient] = useState<string>("all");
  const [search, setSearch] = useState("");

  const filteredFolders = useMemo(() => {
    let list = folders;
    if (selectedClient !== "all") {
      list = list.filter((f) => f.client.client_id === selectedClient);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (f) =>
          f.client.nama.toLowerCase().includes(q) ||
          (f.client.domain ?? "").toLowerCase().includes(q),
      );
    }
    return list;
  }, [folders, selectedClient, search]);

  const recentFiles = useMemo(() => {
    const items: Array<{
      key: string;
      client: string;
      clientId: string;
      name: string;
      type: keyof typeof TYPE_META;
      updated: string;
      url: string | null;
    }> = [];

    for (const f of filteredFolders) {
      const arr = Array.isArray(f.drive?.folders) ? f.drive!.folders! : [];
      for (const folder of arr) {
        if (!folder.folder_id) continue;
        const division = folder.division || folder.label || "root";
        const url = DriveFolderUrl(folder.folder_id);
        const t: keyof typeof TYPE_META =
          division === "ads"
            ? "reports"
            : division === "seo"
              ? "articles"
              : division === "docs"
                ? "other"
                : division === "meta"
                  ? "screenshots"
                  : "other";
        items.push({
          key: `${f.client.client_id}-${division}`,
          client: f.client.nama,
          clientId: f.client.client_id,
          name: folder.name || folder.label || division,
          type: t,
          updated: stats.lastSync || new Date().toISOString(),
          url,
        });
      }
    }
    return items.slice(0, 50);
  }, [filteredFolders, stats.lastSync]);

  const byTypeCounts = useMemo(() => {
    const counts: Record<string, number> = {
      reports: 0,
      articles: 0,
      backlinks: 0,
      screenshots: 0,
      other: 0,
    };
    for (const item of recentFiles) counts[item.type] = (counts[item.type] || 0) + 1;
    return counts;
  }, [recentFiles]);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Drive / Docs"
        description="Google Drive folders per client. Boss retrieves artifacts; admin browses; client uploads via workflow."
        icon={<FolderOpen className="text-muted-foreground size-5" />}
        breadcrumbs={[
          { label: "Dashboard", href: "/admin/dashboard" },
          { label: "Drive" },
        ]}
        actions={
          <Badge variant="outline" className="font-mono">
            {stats.totalClients} client
          </Badge>
        }
      />

      {/* HERO KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <HeroKpi
          label="Total Files"
          value={stats.totalFiles || "—"}
          icon={<FileText className="size-5" />}
          sub="Artifacts uploaded"
          hint="Tracked via reports & uploads"
          tone="neutral"
        />
        <HeroKpi
          label="Total Clients"
          value={stats.totalClients}
          icon={<Users className="size-5" />}
          sub={`${stats.mappedFolders}/${stats.totalFolders} folders mapped`}
          hint="Active clients with Drive"
          tone="ok"
        />
        <HeroKpi
          label="Last Sync"
          value={
            stats.lastSync ? (
              <RelativeTime iso={stats.lastSync} />
            ) : (
              <span className="text-muted-foreground">Never</span>
            )
          }
          icon={<Clock className="size-5" />}
          sub="Drive sync timestamp"
          hint="Auto by reports & uploads"
          tone={stats.lastSync ? "ok" : "warn"}
        />
        <HeroKpi
          label="Storage Used"
          value={stats.storageFormatted}
          icon={<HardDrive className="size-5" />}
          sub={`${stats.mappedFolders} mapped folders`}
          hint="Google Drive quota"
          tone="neutral"
        />
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara kerja Drive pipeline"
        steps={[
          {
            emoji: "1",
            title: "Onboard (provision folder)",
            description:
              "Saat client baru, jalankan 'Provision Drive' untuk auto-create folder struktur: Root / SEO / Ads / Meta / Analytics / Docs.",
          },
          {
            emoji: "2",
            title: "Sync (upload artifact)",
            description:
              "Reports PDF, artikel, screenshots otomatis diupload ke folder divisi terkait oleh worker (PDF weekly, screenshot fetcher).",
          },
          {
            emoji: "3",
            title: "Browse (admin views)",
            description:
              "Admin lihat semua folder per client di tab 'Client Folders'. Klik 'Open in Drive' untuk lihat artifact di browser.",
          },
          {
            emoji: "4",
            title: "Download (Boss retrieves)",
            description:
              "Boss dapat link Drive langsung via Telegram briefing, atau download via tab 'Recent Files'.",
          },
        ]}
        tips={[
          "Provision button ada di tiap client card — auto-create full struktur kalau drive_folder_id kosong.",
          "Per-divisi folder IDs (drive_ads_id, drive_seo_id, dst) di-set saat provisioning — linked ke folder root.",
          "Storage usage adalah estimasi dari folder count. Akurat via Google Drive API kalau folder di-share ke service account.",
        ]}
        defaultOpen
      />

      {/* Client selector + search */}
      <Card>
        <CardContent className="p-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Filter className="text-muted-foreground size-4" />
              <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Client
              </span>
            </div>
            <select
              value={selectedClient}
              onChange={(e) => setSelectedClient(e.target.value)}
              className="rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              <option value="all">All clients ({folders.length})</option>
              {folders.map((f) => (
                <option key={f.client.client_id} value={f.client.client_id}>
                  {f.client.nama}
                </option>
              ))}
            </select>
            <div className="relative flex-1">
              <Search className="text-muted-foreground absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client or domain…"
                className="pl-9"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors border-b-2",
              tab === t.key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "folders" && (
        <ClientFoldersTab folders={filteredFolders} />
      )}
      {tab === "recent" && <RecentFilesTab files={recentFiles} />}
      {tab === "byType" && <ByTypeTab counts={byTypeCounts} />}
      {tab === "storage" && <StorageTab stats={stats} folders={folders} />}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Client Folders                                                       */
/* ────────────────────────────────────────────────────────────────────────── */

function ClientFoldersTab({ folders }: { folders: FolderEntry[] }) {
  if (folders.length === 0) {
    return (
      <EmptyState
        icon={<FolderOpen className="size-10" />}
        title="No Drive folders yet"
        description="Client belum punya drive_folder_id. Provision via API untuk auto-create struktur per-divisi."
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {folders.map(({ client, links, drive }) => {
        const driveFolders = Array.isArray(drive?.folders) ? drive!.folders! : [];
        const mapped = driveFolders.filter((f) => f.folder_id).length;
        const total = driveFolders.length;
        const rootUrl = DriveFolderUrl(client.drive_folder_id);
        return (
          <Card key={client.client_id} className="overflow-hidden">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 truncate">
                  <FolderOpen className="size-3.5 text-blue-500 shrink-0" />
                  <span className="truncate">{client.nama}</span>
                </span>
                <AdminBadge
                  tone={mapped > 0 ? "emerald" : "slate"}
                  label={mapped > 0 ? `${mapped}/${total} mapped` : "no folders"}
                />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {rootUrl && (
                <a
                  href={rootUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-md border bg-muted/30 px-2 py-1.5 text-xs hover:bg-muted/60"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <FolderOpen className="text-muted-foreground size-3" />
                    Root folder
                  </span>
                  <ExternalLink className="text-muted-foreground size-3" />
                </a>
              )}
              <div className="space-y-1">
                {DRIVE_DIVISIONS.filter((d) => d.key !== "root").map((d) => {
                  const folder = driveFolders.find(
                    (x: any) => (x.division || "").toLowerCase() === d.key || (x.label || "").toLowerCase().includes(d.label.toLowerCase()),
                  );
                  const id = folder?.folder_id || folder?.id;
                  const url = DriveFolderUrl(id);
                  if (!url) {
                    return (
                      <div
                        key={d.key}
                        className="flex items-center justify-between rounded-md px-2 py-1 text-xs text-muted-foreground"
                      >
                        <span className="flex items-center gap-1.5">
                          <CircleDot className="size-3 opacity-40" />
                          {d.label}
                        </span>
                        <span className="text-[10px]">—</span>
                      </div>
                    );
                  }
                  return (
                    <a
                      key={d.key}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-md px-2 py-1 text-xs hover:bg-muted/40 group"
                    >
                      <span className="flex items-center gap-1.5">
                        <span className="text-muted-foreground">{d.icon}</span>
                        {d.label}
                      </span>
                      <ExternalLink className="text-muted-foreground size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </a>
                  );
                })}
              </div>
              {links?.ok && (
                <p className="text-[10px] text-muted-foreground pt-1 border-t">
                  Drive API: {links?.links?.length ?? 0} links available
                </p>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Recent Files                                                         */
/* ────────────────────────────────────────────────────────────────────────── */

function RecentFilesTab({
  files,
}: {
  files: Array<{
    key: string;
    client: string;
    clientId: string;
    name: string;
    type: keyof typeof TYPE_META;
    updated: string;
    url: string | null;
  }>;
}) {
  if (files.length === 0) {
    return (
      <EmptyState
        icon={<FileText className="size-10" />}
        title="No recent files"
        description="Belum ada artifact Drive yang ter-track. Files muncul setelah worker upload report / screenshot."
      />
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Clock className="size-4" />
          Recent files (last {files.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {files.map((f) => {
            const meta = TYPE_META[f.type];
            return (
              <div
                key={f.key}
                className="flex items-center justify-between px-3 py-2 text-sm hover:bg-muted/40"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="text-base shrink-0">{meta.emoji}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium truncate">{f.name}</span>
                      <AdminBadge tone={meta.tone} label={meta.label} className="text-[10px]" />
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {f.client}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-muted-foreground">
                    <RelativeTime iso={f.updated} />
                  </span>
                  {f.url && (
                    <Button asChild size="icon" variant="ghost" className="size-7">
                      <a href={f.url} target="_blank" rel="noreferrer">
                        <ExternalLink className="size-3.5" />
                      </a>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: By Type                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

function ByTypeTab({ counts }: { counts: Record<string, number> }) {
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {Object.entries(TYPE_META).map(([key, meta]) => {
        const count = counts[key] || 0;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return (
          <Card key={key}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="text-lg">{meta.emoji}</span>
                  {meta.label}
                </span>
                <AdminBadge tone={meta.tone} label={`${count}`} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-xs text-muted-foreground">{meta.description}</p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full transition-all",
                    meta.tone === "emerald" && "bg-emerald-500",
                    meta.tone === "blue" && "bg-blue-500",
                    meta.tone === "violet" && "bg-violet-500",
                    meta.tone === "amber" && "bg-amber-500",
                    meta.tone === "rose" && "bg-rose-500",
                    meta.tone === "slate" && "bg-slate-500",
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[10px] text-muted-foreground tabular-nums">{pct}% of total</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Tab: Storage                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

function StorageTab({ stats, folders }: { stats: DriveStats; folders: FolderEntry[] }) {
  const mapped = stats.mappedFolders;
  const total = stats.totalFolders;
  const pct = total > 0 ? Math.round((mapped / total) * 100) : 0;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <HardDrive className="size-4" />
              Storage Quota
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="text-3xl font-bold tabular-nums">{stats.storageFormatted}</div>
            <p className="text-xs text-muted-foreground">
              Estimated from folder count · {formatBytes(stats.storageBytes)} raw bytes
            </p>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-gradient-to-r from-blue-500 to-violet-500 transition-all"
                style={{ width: `${Math.min(pct, 100)}%` }}
              />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <FolderOpen className="size-4" />
              Folder Mapping
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="text-3xl font-bold tabular-nums">
              {mapped} <span className="text-base text-muted-foreground">/ {total}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {pct}% folder divisi sudah ter-link
            </p>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Users className="size-4" />
              Client Coverage
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="text-3xl font-bold tabular-nums">{stats.totalClients}</div>
            <p className="text-xs text-muted-foreground">
              Active clients dengan drive_folder_id
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <BarChart3 className="size-4" />
            Per-client folder distribution
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {folders.map((f) => {
              const arr = Array.isArray(f.drive?.folders) ? f.drive!.folders! : [];
              const mappedN = arr.filter((x) => x.folder_id).length;
              const totalN = arr.length || 6;
              const pctN = totalN > 0 ? Math.round((mappedN / totalN) * 100) : 0;
              return (
                <div key={f.client.client_id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-[140px] truncate text-xs font-medium">{f.client.nama}</span>
                  <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full transition-all",
                        pctN === 100 ? "bg-emerald-500" : pctN > 0 ? "bg-amber-500" : "bg-rose-500",
                      )}
                      style={{ width: `${pctN}%` }}
                    />
                  </div>
                  <span className="text-[10px] tabular-nums text-muted-foreground shrink-0">
                    {mappedN}/{totalN}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}