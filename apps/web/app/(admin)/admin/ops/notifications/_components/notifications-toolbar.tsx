"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCircle2, Send, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminBadge } from "@/components/admin/admin-badge";
import { AdminTable } from "@/components/admin/admin-table";
import { EmptyState } from "@/components/admin/empty-state";
import { RelativeTime } from "@/components/admin/relative-time";
import {
  markNotificationRead,
  markAllNotificationsRead,
  sendCustomNotification,
  getPendingNotifications,
} from "@/lib/api/admin";

type NotificationItem = {
  id: string;
  channel: string;
  recipient: string;
  subject?: string;
  body?: string;
  status: string;
  created_at: string;
  read_at?: string | null;
};

export interface NotificationsToolbarProps {
  alerts: any[];
}

export function NotificationsToolbar({ alerts }: NotificationsToolbarProps) {
  const router = useRouter();
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [formData, setFormData] = useState({
    channel: "telegram",
    recipient: "",
    subject: "",
    body: "",
    priority: "normal",
  });
  const [activeTab, setActiveTab] = useState<"all" | "pending">("all");
  const [pendingNotifs, setPendingNotifs] = useState<NotificationItem[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);

  const fetchPending = useCallback(async () => {
    setLoadingPending(true);
    try {
      const res = await getPendingNotifications();
      const list = Array.isArray(res) ? res : (res as any)?.notifications ?? [];
      setPendingNotifs(list);
    } catch (e) {
      console.error("Failed to fetch pending:", e);
      setPendingNotifs([]);
    } finally {
      setLoadingPending(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "pending") {
      fetchPending();
    }
  }, [activeTab, fetchPending]);

  const handleMarkAllRead = useCallback(async () => {
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      router.refresh();
    } catch (e) {
      console.error("Failed to mark all read:", e);
    } finally {
      setMarkingAll(false);
    }
  }, [router]);

  const handleMarkRead = useCallback(
    async (id: string) => {
      try {
        await markNotificationRead(id);
        router.refresh();
      } catch (e) {
        console.error("Failed to mark read:", e);
      }
    },
    [router]
  );

  const handleSendCustom = useCallback(async () => {
    if (!formData.recipient || !formData.body) return;
    setSending(true);
    try {
      await sendCustomNotification(formData);
      setSendDialogOpen(false);
      setFormData({ channel: "telegram", recipient: "", subject: "", body: "", priority: "normal" });
      router.refresh();
    } catch (e) {
      console.error("Failed to send:", e);
    } finally {
      setSending(false);
    }
  }, [formData, router]);

  const alertRows: React.ReactNode[][] = alerts.map((a: any) => [
    <span key="t" className="text-sm truncate max-w-[250px]">{a.summary ?? a.event_type ?? "—"}</span>,
    <AdminBadge
      key="s"
      tone={a.severity === "critical" ? "red" : a.severity === "warning" ? "amber" : a.severity === "info" ? "blue" : "slate"}
      label={a.severity ?? "info"}
    />,
    <span key="src" className="text-xs text-muted-foreground">{a.source ?? "—"}</span>,
    <span key="d" className="text-xs text-muted-foreground"><RelativeTime iso={a.detected_at} /></span>,
    !a.read_at ? (
      <Button key="action" size="sm" variant="ghost" onClick={() => handleMarkRead(a.id)} className="h-7 text-xs">
        <CheckCircle2 className="size-3 mr-1" />
        Mark Read
      </Button>
    ) : (
      <Badge key="read" variant="secondary" className="text-xs">Read</Badge>
    ),
  ]);

  const pendingRows: React.ReactNode[][] = pendingNotifs.map((n) => [
    <span key="c" className="text-xs">{n.channel}</span>,
    <span key="r" className="text-xs truncate max-w-[200px]">{n.recipient}</span>,
    <span key="s" className="text-xs text-muted-foreground">{n.subject ?? "—"}</span>,
    <span key="d" className="text-xs text-muted-foreground"><RelativeTime iso={n.created_at} /></span>,
    <AdminBadge key="st" tone={n.status === "pending" ? "amber" : "slate"} label={n.status} />,
  ]);

  return (
    <>
      <div className="flex items-center justify-between gap-2 mb-4">
        <div role="tablist" aria-label="Notification filters" className="flex items-center gap-1 border-b overflow-x-auto">
          <button
            role="tab"
            aria-selected={activeTab === "all"}
            aria-controls={`notif-tabpanel-${activeTab}`}
            id="notif-tab-all"
            onClick={() => setActiveTab("all")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") { e.preventDefault(); setActiveTab("pending"); }
            }}
            className={`px-3 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === "all"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            All Alerts
            <Badge variant="secondary" className="ml-2 text-xs">{alerts.length}</Badge>
          </button>
          <button
            role="tab"
            aria-selected={activeTab === "pending"}
            aria-controls={`notif-tabpanel-${activeTab}`}
            id="notif-tab-pending"
            onClick={() => setActiveTab("pending")}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") { e.preventDefault(); setActiveTab("all"); }
            }}
            className={`px-3 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === "pending"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            Pending
            <Badge variant="secondary" className="ml-2 text-xs">{pendingNotifs.length}</Badge>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button size="sm" variant="outline" onClick={handleMarkAllRead} disabled={markingAll}>
            <CheckCircle2 className="size-3.5 mr-1" />
            Mark All Read
          </Button>
          <Button size="sm" variant="default" onClick={() => setSendDialogOpen(true)}>
            <Send className="size-3.5 mr-1" />
            Send Custom
          </Button>
        </div>
      </div>

      {activeTab === "all" && (
        <Card role="tabpanel" aria-labelledby="notif-tab-all" id="notif-tabpanel-all">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Bell className="size-4" />
              Recent Alerts
            </CardTitle>
          </CardHeader>
          <CardContent>
            {alertRows.length === 0 ? (
              <EmptyState
                icon={<Bell className="size-10" />}
                title="No active alerts"
                description="Semua sistem dalam keadaan baik."
              />
            ) : (
              <div className="overflow-x-auto">
                <AdminTable
                  headers={["Message", "Severity", "Source", "Date", "Action"]}
                  rows={alertRows}
                  searchKeys={[0, 2]}
                  pageSize={10}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === "pending" && (
        <Card role="tabpanel" aria-labelledby="notif-tab-pending" id="notif-tabpanel-pending">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Send className="size-4" />
              Pending Notifications
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loadingPending ? (
              <p className="text-sm text-muted-foreground text-center py-6">Loading...</p>
            ) : pendingRows.length === 0 ? (
              <EmptyState
                icon={<Send className="size-10" />}
                title="No pending notifications"
                description="All notifications have been processed."
              />
            ) : (
              <div className="overflow-x-auto">
                <AdminTable
                  headers={["Channel", "Recipient", "Subject", "Date", "Status"]}
                  rows={pendingRows}
                  searchKeys={[1, 2]}
                  pageSize={10}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={sendDialogOpen} onOpenChange={setSendDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send Custom Notification</DialogTitle>
            <DialogDescription>
              Send a custom notification to a specific recipient.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Channel</label>
              <select
                value={formData.channel}
                onChange={(e) => setFormData({ ...formData, channel: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              >
                <option value="telegram">Telegram</option>
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Recipient</label>
              <Input
                value={formData.recipient}
                onChange={(e) => setFormData({ ...formData, recipient: e.target.value })}
                placeholder="Chat ID or email"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Subject (optional)</label>
              <Input
                value={formData.subject}
                onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                placeholder="Notification subject"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Body</label>
              <textarea
                value={formData.body}
                onChange={(e) => setFormData({ ...formData, body: e.target.value })}
                placeholder="Notification message..."
                rows={4}
                className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Priority</label>
              <select
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSendCustom} disabled={sending || !formData.recipient || !formData.body}>
              {sending ? "Sending..." : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
