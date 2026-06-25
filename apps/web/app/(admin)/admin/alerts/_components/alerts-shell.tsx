"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { useRouter } from "next/navigation";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { AdminBadge, ImpactText, PageHeader, type AdminBadgeTone, HeroKpi } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/layout/stat-card";
import { DonutChart } from "@/components/ui/donut-chart";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  RefreshCw,
  XCircle,
  AlertCircle,
  ShieldAlert,
  Activity,
  TrendingUp,
  ChevronRight,
  ChevronDown,
  X,
  Play,
  Wrench,
  User,
  List as ListIcon,
  Download,
  ExternalLink,
  Clock,
  Eye,
  FileText,
  RotateCcw,
  CheckSquare,
  Square,
} from "lucide-react";
import type {
  SystemAlertsResponse,
  CompetitiveAlertsResponse,
  AlertSummaryResponse,
  AlertTypeDistribution,
  AlertsAggregate,
  SystemAlertItem,
  CompetitiveAlertItem,
} from "@/lib/api/types";
import {
  getAlertActions,
  dismissAlert,
  runAdminTask,
  acknowledgeAlert,
  snoozeAlert,
  resolveAlert,
  reopenAlert,
  bulkAlertAction,
  type AlertAction,
} from "@/lib/api/admin";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { AnimatedGradientText } from "@/components/ui/magic/animated-gradient-text";

type Tab = "open" | "system" | "competitive" | "resolved";

interface Props {
  system: SystemAlertsResponse | null;
  competitive: CompetitiveAlertsResponse | null;
  summary: AlertSummaryResponse | null;
  count: number;
  byType: AlertTypeDistribution;
  aggregate: AlertsAggregate;
}

// P4: severity → AdminBadge tone (dark-theme friendly).
//   critical/urgent → red, warning → amber, info → blue, default → slate
const SEVERITY_TONE: Record<string, AdminBadgeTone> = {
  critical: "red",
  urgent: "red",
  warning: "amber",
  info: "blue",
};

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  urgent: 1,
  warning: 2,
  info: 3,
};

const COMPETITIVE_TYPE_LABEL: Record<string, string> = {
  POSITION_DROP: "Position Drop",
  GAP_WIDENING: "Gap Widening",
  KEYWORD_DOMINANCE_LOST: "Dominance Lost",
  NEW_OPPORTUNITY: "New Opportunity",
};

const SYSTEM_TYPE_LABEL: Record<string, string> = {
  strategy_freshness_blocked: "Strategy freshness blocked",
  reconciliation_mismatch: "Reconciliation mismatch",
  fatal_uncaughtException: "Fatal uncaught exception",
  learning_record_missing: "Learning record missing",
  learning_retrigger_required: "Learning retrigger required",
  strategy_action_failed: "Strategy action failed",
  import_runtime_error: "Import runtime error",
  queue_sla_human_pending: "Queue SLA: human pending",
  queue_sla_human_pending_72h: "Queue SLA: 72h pending",
  autonomous_fix_applied: "Autonomous fix applied",
};

const ALERT_IMPACT_MAP: Record<string, { text: string; severity: "critical" | "warning" | "info" }> = {
  worker_stale: { text: "Worker tidak jalan, data tidak ter-update", severity: "critical" },
  briefing_stale: { text: "Klien tidak menerima brief harian", severity: "critical" },
  data_stale: { text: "Data marketing tidak fresh untuk diagnosis", severity: "warning" },
  credential_error: { text: "API connection failed, worker cannot pull data", severity: "critical" },
  queue_sla_human_pending: { text: "Approval menumpuk, strategy execution tertunda", severity: "warning" },
  queue_sla_human_pending_72h: { text: "Approval sudah >72h, SLA terlampaui", severity: "critical" },
  reconciliation_mismatch: { text: "Selisih data antara sheet dan DB", severity: "warning" },
  fatal_uncaughtException: { text: "System error, worker mungkin crash", severity: "critical" },
  cpa_spike: { text: "CPA naik signifikan, budget terbuang", severity: "warning" },
  roas_drop: { text: "ROAS turun, profitabilitas terancam", severity: "warning" },
};
function getAlertImpact(eventType: string) {
  return ALERT_IMPACT_MAP[eventType] || null;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.replace(" ", "T") + (iso.includes("Z") ? "" : "Z"));
  if (isNaN(d.getTime())) return iso;
  const now = Date.now();
  const diff = now - d.getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 30) return `${days}d ago`;
  return d.toISOString().slice(0, 10);
}

function SeverityBadge({ severity }: { severity: string }) {
  const tone = SEVERITY_TONE[severity] || "slate";
  const Icon =
    severity === "critical" || severity === "urgent"
      ? XCircle
      : severity === "warning"
        ? AlertCircle
        : Bell;
  return (
    <AdminBadge
      label={severity}
      tone={tone}
      icon={<Icon className="w-3 h-3" />}
      className="text-xs font-semibold capitalize"
    />
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "resolved")
    return (
      <AdminBadge
        label="resolved"
        tone="emerald"
        icon={<CheckCircle2 className="w-3 h-3" />}
        className="text-xs font-semibold capitalize"
      />
    );
  if (status === "acknowledged")
    return (
      <AdminBadge
        label="acknowledged"
        tone="cyan"
        icon={<CheckCircle2 className="w-3 h-3" />}
        className="text-xs font-semibold capitalize"
      />
    );
  return (
    <AdminBadge
      label="open"
      tone="red"
      icon={<AlertCircle className="w-3 h-3" />}
      className="text-xs font-semibold capitalize"
    />
  );
}

