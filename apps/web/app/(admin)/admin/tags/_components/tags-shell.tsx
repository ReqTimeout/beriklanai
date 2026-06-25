"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tag as TagIcon,
  Tags as TagsIcon,
  Layers,
  Plus,
  Edit,
  Save,
  X,
  Link as LinkIcon,
  Unlink,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  KpiCard,
  PageHeader,
  FilterBar,
  AdminBadge,
  RelativeTime,
  EmptyState,
  ErrorState,
} from "@/components/admin";
import {
  createTag,
  updateTag,
  deleteTag,
  assignTag,
  unassignTag,
  getTagDetail,
} from "@/lib/api/admin";
import type {
  TagCategory,
  TagTargetType,
  TagWithBreakdown,
  TagAssignment,
} from "@/lib/api/types";

// =============================================================
// P0-23 — Tags Admin Shell
// Bahasa campuran Indonesia + English — jelas untuk admin manusia.
// Daftar tag (priority/status/segment/custom) + assignment ke target.
// =============================================================

// ---- Constants -----------------------------------------------------

// ---- Local category/target label maps (used by AdminBadge tone lookup) ----

const CATEGORY_LABELS: Record<string, string> = {
  priority: "Prioritas",
  status: "Status",
  segment: "Segment",
  custom: "Custom",
};

const TARGET_LABELS: Record<string, string> = {
  client: "Client",
  invoice: "Invoice",
  keyword: "Keyword",
  campaign: "Campaign",
};

const CATEGORY_TONE: Record<string, "amber" | "emerald" | "blue" | "slate"> = {
  priority: "amber",
  status: "emerald",
  segment: "blue",
  custom: "slate",
};

const TARGET_TONE: Record<string, "violet" | "rose" | "cyan" | "amber"> = {
  client: "violet",
  invoice: "rose",
  keyword: "cyan",
  campaign: "amber",
};

const CATEGORY_OPTIONS: { value: "" | TagCategory; label: string }[] = [
  { value: "", label: "Semua kategori" },
  { value: "priority", label: "Prioritas" },
  { value: "status", label: "Status" },
  { value: "segment", label: "Segment" },
  { value: "custom", label: "Custom" },
];

const TARGET_TYPE_OPTIONS: { value: "" | TagTargetType; label: string }[] = [
  { value: "", label: "Semua target" },
  { value: "client", label: "Client" },
  { value: "invoice", label: "Invoice" },
  { value: "keyword", label: "Keyword" },
  { value: "campaign", label: "Campaign" },
];

// ---- Types ---------------------------------------------------------

interface AvailableClient {
  client_id: string;
  nama: string;
  domain?: string | null;
}

interface TagsShellProps {
  tags: TagWithBreakdown[];
  total: number;
  filters: {
    categories: TagCategory[];
    target_types: TagTargetType[];
    applied: { category: TagCategory | null; target_type: TagTargetType | null };
  };
  initialCategory: string;
  initialTargetType: string;
  availableClients: AvailableClient[];
}

interface ExpandedTag extends TagWithBreakdown {
  assignments: TagAssignment[];
  expandedLoading?: boolean;
}

// ---- Modals --------------------------------------------------------

function CreateTagModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (tag: TagWithBreakdown) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#64748b");
  const [category, setCategory] = useState<TagCategory>("custom");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName("");
      setColor("#64748b");
      setCategory("custom");
      setDescription("");
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  if (!open) return null;

  const modalRef = useModalKeyboard(open, onClose);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Tag name is required");
      return;
    }
    setSubmitting(true);
    const res = await createTag({
      name: name.trim(),
      color,
      category,
      description: description.trim() || undefined,
    });
    setSubmitting(false);
    if (!res?.ok || !res.tag) {
      const msg = res?.message || res?.error || "Failed to create tag";
      setError(msg);
      toast.error(msg);
      return;
    }
    const createdTag = res.tag;
    onCreated({
      ...createdTag,
      breakdown: createdTag.breakdown || {},
    });
    toast.success(`Tag "${createdTag.name}" berhasil dibuat`);
    onClose();
  }

  return (
    <div ref={modalRef} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Add New Tag</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="create-tag-name" className="mb-1 block text-xs text-slate-400">Nama Tag</label>
            <Input
              autoFocus
              id="create-tag-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. VIP / Active / Hospitality"
              maxLength={64}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="create-tag-color" className="mb-1 block text-xs text-slate-400">Warna</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                id="create-tag-color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-10 w-12 cursor-pointer rounded border border-slate-700 bg-slate-800"
              />
              <Input
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="#64748b"
                className="flex-1"
              />
            </div>
          </div>
          <div>
            <label htmlFor="create-tag-category" className="mb-1 block text-xs text-slate-400">Kategori</label>
            <select
              id="create-tag-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as TagCategory)}
              className="h-10 w-full rounded-md border border-slate-700 bg-slate-800 px-3 text-sm text-slate-100"
            >
              <option value="priority">Prioritas</option>
              <option value="status">Status</option>
              <option value="segment">Segment</option>
              <option value="custom">Custom</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="create-tag-desc" className="mb-1 block text-xs text-slate-400">Deskripsi (opsional)</label>
          <textarea
            id="create-tag-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Penjelasan singkat tentang tag ini"
            rows={2}
            className="w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
        </div>
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Saving..." : "Save Tag"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditTagModal({
  open,
  tag,
  onClose,
  onSaved,
}: {
  open: boolean;
  tag: TagWithBreakdown | null;
  onClose: () => void;
  onSaved: (tag: TagWithBreakdown) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#64748b");
  const [category, setCategory] = useState<TagCategory>("custom");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && tag) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(tag.name);
      setColor(tag.color);
      setCategory(tag.category);
      setDescription(tag.description || "");
      setError(null);
      setSubmitting(false);
    }
  }, [open, tag]);

  if (!open || !tag) return null;

  const editModalRef = useModalKeyboard(open, onClose);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!tag) return;
    setError(null);
    if (!name.trim()) {
      setError("Tag name is required");
      return;
    }
    setSubmitting(true);
    const res = await updateTag(tag.id, {
      name: name.trim(),
      color,
      category,
      description: description.trim() || undefined,
    });
    setSubmitting(false);
    if (!res?.ok || !res.tag) {
      const msg = res?.message || res?.error || "Failed to update tag";
      setError(msg);
      toast.error(msg);
      return;
    }
    const updatedTag = res.tag;
    onSaved({ ...updatedTag, breakdown: updatedTag.breakdown || {} });
    toast.success(`Tag "${updatedTag.name}" diperbarui`);
    onClose();
  }

  return (
    <div ref={editModalRef} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Edit Tag</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="edit-tag-name" className="mb-1 block text-xs text-slate-400">Nama Tag</label>
            <Input id="edit-tag-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-tag-color" className="mb-1 block text-xs text-slate-400">Warna</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  id="edit-tag-color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-10 w-12 cursor-pointer rounded border border-slate-700 bg-slate-800"
                />
                <Input value={color} onChange={(e) => setColor(e.target.value)} className="flex-1" />
              </div>
            </div>
            <div>
              <label htmlFor="edit-tag-category" className="mb-1 block text-xs text-slate-400">Kategori</label>
              <select
                id="edit-tag-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TagCategory)}
                className="h-10 w-full rounded-md border border-slate-700 bg-slate-800 px-3 text-sm text-slate-100"
              >
                <option value="priority">Prioritas</option>
                <option value="status">Status</option>
                <option value="segment">Segment</option>
                <option value="custom">Custom</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="edit-tag-desc" className="mb-1 block text-xs text-slate-400">Deskripsi (opsional)</label>
            <textarea
              id="edit-tag-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <Save size={14} className="mr-1" />
              {submitting ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---- Inline forms --------------------------------------------------

function AssignForm({
  tagId,
  availableClients,
  onAssigned,
}: {
  tagId: string;
  availableClients: AvailableClient[];
  onAssigned: () => void;
}) {
  const [targetType, setTargetType] = useState<TagTargetType>("client");
  const [targetId, setTargetId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!targetId.trim()) {
      setError("Select a target");
      return;
    }
    setSubmitting(true);
    const res = await assignTag(tagId, {
      target_type: targetType,
      target_id: targetId.trim(),
      assigned_by: "admin",
    });
    setSubmitting(false);
    if (!res?.ok) {
      const msg = `Failed to assign tag to ${targetType}`;
      setError(msg);
      toast.error(msg);
      return;
    }
    setTargetId("");
    toast.success("Assignment berhasil dibuat");
    onAssigned();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2 rounded-md border border-slate-800 bg-slate-900/40 p-2">
      <div>
        <label className="mb-1 block text-xs uppercase text-slate-500">Tipe Target</label>
        <select
          value={targetType}
          onChange={(e) => {
            setTargetType(e.target.value as TagTargetType);
            setTargetId("");
          }}
          className="h-8 rounded-md border border-slate-700 bg-slate-800 px-2 text-xs text-slate-100"
        >
          <option value="client">Client</option>
          <option value="invoice">Invoice</option>
          <option value="keyword">Keyword</option>
          <option value="campaign">Campaign</option>
        </select>
      </div>
      <div className="min-w-[180px] flex-1">
        <label className="mb-1 block text-xs uppercase text-slate-500">Target</label>
        {targetType === "client" ? (
          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="h-8 w-full rounded-md border border-slate-700 bg-slate-800 px-2 text-xs text-slate-100"
          >
            <option value="">— Select client —</option>
            {availableClients.map((c) => (
              <option key={c.client_id} value={c.client_id}>
                {c.nama}
              </option>
            ))}
          </select>
        ) : (
          <Input
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            placeholder={`${targetType}_id`}
            className="h-8 text-xs"
          />
        )}
      </div>
      <Button type="submit" size="sm" disabled={submitting}>
        <LinkIcon size={12} className="mr-1" />
        {submitting ? "…" : "Assign"}
      </Button>
      {error && <div className="basis-full text-xs text-rose-300">{error}</div>}
    </form>
  );
}

// ---- Main Shell ----------------------------------------------------

export function TagsShell({
  tags: initialTags,
  total: initialTotal,
  initialCategory,
  initialTargetType,
  availableClients,
}: TagsShellProps) {
  const [tags, setTags] = useState<TagWithBreakdown[]>(initialTags);
  const [total, setTotal] = useState(initialTotal);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>(initialCategory);
  const [targetFilter, setTargetFilter] = useState<string>(initialTargetType);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<TagWithBreakdown | null>(null);
  const [expanded, setExpanded] = useState<Record<string, ExpandedTag>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TagWithBreakdown | null>(null);

  const closeDeleteDialog = useCallback(() => setPendingDelete(null), []);
  const deleteDialogRef = useModalKeyboard(!!pendingDelete, closeDeleteDialog);

  // ---- Derived state ----

  const summary = useMemo(() => {
    const totalUsage = tags.reduce((acc, t) => acc + (t.usage_count || 0), 0);
    const categoriesUsed = new Set(tags.map((t) => t.category)).size;
    const withAssignments = tags.filter((t) => t.usage_count > 0).length;
    return {
      totalTags: tags.length,
      totalUsage,
      categoriesUsed,
      withAssignments,
    };
  }, [tags]);

  const filteredTags = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description || "").toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
    );
  }, [tags, search]);

  // ---- Mutations ----

  function applyCreated(tag: TagWithBreakdown) {
    setTags((prev) => [tag, ...prev]);
    setTotal((p) => p + 1);
  }

  function applyUpdated(tag: TagWithBreakdown) {
    setTags((prev) => prev.map((t) => (t.id === tag.id ? tag : t)));
    if (expanded[tag.id]) {
      setExpanded((prev) => ({
        ...prev,
        [tag.id]: { ...prev[tag.id], ...tag },
      }));
    }
  }

  async function handleExpand(tag: TagWithBreakdown) {
    if (expanded[tag.id]) {
      // Collapse
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[tag.id];
        return next;
      });
      return;
    }
    setLoadingId(tag.id);
    setPageError(null);
    const detail = await getTagDetail(tag.id, { limit: 50, offset: 0 });
    setLoadingId(null);
    if (!detail?.ok) {
      setPageError("Failed to load tag details");
      return;
    }
    setExpanded((prev) => ({
      ...prev,
      [tag.id]: {
        ...tag,
        breakdown: detail.tag.breakdown || {},
        assignments: detail.tag.assignments.items,
      },
    }));
  }

  async function handleDelete(tag: TagWithBreakdown) {
    setPageError(null);
    const res = await deleteTag(tag.id);
    if (!res?.ok) {
      const msg = `Failed to delete tag: ${res?.error || "unknown"}`;
      setPageError(msg);
      toast.error(msg);
      return;
    }
    setTags((prev) => prev.filter((t) => t.id !== tag.id));
    setTotal((p) => Math.max(0, p - 1));
    setExpanded((prev) => {
      const next = { ...prev };
      delete next[tag.id];
      return next;
    });
    toast.success(`Tag "${tag.name}" dihapus`);
  }

  async function handleUnassign(tagId: string, assignmentId: string) {
    setPageError(null);
    const res = await unassignTag(tagId, assignmentId);
    if (!res?.ok) {
      const msg = "Failed to unassign";
      setPageError(msg);
      toast.error(msg);
      return;
    }
    // Refresh expanded detail
    const detail = await getTagDetail(tagId, { limit: 50, offset: 0 });
    if (detail?.ok) {
      setExpanded((prev) => ({
        ...prev,
        [tagId]: {
          ...prev[tagId],
          usage_count: detail.tag.usage_count,
          breakdown: detail.tag.breakdown || {},
          assignments: detail.tag.assignments.items,
        },
      }));
      // Also update list view count
      setTags((prev) => prev.map((t) => (t.id === tagId ? { ...t, usage_count: detail.tag.usage_count, breakdown: detail.tag.breakdown || {} } : t)));
    }
    toast.success("Assignment dihapus");
  }

  async function refreshTag(tagId: string) {
    const detail = await getTagDetail(tagId, { limit: 50, offset: 0 });
    if (detail?.ok) {
      setExpanded((prev) => ({
        ...prev,
        [tagId]: {
          ...prev[tagId],
          usage_count: detail.tag.usage_count,
          breakdown: detail.tag.breakdown || {},
          assignments: detail.tag.assignments.items,
        },
      }));
      setTags((prev) => prev.map((t) => (t.id === tagId ? { ...t, usage_count: detail.tag.usage_count, breakdown: detail.tag.breakdown || {} } : t)));
    }
  }

  // ---- Render ----

  const tagsStatus = (summary.totalTags ?? 0) > 0
    ? `🟢 ${summary.totalTags} tags · ${summary.totalUsage} total usage`
    : `Belum ada tag. Buat yuk!`;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <TagsIcon size={14} />
            <span>Operations</span>
            <span className="text-border">/</span>
            <span>Tags</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Tag Management
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{tagsStatus}</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus size={16} className="mr-1" />
          Add Tag
        </Button>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Tag Management"
        steps={[
          {
            emoji: "1",
            title: "Lihat KPI: total tags, assignments",
            description: "Total tag kategori, berapa yang di-assign ke client. Tag tanpa assignment = useless.",
          },
          {
            emoji: "2",
            title: "Klik 'Add Tag' untuk create baru",
            description: "Pilih kategori (priority/status/niche), nama, warna. Tag yang jelas = lebih mudah di-filter.",
          },
          {
            emoji: "3",
            title: "Assign tag ke client",
            description: "Klik tag → 'Assign to Client' → pilih client. Atau dari Client Detail, assign tag langsung.",
          },
          {
            emoji: "4",
            title: "Filter by tag di Clients page",
            description: "Setelah ada assignment, filter di Clients page: 'Show only VIP clients', dll.",
          },
        ]}
        tips={[
          "Tag kategori umum: Priority (high/med/low), Status (active/paused), Niche (property/tourism).",
          "Jangan terlalu banyak kategori. Maks 5-7 kategori agar manageable.",
          "Hapus tag yang tidak dipakai. Mencegah clutter.",
        ]}
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard
          label="Total Tags"
          value={summary.totalTags}
          icon={<TagIcon size={18} className="text-cyan-300" />}
          accent="bg-cyan-500/15"
        />
        <KpiCard
          label="Total Usage"
          value={summary.totalUsage}
          icon={<LinkIcon size={18} className="text-success/80" />}
          accent="bg-success/50/15"
        />
        <KpiCard
          label="Active Tags"
          value={summary.withAssignments}
          icon={<CheckCircle2 size={18} className="text-warning/80" />}
          accent="bg-warning/50/15"
        />
        <KpiCard
          label="Kategori"
          value={summary.categoriesUsed}
          icon={<Layers size={18} className="text-violet-300" />}
          accent="bg-violet-500/15"
        />
      </div>

      {/* Filter bar */}
      <FilterBar>
        <div className="relative flex-1">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tags by name / description / category…"
            className="h-9 pl-3 text-sm"
          />
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor="filter-tag-category" className="mb-1 block text-[10px] uppercase text-slate-500">Kategori</label>
          <select
            id="filter-tag-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 w-full rounded-md border border-slate-700 bg-slate-800 px-2 text-sm text-slate-100"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor="filter-tag-target" className="mb-1 block text-[10px] uppercase text-slate-500">Tipe Target</label>
          <select
            id="filter-tag-target"
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value)}
            className="h-9 w-full rounded-md border border-slate-700 bg-slate-800 px-2 text-sm text-slate-100"
          >
            {TARGET_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="text-xs text-slate-500">
          Total: <span className="font-semibold text-slate-200">{total}</span>
        </div>
      </FilterBar>

      {pageError && (
        <ErrorState
          title="Terjadi kesalahan"
          message={pageError}
          onRetry={() => setPageError(null)}
        />
      )}

      {/* Tag list */}
      {filteredTags.length === 0 ? (
        <EmptyState
          icon={<TagsIcon size={32} className="text-slate-600" />}
          title={
            search || categoryFilter || targetFilter
              ? "No tags match the current filter."
              : "No tags yet"
          }
          description={
            search || categoryFilter || targetFilter
              ? "Try resetting the filter or searching with different keywords."
              : 'Click "Add Tag" to create the first tag.'
          }
          action={
            !search && !categoryFilter && !targetFilter ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus size={14} className="mr-1" />
                Add Tag
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredTags.map((tag) => {
            const isExpanded = !!expanded[tag.id];
            const exp = expanded[tag.id];
            return (
              <Card key={tag.id} className="border-slate-800 bg-slate-900/60">
                <CardContent className="space-y-3 p-4">
                  {/* Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <span
                        className="mt-1 inline-block h-3 w-3 rounded-full border border-slate-700"
                        style={{ backgroundColor: tag.color }}
                        aria-hidden
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-base font-semibold text-slate-100">{tag.name}</span>
                          <AdminBadge
                            label={CATEGORY_LABELS[tag.category] || tag.category}
                            tone={CATEGORY_TONE[tag.category] || "slate"}
                          />
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          ID: <code className="text-slate-400">{tag.id}</code>
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <button
                        onClick={() => setEditingTag(tag)}
                        className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                        aria-label="Edit tag"
                        title="Edit"
                      >
                        <Edit size={14} />
                      </button>
                      <button
                        onClick={() => setPendingDelete(tag)}
                        className="rounded-md border border-rose-700/50 bg-rose-900/20 p-1.5 text-rose-300 hover:bg-rose-900/40"
                        aria-label="Delete tag"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Description */}
                  {tag.description && (
                    <p className="text-xs text-slate-400">{tag.description}</p>
                  )}

                  {/* Usage summary */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-500">Dipakai:</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-200">
                      {tag.usage_count}x
                    </span>
                    {Object.entries(tag.breakdown || {}).map(([type, count]) => (
                      <span key={type} className="inline-flex items-center gap-1">
                        <AdminBadge
                          label={TARGET_LABELS[type] || type}
                          tone={TARGET_TONE[type] || "amber"}
                        />
                        <span className="text-xs text-slate-400">{count}</span>
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Dibuat: <RelativeTime iso={tag.created_at} /></span>
                    <span>Update: <RelativeTime iso={tag.updated_at} /></span>
                  </div>

                  {/* Expand toggle */}
                  <button
                    onClick={() => handleExpand(tag)}
                    disabled={loadingId === tag.id}
                    className="w-full rounded-md border border-slate-700 bg-slate-800/50 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                  >
                    {loadingId === tag.id
                      ? "Loading…"
                      : isExpanded
                      ? "Sembunyikan assignment"
                      : `Lihat ${tag.usage_count} assignment`}
                  </button>

                  {/* Expanded: assignments + assign form */}
                  {isExpanded && exp && (
                    <div className="space-y-3 border-t border-slate-800 pt-3">
                      <AssignForm
                        tagId={tag.id}
                        availableClients={availableClients}
                        onAssigned={() => refreshTag(tag.id)}
                      />

                      {exp.assignments.length === 0 ? (
                        <p className="rounded-md border border-dashed border-slate-800 bg-slate-900/30 p-3 text-center text-xs text-slate-500">
                          No assignments yet. Use the form above to assign to client/invoice/keyword/campaign.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {exp.assignments.map((a) => (
                            <li
                              key={a.id}
                              className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/40 px-2 py-1.5"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <AdminBadge
                                  label={TARGET_LABELS[a.target_type] || a.target_type}
                                  tone={TARGET_TONE[a.target_type] || "amber"}
                                />
                                <span className="truncate text-xs text-slate-200">
                                  {a.target_label || a.target_id}
                                </span>
                                <code className="truncate text-xs text-slate-500">({a.target_id})</code>
                              </div>
                              <div className="flex items-center gap-2 text-xs text-slate-500">
                                <span>by {a.assigned_by || "system"}</span>
                                <RelativeTime iso={a.assigned_at} />
                                <button
                                  onClick={() => handleUnassign(tag.id, a.id)}
                                  className="rounded p-1 text-rose-300 hover:bg-rose-900/30"
                                  aria-label="Unassign"
                                  title="Unassign"
                                >
                                  <Unlink size={12} />
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <CreateTagModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={applyCreated}
      />
      <EditTagModal
        open={editingTag !== null}
        tag={editingTag}
        onClose={() => setEditingTag(null)}
        onSaved={applyUpdated}
      />
      {pendingDelete && (
        <div
          ref={deleteDialogRef}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setPendingDelete(null)}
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
                  Delete tag &quot;{pendingDelete.name}&quot;?
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  {pendingDelete.usage_count > 0
                    ? `Akan menghapus ${pendingDelete.usage_count} assignment. Tindakan ini tidak bisa dibatalkan.`
                    : "Tindakan ini tidak bisa dibatalkan."}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  const tag = pendingDelete;
                  setPendingDelete(null);
                  await handleDelete(tag);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                <Trash2 size={14} className="mr-1" />
                Delete Tag
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}