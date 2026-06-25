"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Filter,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { compactNumber } from "@/lib/api/admin";
import {
  createInvoice,
  markInvoicePaid,
  cancelInvoice,
} from "@/lib/api/admin";
import { toast } from "sonner";
import {
  KpiCard,
  PageHeader,
  FilterBar,
  AdminBadge,
  RelativeTime,
  EmptyState,
} from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import type {
  Invoice,
  InvoiceStatus,
  InvoiceSummary,
} from "@/lib/api/types";

// =============================================================
// P0-21 — Invoicing Admin Shell
// Bahasa campuran Indonesia + English — jelas untuk admin manusia.
// Ringkasan tagihan client (IDR), filter, tabel, aksi lunas/cancel.
// =============================================================

// ---- Constants ------------------------------------------------------

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Terkirim",
  paid: "Lunas",
  overdue: "Jatuh Tempo",
  cancelled: "Dibatalkan",
};

const STATUS_TONE: Record<string, "emerald" | "amber" | "red" | "slate" | "blue" | "purple"> = {
  draft: "slate",
  sent: "blue",
  paid: "emerald",
  overdue: "red",
  cancelled: "purple",
};

const STATUS_OPTIONS: { value: "" | InvoiceStatus; label: string }[] = [
  { value: "", label: "Semua status" },
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Terkirim" },
  { value: "paid", label: "Lunas" },
  { value: "overdue", label: "Jatuh Tempo" },
  { value: "cancelled", label: "Dibatalkan" },
];

// ---- Local formatters (kept as utility) ----------------------------

function formatIdr(n: number | null | undefined): string {
  const v = Number(n) || 0;
  return "Rp " + compactNumber(v, "");
}

function formatDate(s: string | null | undefined): string {
  if (!s) return "—";
  try {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s;
    return d.toISOString().slice(0, 10);
  } catch {
    return s;
  }
}

// ---- Invoice row component -----------------------------------------