const ACTION_ICON_MAP: Record<AlertAction["iconName"], React.ComponentType<{ className?: string }>> = {
  play: Play,
  refresh: RefreshCw,
  download: Download,
  user: User,
  list: ListIcon,
  x: X,
  wrench: Wrench,
  external: ExternalLink,
};

function CompactAlertRow({
  alert,
  actions,
  busy,
  feedback,
  selected,
  onToggleSelect,
  onAction,
  onDismiss,
  onAcknowledge,
  onSnooze,
  onResolve,
  onReopen,
}: {
  alert: SystemAlertItem;
  actions: AlertAction[];
  busy: boolean;
  feedback?: { ok: boolean; message: string };
  selected?: boolean;
  onToggleSelect?: (id: number | string) => void;
  onAction: (a: AlertAction) => void;
  onDismiss: (id: number | string) => void;
  onAcknowledge: (id: number | string) => void;
  onSnooze: (id: number | string, hours: number) => void;
  onResolve: (id: number | string) => void;
  onReopen: (id: number | string) => void;
}) {
  const isResolved = alert.status === "resolved";
  // Pure check: ISO 8601 strings sort lexicographically, and the server emits
  // them in UTC, so a string compare is safe + deterministic across renders.
  const isSnoozed =
    !!alert.snoozed_until &&
    alert.snoozed_until > new Date().toISOString();
  const isAcknowledged = !!alert.acknowledged_at;
  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b border-border/40 last:border-0 hover:bg-muted/30 transition-colors">
      {onToggleSelect && !isResolved && (
        <button
          type="button"
          onClick={() => onToggleSelect(alert.id)}
          className="mt-1 text-muted-foreground hover:text-foreground"
          title="Select for bulk action"
          aria-label="Select for bulk action"
        >
          {selected ? <CheckSquare className="w-4 h-4 text-primary" /> : <Square className="w-4 h-4" />}
        </button>
      )}
      <SeverityBadge severity={String(alert.severity)} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 mb-1 flex-wrap">
          <span className="font-semibold text-foreground">
            {SYSTEM_TYPE_LABEL[alert.event_type] || alert.event_type}
          </span>
          <span>·</span>
          <span>{alert.source}</span>
          {alert.client_id && (
            <>
              <span>·</span>
              <span className="font-mono text-xs text-slate-700 dark:text-slate-300">{alert.client_id}</span>
            </>
          )}
          {/* Lifecycle badges */}
          {isAcknowledged && !isResolved && (
            <span title={`Ack by ${alert.acknowledged_by || "admin"}: ${alert.acknowledged_note || ""}`}>
              <AdminBadge
                label="acknowledged"
                tone="cyan"
                icon={<Eye className="w-3 h-3" />}
                className="text-xs font-semibold capitalize"
              />
            </span>
          )}
          {isSnoozed && (
            <AdminBadge
              label={`snoozed until ${formatTime(alert.snoozed_until || null)}`}
              tone="slate"
              icon={<Clock className="w-3 h-3" />}
              className="text-xs font-semibold"
            />
          )}
        </div>
        <p className="text-sm text-foreground leading-snug line-clamp-2">{alert.summary}</p>
        {(() => {
          const impact = getAlertImpact(alert.event_type);
          if (!impact) return null;
          return <ImpactText severity={impact.severity}>{impact.text}</ImpactText>;
        })()}
        {isResolved && alert.resolution_note && (
          <p className="text-xs mt-1 text-slate-600 dark:text-slate-400 italic flex items-center gap-1">
            <FileText className="w-3 h-3 shrink-0" />
            <span className="line-clamp-2">{alert.resolution_note}</span>
            {alert.resolved_by && <span className="opacity-70">— {alert.resolved_by}</span>}
          </p>
        )}
        {feedback && (
          <p
            className={`text-xs mt-1 ${feedback.ok ? "text-green-500" : "text-destructive/80"}`}
          >
            {feedback.message}
          </p>
        )}
      </div>
      <div className="text-right shrink-0 flex flex-col items-end gap-1">
        <StatusBadge status={alert.status} />
        <span className="text-xs text-slate-600 dark:text-slate-400 font-medium">
          {formatTime(alert.last_seen_at || alert.detected_at)}
        </span>
        {!isResolved && (
          <div className="flex items-center gap-1 mt-1 flex-wrap justify-end">
            {/* P0-11: Acknowledge (only if not yet acknowledged) */}
            {!isAcknowledged && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs gap-1 font-semibold border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                disabled={busy}
                onClick={() => onAcknowledge(alert.id)}
                title="Acknowledge (tandai sedang ditangani)"
                aria-label="Acknowledge alert"
              >
                <Eye className="w-3 h-3" />
                <span className="hidden md:inline">Ack</span>
              </Button>
            )}
            {/* Snooze dropdown via cycle 1h / 4h / 24h */}
            <div className="flex items-center gap-0.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs font-semibold border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                disabled={busy}
                onClick={() => onSnooze(alert.id, 1)}
                title="Snooze 1 jam"
                aria-label="Snooze alert for 1 hour"
              >
                <span aria-hidden="true">1h</span>
                <span className="sr-only">Snooze 1 hour</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs font-semibold border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                disabled={busy}
                onClick={() => onSnooze(alert.id, 4)}
                title="Snooze 4 jam"
                aria-label="Snooze alert for 4 hours"
              >
                <span aria-hidden="true">4h</span>
                <span className="sr-only">Snooze 4 hours</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs font-semibold border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                disabled={busy}
                onClick={() => onSnooze(alert.id, 24)}
                title="Snooze 24 jam"
                aria-label="Snooze alert for 24 hours"
              >
                <span aria-hidden="true">24h</span>
                <span className="sr-only">Snooze 24 hours</span>
              </Button>
            </div>
            {/* Resolve with note */}
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs gap-1 font-semibold border-success/30 text-success hover:bg-success/5 hover:text-success dark:border-success dark:text-success/80 dark:hover:bg-success"
              disabled={busy}
              onClick={() => onResolve(alert.id)}
              title="Resolve (note is required)"
                aria-label="Resolve alert"
            >
              <FileText className="w-3 h-3" />
              <span className="hidden md:inline">Resolve</span>
            </Button>
            {/* Existing contextual actions (run worker / navigate) */}
            {actions.slice(0, 2).map((act) => {
              const Icon = ACTION_ICON_MAP[act.iconName] || Wrench;
              return (
                <Button
                  key={act.key}
                  size="sm"
                  variant={act.variant}
                  className="h-7 px-2 text-xs gap-1 font-semibold"
                  disabled={busy}
                  onClick={() => onAction(act)}
                  title={act.description || act.label}
                  aria-label={act.label}
                >
                  {busy ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Icon className="w-3 h-3" />
                  )}
                  <span className="hidden lg:inline">{act.label}</span>
                </Button>
              );
            })}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-slate-500 hover:text-destructive hover:bg-destructive/5 dark:text-slate-400 dark:hover:bg-destructive"
              disabled={busy}
              onClick={() => onDismiss(alert.id)}
              title="Dismiss alert"
              aria-label="Dismiss alert"
            >
              {busy ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <X className="w-3 h-3" />
              )}
            </Button>
          </div>
        )}
        {isResolved && (
          <div className="flex items-center gap-1 mt-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs gap-1 font-semibold border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
              disabled={busy}
              onClick={() => onReopen(alert.id)}
              title="Reopen (kembalikan ke open)"
                aria-label="Reopen alert"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden md:inline">Reopen</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-slate-500 hover:text-destructive hover:bg-destructive/5 dark:text-slate-400 dark:hover:bg-destructive"
              disabled={busy}
              onClick={() => onDismiss(alert.id)}
              title="Remove from list"
              aria-label="Remove from list"
            >
              {busy ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <X className="w-3 h-3" />
              )}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function CompactCompetitiveRow({ alert }: { alert: CompetitiveAlertItem }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b border-border/40 last:border-0 hover:bg-muted/30 transition-colors">
      <SeverityBadge severity={String(alert.severity)} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 text-xs text-muted-foreground mb-0.5">
          <span className="font-medium text-foreground/80">
            {COMPETITIVE_TYPE_LABEL[alert.alert_type] || alert.alert_type}
          </span>
          <span>·</span>
          <span>{alert.client_name || alert.client_id}</span>
          {alert.competitor_domain && (
            <>
              <span>·</span>
              <span className="font-mono text-xs">vs {alert.competitor_domain.replace(/^https?:\/\//, "")}</span>
            </>
          )}
        </div>
        <p className="text-sm text-foreground/90 line-clamp-1">{alert.title}</p>
        {alert.detail && (
          <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
            {alert.detail}
          </p>
        )}
      </div>
      <div className="text-right shrink-0 flex flex-col items-end gap-1">
        {alert.delta_pct != null && (
          <AdminBadge
            label={`${alert.delta_pct > 0 ? "+" : ""}${alert.delta_pct.toFixed(1)}%`}
            tone={alert.delta_pct > 0 ? "red" : "emerald"}
            className="text-xs font-mono"
          />
        )}
        <span className="text-xs text-muted-foreground">
          {formatTime(alert.created_at)}
        </span>
      </div>
    </div>
  );
}

export function AlertsShell({
  system,
  competitive,
  summary,
  count,
  byType,
  aggregate,
}: Props) {
  const router = useRouter();
  const { ok: wsOk } = useWSStatus();
  const [tab, setTab] = useState<Tab>("open");
  const [refreshing, setRefreshing] = useState(false);

  // Auto-refresh on WS notifications channel
  const onAlertEvent = useCallback(() => { router.refresh(); }, [router]);
  useWSChannel("notifications", onAlertEvent);
  const [busyAlerts, setBusyAlerts] = useState<Set<string>>(new Set());
  const [alertFeedback, setAlertFeedback] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  // P0-11: bulk selection + resolve-with-note modal
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [resolveModal, setResolveModal] = useState<{
    open: boolean;
    alertId: number | null;
    note: string;
    busy: boolean;
    error: string;
  }>({ open: false, alertId: null, note: "", busy: false, error: "" });

  // Collapsible severity groups (critical expanded by default, others collapsed)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    new Set(["warning", "info"]),
  );
  const toggleGroup = useCallback((severity: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(severity)) next.delete(severity);
      else next.add(severity);
      return next;
    });
  }, []);

  const systemAlerts = system?.alerts || [];
  const compAlerts = competitive?.alerts || [];

  const open = useMemo(
    () => systemAlerts.filter((a) => a.status === "open"),
    [systemAlerts],
  );
  const resolved = useMemo(
    () => systemAlerts.filter((a) => a.status === "resolved"),
    [systemAlerts],
  );

  // Group open by severity
  const openBySeverity = useMemo(() => {
    const map = new Map<string, SystemAlertItem[]>();
    for (const a of open) {
      const k = String(a.severity);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(a);
    }
    return Array.from(map.entries())
      .sort((a, b) => (SEVERITY_ORDER[a[0]] ?? 9) - (SEVERITY_ORDER[b[0]] ?? 9))
      .map(([severity, items]) => ({ severity, items }));
  }, [open]);

  const topTypes = useMemo(() => {
    return (byType || []).slice(0, 6);
  }, [byType]);

  const setBusy = useCallback((id: string | number, busy: boolean) => {
    setBusyAlerts((prev) => {
      const next = new Set(prev);
      const key = String(id);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const setFeedbackFor = useCallback(
    (id: string | number, ok: boolean, message: string) => {
      setAlertFeedback((prev) => ({
        ...prev,
        [String(id)]: { ok, message },
      }));
    },
    [],
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      router.refresh();
      // keep the spinner up briefly for UX
      setTimeout(() => setRefreshing(false), 600);
    } catch {
      setRefreshing(false);
    }
  }, [router]);

  const handleAlertAction = useCallback(
    async (alert: SystemAlertItem, action: AlertAction) => {
      if (action.kind === "navigate") {
        if (action.payload?.href) router.push(action.payload.href);
        return;
      }
      if (action.kind === "task") {
        const task = action.payload?.task;
        if (!task) return;
        setBusy(alert.id, true);
        setFeedbackFor(alert.id, true, `Running ${task}…`);
        try {
          const r = await runAdminTask(task);
          if (r.ok) {
            setFeedbackFor(alert.id, true, r.message || `${task} selesai`);
          } else {
            setFeedbackFor(
              alert.id,
              false,
              r.error || `${task} failed. Check skill policy.`,
            );
          }
          router.refresh();
        } catch (err) {
          setFeedbackFor(
            alert.id,
            false,
            err instanceof Error ? err.message : "unknown error",
          );
        } finally {
          setBusy(alert.id, false);
        }
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  const handleDismiss = useCallback(
    async (alertId: number | string) => {
      setBusy(alertId, true);
      setFeedbackFor(alertId, true, "Dismissing…");
      try {
        const r = await dismissAlert(alertId);
        if (r.ok) {
          setFeedbackFor(alertId, true, "Dismissed. Alert dipindah ke resolved.");
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(String(alertId));
            return next;
          });
          router.refresh();
        } else {
          setFeedbackFor(
            alertId,
            false,
            r.error || "Dismiss failed. Check permissions.",
          );
        }
      } catch (err) {
        setFeedbackFor(
          alertId,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(alertId, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  // ============== P0-11 handlers ==============
  const handleAcknowledge = useCallback(
    async (alertId: number | string) => {
      setBusy(alertId, true);
      setFeedbackFor(alertId, true, "Acknowledging…");
      try {
        const r = await acknowledgeAlert(alertId, { note: "" });
        if (r.ok) {
          setFeedbackFor(alertId, true, "Marked as acknowledged.");
          router.refresh();
        } else {
          setFeedbackFor(alertId, false, r.error || "Acknowledge failed.");
        }
      } catch (err) {
        setFeedbackFor(
          alertId,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(alertId, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  const handleSnooze = useCallback(
    async (alertId: number | string, hours: number) => {
      setBusy(alertId, true);
      setFeedbackFor(alertId, true, `Snoozing ${hours}h…`);
      try {
        const r = await snoozeAlert(alertId, hours);
        if (r.ok) {
          setFeedbackFor(
            alertId,
            true,
            `Snoozed until ${r.snoozed_until ? formatTime(r.snoozed_until) : `${hours}h`}.`,
          );
          // Snoozed alert will be filtered out, so remove from selection
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(String(alertId));
            return next;
          });
          router.refresh();
        } else {
          setFeedbackFor(alertId, false, r.error || "Snooze failed.");
        }
      } catch (err) {
        setFeedbackFor(
          alertId,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(alertId, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  const openResolveModal = useCallback((alertId: number | string) => {
    setResolveModal({
      open: true,
      alertId: typeof alertId === "number" ? alertId : Number(alertId),
      note: "",
      busy: false,
      error: "",
    });
  }, []);

  const closeResolveModal = useCallback(() => {
    setResolveModal((prev) => ({ ...prev, open: false, note: "", error: "" }));
  }, []);

  const resolveModalRef = useModalKeyboard(resolveModal.open, closeResolveModal);

  const submitResolveModal = useCallback(async () => {
    const note = resolveModal.note.trim();
    if (!note) {
          setResolveModal((prev) => ({ ...prev, error: "Note is required." }));
      return;
    }
    if (resolveModal.alertId == null) return;
    const id = resolveModal.alertId;
    setResolveModal((prev) => ({ ...prev, busy: true, error: "" }));
    setBusy(id, true);
    setFeedbackFor(id, true, "Resolving…");
    try {
      const r = await resolveAlert(id, note, { by: "admin" });
      if (r.ok) {
        setFeedbackFor(id, true, "Resolved. Note saved.");
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(String(id));
          return next;
        });
        setResolveModal({ open: false, alertId: null, note: "", busy: false, error: "" });
        router.refresh();
      } else {
        setFeedbackFor(id, false, r.error || "Resolve failed.");
        setResolveModal((prev) => ({ ...prev, busy: false, error: r.error || "Resolve failed." }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown error";
      setFeedbackFor(id, false, msg);
      setResolveModal((prev) => ({ ...prev, busy: false, error: msg }));
    } finally {
      setBusy(id, false);
    }
  }, [resolveModal, router, setBusy, setFeedbackFor]);

  const handleReopen = useCallback(
    async (alertId: number | string) => {
      setBusy(alertId, true);
      setFeedbackFor(alertId, true, "Reopening…");
      try {
        const r = await reopenAlert(alertId);
        if (r.ok) {
          setFeedbackFor(alertId, true, "Reopened. Status kembali ke open.");
          router.refresh();
        } else {
          setFeedbackFor(alertId, false, r.error || "Reopen failed.");
        }
      } catch (err) {
        setFeedbackFor(
          alertId,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(alertId, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  // Selection helpers
  const toggleSelect = useCallback((alertId: number | string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const key = String(alertId);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const visibleOpenIds = useMemo(
    () => open.map((a) => String(a.id)),
    [open],
  );
  const allSelected =
    visibleOpenIds.length > 0 &&
    visibleOpenIds.every((id) => selectedIds.has(id));

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (allSelected) return new Set();
      return new Set(visibleOpenIds);
    });
  }, [allSelected, visibleOpenIds]);

  const runBulk = useCallback(
    async (
      action: "dismiss" | "acknowledge" | "snooze" | "reopen",
      hours?: number,
    ) => {
      const ids = Array.from(selectedIds)
        .map((s) => Number(s))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (!ids.length) return;
      setBulkBusy(true);
      try {
        const items = hours
          ? ids.map((id) => ({ id, hours }))
          : ids.map((id) => ({ id }));
        const r = await bulkAlertAction(action, items, { by: "admin" });
        if (r.ok) {
          setAlertFeedback((prev) => ({
            ...prev,
            __bulk: {
              ok: true,
              message: `Bulk ${action}: ${r.succeeded}/${r.total} ok.${r.failed ? ` ${r.failed} failed.` : ""}`,
            },
          }));
          setSelectedIds(new Set());
          router.refresh();
        } else {
          setAlertFeedback((prev) => ({
            ...prev,
            __bulk: { ok: false, message: r.error || "Bulk action failed." },
          }));
        }
      } catch (err) {
        setAlertFeedback((prev) => ({
          ...prev,
          __bulk: {
            ok: false,
            message: err instanceof Error ? err.message : "unknown error",
          },
        }));
      } finally {
        setBulkBusy(false);
        setTimeout(() => {
          setAlertFeedback((prev) => {
            const { __bulk, ...rest } = prev;
            return rest;
          });
        }, 5000);
      }
    },
    [selectedIds, router],
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "Escape") {
        setSelectedIds(new Set());
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "a") {
        e.preventDefault();
        setSelectedIds(new Set(visibleOpenIds));
        return;
      }

      if (e.shiftKey && selectedIds.size > 0) {
        if (e.key === "A") { runBulk("acknowledge"); return; }
        if (e.key === "D") { runBulk("dismiss"); return; }
        if (e.key === "S") { runBulk("snooze", 4); return; }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedIds, visibleOpenIds, runBulk]);

  const alertTabs = [
    { key: "open" as Tab, label: "Open", count: open.length },
    { key: "system" as Tab, label: "System (all)", count: systemAlerts.length },
    { key: "competitive" as Tab, label: "Competitive", count: compAlerts.length },
    { key: "resolved" as Tab, label: "Resolved", count: resolved.length },
  ];

  function handleTabKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const idx = alertTabs.findIndex((t) => t.key === tab);
    let next = idx;
    if (e.key === "ArrowRight") next = (idx + 1) % alertTabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + alertTabs.length) % alertTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = alertTabs.length - 1;
    setTab(alertTabs[next].key);
    document.getElementById(`tab-${alertTabs[next].key}`)?.focus();
  }

  const statusLine = aggregate.critical > 0
    ? `🔴 ${aggregate.critical} alert kritis butuh aksi sekarang`
    : aggregate.warning > 0
      ? `🟡 ${aggregate.warning} warning perlu dicek`
      : `🟢 Semua alert aman`;

  return (
    <div className="space-y-6">
      {/* Header — premium SaaS style */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <AlertTriangle className="size-3.5" />
            <span>Alerts</span>
            <span className="text-border">/</span>
            <span>Inbox</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            <AnimatedGradientText>Alert & Peringatan</AnimatedGradientText>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
        </div>
        <div className="flex items-center gap-2">
          <AdminBadge tone={wsOk ? "emerald" : "amber"} label={wsOk ? "LIVE" : "POLLING"} icon={<RefreshCw className={cn("size-3", !wsOk && "animate-pulse")} />} />
          <Button
            onClick={handleRefresh}
            variant="outline"
            size="sm"
            className="gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI strip */}
      <BlurFade delay={0.1}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <MagicCard className="p-0">
            <div className="relative">
              <BorderBeam size={40} duration={8} colorFrom="#9E7AFF" colorTo="#FE8BBB" />
              <HeroKpi
                label="🚨 Open"
                value={<NumberTicker value={count} className="text-xl font-bold" />}
                icon={<Bell className="size-5" />}
                sub={`${systemAlerts.length} tracked`}
                hint="Semua alert"
                tone={count > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="🔴 Critical"
                value={<NumberTicker value={aggregate.critical} className="text-xl font-bold" />}
                icon={<XCircle className="size-5" />}
                sub={`${aggregate.bySeverity.find((b) => b.severity === "urgent")?.count || 0} urgent`}
                hint="Handle first"
                tone={aggregate.critical > 0 ? "bad" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="🟡 Warning"
                value={<NumberTicker value={aggregate.warning} className="text-xl font-bold" />}
                icon={<AlertCircle className="size-5" />}
                sub="Needs review"
                hint="Sedang prioritas"
                tone={aggregate.warning > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="🛡️ Competitive"
                value={<NumberTicker value={compAlerts.length} className="text-xl font-bold" />}
                icon={<ShieldAlert className="size-5" />}
                sub={`${compAlerts.filter((c) => c.severity === "urgent" || c.severity === "critical").length} urgent/critical`}
                hint="Pergerakan kompetitor"
                tone={compAlerts.length > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
        </div>
      </BlurFade>

      {/* Severity summary — single line */}
      <BlurFade delay={0.15}>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-card px-4 py-2.5">
        <span className="text-xs font-medium text-muted-foreground">Alert summary:</span>
        {aggregate.critical > 0 && (
          <AdminBadge
            label={`${aggregate.critical} critical — handle first`}
            tone="red"
            icon={<XCircle className="size-3" />}
            className="text-xs font-semibold"
          />
        )}
        {aggregate.warning > 0 && (
          <span className="flex items-center gap-1 text-xs font-semibold text-warning">
            <AlertCircle className="size-3" />
            {aggregate.warning} warning
          </span>
        )}
        {(() => {
          const infoCount = aggregate.bySeverity.find((b) => b.severity === "info")?.count ?? 0;
          return infoCount > 0 ? (
            <span className="flex items-center gap-1 text-xs font-medium text-blue-400">
              <Bell className="size-3" />
              {infoCount} info
            </span>
          ) : null;
        })()}
        {compAlerts.length > 0 && (
          <span className="flex items-center gap-1 text-xs font-medium text-violet-400">
            <ShieldAlert className="size-3" />
            {compAlerts.length} competitive
          </span>
        )}
        {aggregate.critical === 0 && aggregate.warning === 0 && (
          <span className="flex items-center gap-1 text-xs text-success">
            <CheckCircle2 className="size-3" />
            Semua clear
          </span>
        )}
        </div>
      </BlurFade>
      <BlurFade delay={0.2}>
      <WorkflowGuide
        title="Cara handle alert sistem"
        steps={[
          {
            emoji: "1",
            title: "Mulai dari tab 'Open' (default)",
            description: "Semua alert yang belum di-resolve. Yang perlu aksi lo ada di sini.",
          },
          {
            emoji: "2",
            title: "Klik alert → lihat detail + aksi",
            description: "Tiap alert punya summary, source (worker/client/system), dan last seen. Pilih action: dismiss, snooze, atau fix langsung.",
          },
          {
            emoji: "3",
            title: "Alert 'critical' = prioritas utama",
            description: "Biasanya OAuth expired, worker error, atau data stale >24h. Bisa di-bulk dismiss kalau sudah di-handle di tempat lain.",
          },
          {
            emoji: "4",
            title: "Tab 'System' vs 'Competitive'",
            description: "System = error internal. Competitive = alert dari competitor analysis. Pisah biar gak bingung.",
          },
        ]}
        tips={[
          "Bulk action: centang beberapa alert, lalu pilih 'Mark All Read' atau 'Dismiss' untuk hemat waktu.",
          "Alert 'snoozed' akan muncul lagi sesuai durasi snooze. Pakai untuk sementara kalau belum bisa handle.",
          "Resolved alert pindah ke tab 'Resolved' — bisa dicek history untuk audit.",
        ]}
      />
      </BlurFade>

      {/* Tab switcher */}
      <div role="tablist" aria-label="Alert filters" className="flex items-center gap-1 border-b border-border/60">
        {alertTabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            aria-controls={`tab-panel-${t.key}`}
            id={`tab-${t.key}`}
            onClick={() => setTab(t.key)}
            onKeyDown={handleTabKey}
            className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 ${
              tab === t.key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
            <span className="ml-2 text-xs text-muted-foreground">{t.count}</span>
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "open" && (
        <div id="tab-panel-open" role="tabpanel" aria-labelledby="tab-open" className="space-y-4">
          {/* P0-11 bulk action bar */}
          {open.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border border-border/60 bg-card">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  {allSelected ? (
                    <CheckSquare className="w-4 h-4 text-primary" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                  {allSelected ? "Deselect all" : "Select all"}
                </button>
                {selectedIds.size > 0 && (
                  <span className="text-xs font-mono text-foreground/80">
                    {selectedIds.size} selected
                  </span>
                )}
                {alertFeedback["__bulk"] && (
                  <span
                    className={`text-xs ${alertFeedback["__bulk"].ok ? "text-green-500" : "text-destructive/80"}`}
                  >
                    {alertFeedback["__bulk"].message}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                {/* Quick bulk: Ack All Warnings */}
                {open.filter((a) => String(a.severity) === "warning").length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs gap-1"
                    disabled={bulkBusy}
                    aria-label="Acknowledge all warning severity alerts"
                    onClick={() => {
                      const warningIds = open
                        .filter((a) => String(a.severity) === "warning")
                        .map((a) => a.id);
                      setSelectedIds(new Set(warningIds.map(String)));
                      setTimeout(() => runBulk("acknowledge"), 0);
                    }}
                  >
                    <Eye className="w-3 h-3" />
                    Ack All Warnings
                  </Button>
                )}
                {/* Quick bulk: Dismiss All Info */}
                {open.filter((a) => String(a.severity) === "info").length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs gap-1"
                    disabled={bulkBusy}
                    aria-label="Dismiss all info severity alerts"
                    onClick={() => {
                      const infoIds = open
                        .filter((a) => String(a.severity) === "info")
                        .map((a) => a.id);
                      setSelectedIds(new Set(infoIds.map(String)));
                      setTimeout(() => runBulk("dismiss"), 0);
                    }}
                  >
                    <X className="w-3 h-3" />
                    Dismiss All Info
                  </Button>
                )}
                {selectedIds.size > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      disabled={bulkBusy}
                      onClick={() => runBulk("acknowledge")}
                      title="Acknowledge all selected"
                      aria-label="Acknowledge all selected alerts"
                    >
                      <Eye className="w-3 h-3" />
                      Ack {selectedIds.size}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      disabled={bulkBusy}
                      onClick={() => runBulk("snooze", 4)}
                      title="Snooze 4 hours for all selected"
                      aria-label="Snooze all selected for 4 hours"
                    >
                      <Clock className="w-3 h-3" />
                      Snooze 4h
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      disabled={bulkBusy}
                      onClick={() => runBulk("dismiss")}
                      title="Dismiss all selected"
                      aria-label="Dismiss all selected alerts"
                    >
                      <X className="w-3 h-3" />
                      Dismiss {selectedIds.size}
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
          {open.length === 0 ? (
            <MagicCard>
              <CardContent className="p-8 text-center">
                <CheckCircle2 className="w-8 h-8 text-green-500 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">
                  No open alerts. Everything is healthy.
                </p>
              </CardContent>
            </MagicCard>
          ) : (
            openBySeverity.map((g) => {
              const isCollapsed = collapsedGroups.has(g.severity);
              const isCritical = g.severity === "critical" || g.severity === "urgent";
              const CardWrapper = isCritical ? MagicCard : Card;
              return (
              <CardWrapper key={g.severity} className={isCritical ? "relative" : undefined}>
                {isCritical && <BorderBeam size={60} duration={6} colorFrom="#ef4444" colorTo="#f97316" />}
                <button
                  type="button"
                  onClick={() => toggleGroup(g.severity)}
                  aria-expanded={!isCollapsed}
                  aria-controls={`severity-group-${g.severity}`}
                  className="w-full px-4 py-3 border-b border-border/40 flex items-center justify-between hover:bg-muted/30 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <ChevronDown className={cn("size-3.5 transition-transform", isCollapsed && "-rotate-90")} />
                    <SeverityBadge severity={g.severity} />
                    <span className="text-sm font-medium">
                      {g.severity === "critical"
                        ? "Critical alerts"
                        : g.severity === "warning"
                          ? "Warnings"
                          : `${g.severity} alerts`}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {g.items.length} item{g.items.length !== 1 ? "s" : ""}
                  </span>
                </button>
                {!isCollapsed && (
                <div id={`severity-list-${g.severity}`}>
                  {g.items.slice(0, 10).map((a) => (
                    <CompactAlertRow
                      key={a.id}
                      alert={a}
                      actions={getAlertActions(a)}
                      busy={busyAlerts.has(String(a.id))}
                      feedback={alertFeedback[String(a.id)]}
                      selected={selectedIds.has(String(a.id))}
                      onToggleSelect={toggleSelect}
                      onAction={(act) => handleAlertAction(a, act)}
                      onDismiss={handleDismiss}
                      onAcknowledge={handleAcknowledge}
                      onSnooze={handleSnooze}
                      onResolve={openResolveModal}
                      onReopen={handleReopen}
                    />
                  ))}
                  {g.items.length > 10 && (
                    <div className="px-4 py-2 text-xs text-muted-foreground text-center">
                      + {g.items.length - 10} more
                    </div>
                  )}
                </div>
                )}
              </CardWrapper>
              );
            })
          )}
        </div>
      )}

      {tab === "system" && (
        <Card role="tabpanel" aria-labelledby="tab-system" id="tab-panel-system">
          <div className="px-4 py-3 border-b border-border/40 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm font-medium">All system events</span>
            </div>
            <span className="text-xs text-muted-foreground">
              {systemAlerts.length} item{systemAlerts.length !== 1 ? "s" : ""}
            </span>
          </div>
          {systemAlerts.length === 0 ? (
            <CardContent className="p-8 text-center">
              <p className="text-sm text-muted-foreground">No system events recorded.</p>
            </CardContent>
          ) : (
            <div>
              {systemAlerts
                .slice()
                .sort((a, b) => {
                  const sa = SEVERITY_ORDER[String(a.severity)] ?? 9;
                  const sb = SEVERITY_ORDER[String(b.severity)] ?? 9;
                  if (sa !== sb) return sa - sb;
                  return (
                    new Date(b.last_seen_at || b.detected_at).getTime() -
                    new Date(a.last_seen_at || a.detected_at).getTime()
                  );
                })
                .map((a) => (
                  <CompactAlertRow
                    key={a.id}
                    alert={a}
                    actions={getAlertActions(a)}
                    busy={busyAlerts.has(String(a.id))}
                    feedback={alertFeedback[String(a.id)]}
                    selected={selectedIds.has(String(a.id))}
                    onToggleSelect={toggleSelect}
                    onAction={(act) => handleAlertAction(a, act)}
                    onDismiss={handleDismiss}
                    onAcknowledge={handleAcknowledge}
                    onSnooze={handleSnooze}
                    onResolve={openResolveModal}
                    onReopen={handleReopen}
                  />
                ))}
            </div>
          )}
        </Card>
      )}

      {tab === "competitive" && (
        <Card role="tabpanel" aria-labelledby="tab-competitive" id="tab-panel-competitive">
          <div className="px-4 py-3 border-b border-border/40 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm font-medium">Competitive alerts</span>
            </div>
            <span className="text-xs text-muted-foreground">
              {compAlerts.length} item{compAlerts.length !== 1 ? "s" : ""}
            </span>
          </div>
          {compAlerts.length === 0 ? (
            <CardContent className="p-8 text-center">
              <p className="text-sm text-muted-foreground">
                No competitive alerts.
              </p>
            </CardContent>
          ) : (
            <div>
              {compAlerts
                .slice()
                .sort((a, b) => {
                  const sa = SEVERITY_ORDER[String(a.severity)] ?? 9;
                  const sb = SEVERITY_ORDER[String(b.severity)] ?? 9;
                  if (sa !== sb) return sa - sb;
                  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
                })
                .map((a) => (
                  <CompactCompetitiveRow key={a.id} alert={a} />
                ))}
            </div>
          )}
        </Card>
      )}

      {tab === "resolved" && (
        <Card role="tabpanel" aria-labelledby="tab-resolved" id="tab-panel-resolved">
          <div className="px-4 py-3 border-b border-border/40 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-green-500" />
              <span className="text-sm font-medium">Resolved alerts</span>
            </div>
            <span className="text-xs text-muted-foreground">
              {resolved.length} item{resolved.length !== 1 ? "s" : ""}
            </span>
          </div>
          {resolved.length === 0 ? (
            <CardContent className="p-8 text-center">
              <p className="text-sm text-muted-foreground">No resolved alerts yet.</p>
            </CardContent>
          ) : (
            <div>
              {resolved
                .slice()
                .sort(
                  (a, b) =>
                    new Date(b.resolved_at || 0).getTime() -
                    new Date(a.resolved_at || 0).getTime(),
                )
                .map((a) => (
                  <CompactAlertRow
                    key={a.id}
                    alert={a}
                    actions={getAlertActions(a)}
                    busy={busyAlerts.has(String(a.id))}
                    feedback={alertFeedback[String(a.id)]}
                    selected={false}
                    onToggleSelect={toggleSelect}
                    onAction={(act) => handleAlertAction(a, act)}
                    onDismiss={handleDismiss}
                    onAcknowledge={handleAcknowledge}
                    onSnooze={handleSnooze}
                    onResolve={openResolveModal}
                    onReopen={handleReopen}
                  />
                ))}
            </div>
          )}
        </Card>
      )}

      {/* Alert type distribution — donut chart */}
      {topTypes.length > 0 && (
        <Card>
          <div className="px-4 py-3 border-b border-border/40 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium">Alert type distribution</span>
          </div>
          <div className="p-4 flex items-center gap-6">
            <DonutChart
              data={topTypes.map((t, i) => ({
                label: SYSTEM_TYPE_LABEL[t.alertType] || t.alertType,
                value: t.count,
                color: ["#ef4444", "#f59e0b", "#3b82f6", "#8b5cf6", "#06b6d4", "#64748b"][i % 6],
              }))}
              size={140}
              thickness={18}
              centerValue={String(count)}
              centerLabel="total"
            />
            <div className="flex-1 space-y-1.5">
              {topTypes.slice(0, 6).map((t, i) => (
                <div key={t.alertType} className="flex items-center gap-2 text-xs">
                  <span
                    className="size-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: ["#ef4444", "#f59e0b", "#3b82f6", "#8b5cf6", "#06b6d4", "#64748b"][i % 6] }}
                  />
                  <span className="flex-1 truncate text-muted-foreground">
                    {SYSTEM_TYPE_LABEL[t.alertType] || t.alertType}
                  </span>
                  <span className="font-mono tabular-nums text-foreground/80">{t.count}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      )}

      {/* Sources */}
      {aggregate.topSources.length > 0 && (
        <Card>
          <div className="px-4 py-3 border-b border-border/40 flex items-center gap-2">
            <ChevronRight className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium">Top sources</span>
          </div>
          <div className="p-4 grid grid-cols-2 md:grid-cols-5 gap-3">
            {aggregate.topSources.map((s) => (
              <div
                key={s.source}
                className="px-3 py-2 rounded-lg border border-border/60 bg-muted/30"
              >
                <div className="text-xs uppercase tracking-wider text-muted-foreground truncate">
                  {s.source}
                </div>
                <div className="text-lg font-semibold mt-0.5">{s.count}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* P0-11: Resolve-with-note modal */}
      {resolveModal.open && (
        <div
          ref={resolveModalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="resolve-dialog-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={closeResolveModal}
        >
          <div
            className="bg-card border border-border rounded-lg shadow-lg w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border/40 flex items-center gap-2">
              <FileText className="w-4 h-4 text-primary" />
              <span id="resolve-dialog-title" className="text-sm font-medium">Resolve alert #{resolveModal.alertId}</span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-muted-foreground">
                A note is required — describe how this alert was resolved
                agar tim lain paham root cause & next step.
              </p>
              <textarea
                autoFocus
                id="resolve-note"
                aria-describedby={resolveModal.error ? "resolve-note-error" : undefined}
                aria-invalid={!!resolveModal.error}
                value={resolveModal.note}
                onChange={(e) =>
                  setResolveModal((prev) => ({ ...prev, note: e.target.value, error: "" }))
                }
                rows={4}
                disabled={resolveModal.busy}
                placeholder="Contoh: Sudah di-rerun worker SEO-Writer, status: ok. Root cause: broken sitemap. Monitoring 24 jam."
                className="w-full px-3 py-2 text-sm rounded-md border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary resize-none"
              />
              {resolveModal.error && (
                <p id="resolve-note-error" className="text-[11px] text-red-400">{resolveModal.error}</p>
              )}
            </div>
            <div className="px-4 py-3 border-t border-border/40 flex items-center justify-end gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={closeResolveModal}
                disabled={resolveModal.busy}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={submitResolveModal}
                disabled={resolveModal.busy || !resolveModal.note.trim()}
                className="gap-1"
              >
                {resolveModal.busy ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3 h-3" />
                )}
                Resolve & save note
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
