"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  Bell,
  BellRing,
  BellOff,
  RefreshCw,
  CheckCircle2,
  Users,
  AlertTriangle,
  Database,
  Briefcase,
  FileText,
  Activity,
  HeartPulse,
  Loader2,
  Settings,
} from "lucide-react";
import {
  getNotificationPreferences,
  saveNotificationPreferences,
} from "@/lib/api/admin";
import type { NotificationPreferences } from "@/lib/api/types";

const PREF_META: Record<
  keyof NotificationPreferences,
  { label: string; desc: string; icon: React.ComponentType<{ className?: string }> }
> = {
  queue_approval: {
    label: "Approval Queue",
    desc: "Notifikasi saat ada item baru yang butuh approval",
    icon: Users,
  },
  worker_failure: {
    label: "Worker Failure",
    desc: "Notification when worker fails or silent fails",
    icon: AlertTriangle,
  },
  data_stale: {
    label: "Data Stale",
    desc: "Notifikasi saat data client tidak fresh > 24 jam",
    icon: Database,
  },
  briefing: {
    label: "Briefing",
    desc: "Notifikasi morning/evening briefing harian",
    icon: Briefcase,
  },
  report_ready: {
    label: "Report Ready",
    desc: "Notifikasi saat laporan harian/mingguan/bulanan siap",
    icon: FileText,
  },
  ads_alert: {
    label: "Ads Alert",
    desc: "Notifikasi anomali performa iklan (budget, CPA, CTR)",
    icon: Activity,
  },
  system_health: {
    label: "System Health",
    desc: "Notifikasi perubahan health score sistem",
    icon: HeartPulse,
  },
};

const KEYS = Object.keys(PREF_META) as (keyof NotificationPreferences)[];

export default function SettingsPage() {
  const [prefs, setPrefs] = useState<Partial<NotificationPreferences>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    getNotificationPreferences().then((res) => {
      if (res?.preferences) setPrefs(res.preferences);
      setLoading(false);
    });
  }, []);

  const toggle = useCallback(async (key: keyof NotificationPreferences) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setSaving(key as string);
    await saveNotificationPreferences(next);
    setSaving(null);
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  }, [prefs]);

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Settings" breadcrumbs={[{ label: "Admin", href: "/admin/dashboard" }, { label: "Settings" }]} />
        <div className="flex items-center justify-center py-20">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Settings size={14} />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Settings</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Pengaturan
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Kelola notifikasi dan preferensi sistem 🟢</p>
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara atur settings"
        steps={[
          {
            emoji: "1",
            title: "Lihat 7 kategori notifikasi",
            description: "Queue Approval, Worker Failure, Data Stale, Briefing, Report Ready, Ads Alert, System Health.",
          },
          {
            emoji: "2",
            title: "Toggle per kanal (Telegram/Email)",
            description: "Tiap kategori punya 2 kanal. Misal: 'Approval Queue' bisa via Telegram + Email, atau salah satu.",
          },
          {
            emoji: "3",
            title: "Klik 'Simpan' untuk apply",
            description: "Changes akan langsung dipakai. Backend pakai cache 5 menit, jadi effect bisa delay.",
          },
        ]}
        tips={[
          "Default setting = semua ON via Telegram. Bisa disable kanal yang kurang penting.",
          "Telegram lebih cepat dari email. Pakai email untuk report non-urgent (weekly/monthly).",
          "Worker Failure SELALU ON — ini critical alert. Jangan disable.",
        ]}
      />

      <div className="grid gap-6 md:grid-cols-[1fr,360px]">
        {/* Notification Preferences */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Bell className="size-4" />
                Preferensi Notifikasi
              </CardTitle>
              {done && (
                <span className="flex items-center gap-1 text-xs text-success">
                  <CheckCircle2 className="size-3" />
                  Tersimpan
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-1">
            {KEYS.map((key) => {
              const meta = PREF_META[key];
              const Icon = meta.icon;
              const enabled = !!prefs[key];
              const isSaving = saving === key;
              return (
                <button
                  key={key}
                  onClick={() => toggle(key)}
                  disabled={isSaving}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-60"
                >
                  <div
                    className={`flex size-9 items-center justify-center rounded-lg transition-colors ${
                      enabled
                        ? "bg-primary/15 text-primary"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {isSaving ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : enabled ? (
                      <BellRing className="size-4" />
                    ) : (
                      <BellOff className="size-4" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{meta.label}</span>
                      <span
                        className={`inline-block size-2 rounded-full ${
                          enabled ? "bg-success" : "bg-muted-foreground/30"
                        }`}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">{meta.desc}</p>
                  </div>
                </button>
              );
            })}
          </CardContent>
        </Card>

        {/* Info sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Bell className="size-4" />
                Status Notifikasi
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Kanal</span>
                <span className="font-medium">Telegram</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Kategori</span>
                <span className="font-medium">{KEYS.length} toggle</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Active</span>
                <span className="font-medium">
                  {KEYS.filter((k) => prefs[k]).length}/{KEYS.length}
                </span>
              </div>
              <div className="border-t pt-3">
                <p className="text-xs text-muted-foreground">
                  Notifikasi dikirim melalui <strong>Telegram</strong> ke owner chat ID yang terdaftar.
                  Changes auto-saved when toggle is clicked.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <RefreshCw className="size-4" />
                Sinkronisasi
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="text-xs text-muted-foreground">
                Preferensi notifikasi disimpan di database dan berlaku lintas sesi.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLoading(true);
                  getNotificationPreferences().then((res) => {
                    if (res?.preferences) setPrefs(res.preferences);
                    setLoading(false);
                  });
                }}
              >
                <RefreshCw className="mr-1 size-3" />
                Muat Ulang
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