function InvoiceRow({
  inv,
  onMarkPaid,
  onCancel,
  busy,
}: {
  inv: Invoice;
  onMarkPaid: (id: string) => void;
  onCancel: (id: string) => void;
  busy: string | null;
}) {
  const isPaid = inv.status === "paid";
  const isCancelled = inv.status === "cancelled";
  const isBusy = busy === inv.id;

  return (
    <tr className="border-b border-slate-800 hover:bg-slate-800/30">
      <td className="py-3 px-3 align-top">
        <div className="font-mono text-xs text-slate-100">{inv.invoice_number}</div>
        <div className="text-xs text-slate-500 mt-0.5">
          Issue {formatDate(inv.issue_date)}
        </div>
      </td>
      <td className="py-3 px-3 align-top">
        <div className="text-sm font-medium text-slate-100">
          {inv.client_name || inv.client_id}
        </div>
        {inv.client_domain && (
          <div className="text-xs text-slate-500">{inv.client_domain}</div>
        )}
      </td>
      <td className="py-3 px-3 align-top text-right">
        <div className="text-sm font-semibold text-slate-100">{formatIdr(inv.amount)}</div>
        {inv.paid_amount > 0 && inv.paid_amount !== inv.amount && (
          <div className="text-xs text-success/80">Paid {formatIdr(inv.paid_amount)}</div>
        )}
      </td>
      <td className="py-3 px-3 align-top">
        <AdminBadge
          label={STATUS_LABELS[inv.status] || inv.status}
          tone={STATUS_TONE[inv.status] || "slate"}
        />
        {inv.description && (
          <div className="text-xs text-slate-500 mt-1 max-w-[180px] truncate" title={inv.description}>
            {inv.description}
          </div>
        )}
      </td>
      <td className="py-3 px-3 align-top">
        <div className="text-sm text-slate-100">{formatDate(inv.due_date)}</div>
        {inv.paid_at && (
          <div className="text-xs text-success/80">Paid {formatDate(inv.paid_at)}</div>
        )}
      </td>
      <td className="py-3 px-3 align-top text-right">
        {isPaid ? (
          <span className="inline-flex items-center gap-1 text-xs text-success/80">
            <CheckCircle2 className="h-3.5 w-3.5" /> Completed
          </span>
        ) : isCancelled ? (
          <span className="inline-flex items-center gap-1 text-xs text-purple-400">
            <XCircle className="h-3.5 w-3.5" /> Cancelled
          </span>
        ) : (
          <div className="flex gap-1.5 justify-end">
            <Button
              size="sm"
              variant="default"
              disabled={isBusy}
              onClick={() => onMarkPaid(inv.id)}
              className="h-7 px-2 text-xs bg-success hover:bg-success"
            >
              {isBusy ? "..." : "Lunas"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => onCancel(inv.id)}
              className="h-7 px-2 text-xs border-slate-700"
            >
              {isBusy ? "..." : "Cancel"}
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}

// ---- Main shell -----------------------------------------------------

export interface InvoicingShellProps {
  invoices: Invoice[];
  summary: InvoiceSummary;
  total: number;
  timestamp: string;
  initialClientId: string;
  initialStatus: string;
  initialOverdueOnly: boolean;
}

export function InvoicingShell({
  invoices,
  summary,
  total,
  timestamp,
  initialClientId,
  initialStatus,
  initialOverdueOnly,
}: InvoicingShellProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingCancel, setPendingCancel] = useState<Invoice | null>(null);
  const closeCancelDialog = useCallback(() => setPendingCancel(null), []);
  const cancelDialogRef = useModalKeyboard(!!pendingCancel, closeCancelDialog);

  // Filter state (controlled, mirrors URL searchParams)
  const [clientId, setClientId] = useState(initialClientId);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [overdueOnly, setOverdueOnly] = useState(initialOverdueOnly);
  const [clientSearch, setClientSearch] = useState("");

  // Build client list from current invoices for filter dropdown
  const clientList = useMemo(() => {
    const seen = new Map<string, string>();
    invoices.forEach((i) => {
      if (i.client_id && !seen.has(i.client_id)) {
        seen.set(i.client_id, i.client_name || i.client_id);
      }
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [invoices]);

  // Create-invoice inline form — default dates set lazily via useEffect on mount
  // (avoids Date.now()/new Date() being called during render, which the
  // react-hooks/purity rule flags as impure). The setState-in-effect rule is
  // intentionally disabled here for legitimate one-time initialization.
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    client_id: clientList[0]?.id || "",
    amount: 0,
    issue_date: "",
    due_date: "",
    description: "",
    status: "draft" as InvoiceStatus,
  });
  useEffect(() => {
    const today = new Date();
    const due = new Date(today);
    due.setDate(due.getDate() + 30);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCreateForm((prev) => ({
      ...prev,
      issue_date: prev.issue_date || today.toISOString().slice(0, 10),
      due_date: prev.due_date || due.toISOString().slice(0, 10),
    }));
  }, []);
  const [createBusy, setCreateBusy] = useState(false);

  function applyFilters() {
    const params = new URLSearchParams();
    if (clientId) params.set("client_id", clientId);
    if (statusFilter) params.set("status", statusFilter);
    if (overdueOnly) params.set("overdue_only", "1");
    const qs = params.toString();
    router.push(`/admin/invoicing${qs ? `?${qs}` : ""}`);
  }

  function resetFilters() {
    setClientId("");
    setStatusFilter("");
    setOverdueOnly(false);
    router.push("/admin/invoicing");
  }

  async function handleMarkPaid(id: string) {
    setBusyId(id);
    const res = await markInvoicePaid(id, { payment_method: "bank_transfer" });
    setBusyId(null);
    if (res) {
      toast.success(`Invoice dilunasi: ${res.invoice_number}`);
      router.refresh();
    } else {
      toast.error("Failed to mark as paid");
    }
  }

  async function handleCancel(id: string) {
    setBusyId(id);
    const res = await cancelInvoice(id);
    setBusyId(null);
    if (res) {
      toast.success(`Invoice dibatalkan: ${res.invoice_number}`);
      router.refresh();
    } else {
      toast.error("Failed to cancel invoice");
    }
  }

  async function handleCreate() {
    if (!createForm.client_id) {
      toast.error("Select a client first");
      return;
    }
    if (!createForm.amount || createForm.amount <= 0) {
      toast.error("Amount must be > 0");
      return;
    }
    if (!createForm.due_date) {
      toast.error("Set a due date");
      return;
    }
    setCreateBusy(true);
    const res = await createInvoice({
      client_id: createForm.client_id,
      amount: createForm.amount,
      issue_date: createForm.issue_date,
      due_date: createForm.due_date,
      description: createForm.description || undefined,
      status: createForm.status,
    });
    setCreateBusy(false);
    if (res) {
      toast.success(`Invoice dibuat: ${res.invoice_number}`);
      setShowCreate(false);
      setCreateForm({
        ...createForm,
        amount: 0,
        description: "",
      });
      router.refresh();
    } else {
      toast.error("Failed to create invoice");
    }
  }

  function exportCsv() {
    const header = [
      "Invoice #",
      "Client",
      "Amount (IDR)",
      "Status",
      "Issue Date",
      "Due Date",
      "Paid At",
      "Paid Amount",
      "Payment Method",
      "Description",
    ];
    const rows = invoices.map((i) => [
      i.invoice_number,
      i.client_name || i.client_id,
      i.amount,
      i.status,
      i.issue_date,
      i.due_date,
      i.paid_at || "",
      i.paid_amount,
      i.payment_method || "",
      (i.description || "").replace(/[\r\n]+/g, " "),
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Client list (filtered by search box)
  const filteredClients = useMemo(() => {
    if (!clientSearch) return clientList;
    const q = clientSearch.toLowerCase();
    return clientList.filter(
      (c) => c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)
    );
  }, [clientList, clientSearch]);

  // ---- KPI data ----
  const byStatus = summary.by_status || {};
  const paidCount = byStatus.paid || 0;
  const outstandingCount = (byStatus.draft || 0) + (byStatus.sent || 0);
  const overdueCount = summary.overdue_count || 0;

  const invStatus = overdueCount > 0
    ? `🔴 ${overdueCount} invoice overdue · perlu follow up`
    : outstandingCount > 0
      ? `🟡 ${outstandingCount} invoice belum dibayar`
      : `🟢 Semua invoice lunas · ${total} total`;

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Banknote size={14} />
            <span>Operations</span>
            <span className="text-border">/</span>
            <span>Invoicing</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Invoicing
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{invStatus}</p>
        </div>

        {/* WORKFLOW GUIDE */}
        <div className="basis-full">
          <WorkflowGuide
            title="Cara manage invoice"
            steps={[
              {
                emoji: "1",
                title: "Lihat KPI di atas (total/overdue/paid)",
                description: "Overdue = urgent follow-up. Paid = good. Total = portfolio size.",
              },
              {
                emoji: "2",
                title: "Filter by client atau status",
                description: "Pakai filter untuk fokus. Misal filter 'overdue' untuk lihat semua yang perlu follow-up.",
              },
              {
                emoji: "3",
                title: "Klik 'Export CSV' untuk accounting",
                description: "Export untuk di-import ke accounting software. Tiap bulan closing.",
              },
              {
                emoji: "4",
                title: "Mark as paid untuk sync ke finance",
                description: "Setelah client bayar, klik 'Mark Paid'. Status akan update otomatis di report.",
              },
            ]}
            tips={[
              "Invoice overdue > 30 hari = biasanya perlu escalation (call owner, bukan email).",
              "Untuk invoice recurring, set schedule di Settings (coming soon).",
              "Currency: gunakan IDR untuk client Indonesia, USD untuk international.",
            ]}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!invoices.length}
            className="gap-1.5"
          >
            <Download className="h-4 w-4" /> Export CSV
          </Button>
          <Button
            size="sm"
            onClick={() => setShowCreate((s) => !s)}
            className="gap-1.5"
          >
            <FileText className="h-4 w-4" /> {showCreate ? "Tutup Form" : "Buat Invoice"}
          </Button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Total Billing"
          value={formatIdr(summary.total_issued_idr)}
          sub={`${summary.total_invoices || 0} invoice · semua client`}
          icon={<FileText size={18} className="text-blue-300" />}
          accent="bg-blue-500/15"
        />
        <KpiCard
          label="Sudah Lunas"
          value={formatIdr(summary.total_paid_idr)}
          sub={`${paidCount} invoice lunas`}
          icon={<CheckCircle2 size={18} className="text-success/80" />}
          accent="bg-success/50/15"
        />
        <KpiCard
          label="Outstanding"
          value={formatIdr(summary.total_outstanding_idr)}
          sub={`${outstandingCount} invoice menunggu`}
          icon={<Clock size={18} className="text-warning/80" />}
          accent="bg-warning/50/15"
        />
        <KpiCard
          label="Jatuh Tempo"
          value={formatIdr(summary.total_overdue_idr)}
          sub={`${overdueCount} invoice overdue`}
          icon={<AlertTriangle size={18} className="text-destructive/80" />}
          accent="bg-destructive/50/15"
        />
      </div>

      {/* Inline create form */}
      {showCreate && (
        <Card className="border-blue-500/40">
          <CardContent className="p-4 space-y-3">
            <div className="text-sm font-semibold text-slate-100">Buat Invoice Baru</div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label htmlFor="create-inv-client" className="text-xs text-slate-400">Client</label>
                <select
                  autoFocus
                  id="create-inv-client"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
                  value={createForm.client_id}
                  onChange={(e) => setCreateForm({ ...createForm, client_id: e.target.value })}
                >
                  <option value="">Select client…</option>
                  {clientList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="create-inv-amount" className="text-xs text-slate-400">Amount (IDR)</label>
                <Input
                  id="create-inv-amount"
                  type="number"
                  value={createForm.amount || ""}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, amount: Number(e.target.value) || 0 })
                  }
                  placeholder="3500000"
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="create-inv-status" className="text-xs text-slate-400">Status</label>
                <select
                  id="create-inv-status"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
                  value={createForm.status}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, status: e.target.value as InvoiceStatus })
                  }
                >
                  {STATUS_OPTIONS.filter((o) => o.value).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="create-inv-issue" className="text-xs text-slate-400">Issue Date</label>
                <Input
                  id="create-inv-issue"
                  type="date"
                  value={createForm.issue_date}
                  onChange={(e) => setCreateForm({ ...createForm, issue_date: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="create-inv-due" className="text-xs text-slate-400">Due Date</label>
                <Input
                  id="create-inv-due"
                  type="date"
                  value={createForm.due_date}
                  onChange={(e) => setCreateForm({ ...createForm, due_date: e.target.value })}
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="create-inv-desc" className="text-xs text-slate-400">Description (opsional)</label>
                <Input
                  id="create-inv-desc"
                  type="text"
                  value={createForm.description}
                  onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
                  placeholder="Ads management Juli 2026"
                  className="mt-1"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button onClick={handleCreate} disabled={createBusy} className="gap-1.5">
                {createBusy ? "Membuat…" : "Save Invoice"}
              </Button>
              <Button variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filter bar */}
      <FilterBar>
        <div className="flex items-center gap-2 mb-2 w-full">
          <Filter className="h-4 w-4 text-slate-400" />
          <span className="text-sm font-medium text-slate-200">Filter Invoice</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 w-full">
          <div>
            <label htmlFor="filter-inv-client-search" className="text-xs text-slate-400">Client</label>
            <div className="mt-1 flex gap-1">
              <Input
                id="filter-inv-client-search"
                placeholder="Search client..."
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                className="flex-1"
              />
            </div>
            <label htmlFor="filter-inv-client" className="sr-only">Client filter</label>
            <select
              id="filter-inv-client"
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">— Semua client —</option>
              {filteredClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="filter-inv-status" className="text-xs text-slate-400">Status</label>
            <select
              id="filter-inv-status"
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-100"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value || "all"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="filter-inv-show-overdue" className="text-xs text-slate-400">Tampil</label>
            <div className="mt-1 flex items-center gap-2 h-9">
              <label className="flex items-center gap-2 text-sm cursor-pointer text-slate-200">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => setOverdueOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-800"
                />
                <span>Hanya yang overdue / jatuh tempo</span>
              </label>
            </div>
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={applyFilters} size="sm" className="gap-1.5">
              <Filter className="h-3.5 w-3.5" /> Terapkan
            </Button>
            <Button onClick={resetFilters} size="sm" variant="outline" className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </Button>
          </div>
        </div>
      </FilterBar>

      {/* Table */}
      <Card className="border-slate-800 bg-slate-900/40">
        <CardContent className="p-0">
          {invoices.length === 0 ? (
            <EmptyState
              icon={<Banknote size={32} className="text-slate-600" />}
              title="No invoices match the current filter"
              description="Try resetting the filter or creating a new invoice."
              className="border-0 bg-transparent py-12"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Invoice list</caption>
                <thead className="border-b border-slate-800 bg-slate-900/60">
                  <tr className="text-xs uppercase tracking-wide text-slate-400">
                    <th scope="col" className="text-left py-2 px-3 font-medium">Invoice #</th>
                    <th scope="col" className="text-left py-2 px-3 font-medium">Client</th>
                    <th scope="col" className="text-right py-2 px-3 font-medium">Amount</th>
                    <th scope="col" className="text-left py-2 px-3 font-medium">Status</th>
                    <th scope="col" className="text-left py-2 px-3 font-medium">Jatuh Tempo</th>
                    <th scope="col" className="text-right py-2 px-3 font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <InvoiceRow
                      key={inv.id}
                      inv={inv}
                      onMarkPaid={handleMarkPaid}
                      onCancel={(id) => {
                        const target = invoices.find((i) => i.id === id);
                        if (target) setPendingCancel(target);
                      }}
                      busy={busyId}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Footer info */}
      <div className="text-xs text-slate-500 text-center">
        Data real-time dari tabel <code>invoices</code> di agency.db · Auto-save
        setiap ada perubahan via{" "}
        <code>/api/admin/invoicing/*</code>
      </div>

      {/* Cancel confirm dialog */}
      {pendingCancel && (
        <div
          ref={cancelDialogRef}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setPendingCancel(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-full border border-rose-500/30 bg-rose-500/10 p-2">
                <AlertTriangle size={18} className="text-rose-300" />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-semibold text-slate-100">
                  Cancel invoice {pendingCancel.invoice_number}?
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  Tindakan ini tidak bisa di-undo. Invoice akan di-mark sebagai cancelled.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPendingCancel(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  const id = pendingCancel.id;
                  setPendingCancel(null);
                  await handleCancel(id);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                <XCircle size={14} className="mr-1" />
                Yes, cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
