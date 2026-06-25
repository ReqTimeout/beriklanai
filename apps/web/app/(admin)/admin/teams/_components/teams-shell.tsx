"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Briefcase,
  CheckCircle2,
  Users,
  Building2,
  Plus,
  Edit,
  Save,
  X,
  UserPlus,
  UserMinus,
  Link as LinkIcon,
  Unlink,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import {
  KpiCard,
  PageHeader,
  FilterBar,
  AdminBadge,
  RelativeTime,
  EmptyState,
  ErrorState,
  SearchInput,
} from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  createTeam,
  updateTeam,
  addTeamMember,
  removeTeamMember,
  assignClientToTeam,
  unassignClientFromTeam,
} from "@/lib/api/admin";
import type {
  Team,
  TeamMember,
  TeamAssignment,
  TeamSummary,
  TeamStatus,
  TeamMemberRole,
  TeamAssignmentRole,
} from "@/lib/api/types";

// =============================================================
// P0-22 — Teams Admin Shell
// Bahasa campuran Indonesia + English — jelas untuk admin manusia.
// Daftar tim (Google Ads / SEO / Content), anggota, dan client assignment.
// =============================================================

// ---- Constants ------------------------------------------------------

const STATUS_LABELS: Record<string, { label: string; tone: "emerald" | "slate" }> = {
  active: { label: "Active", tone: "emerald" },
  archived: { label: "Diarsipkan", tone: "slate" },
};

const STATUS_OPTIONS: { value: "" | TeamStatus; label: string }[] = [
  { value: "", label: "Semua status" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Diarsipkan" },
];

const ROLE_LABELS: Record<string, { label: string; tone: "blue" | "slate" }> = {
  lead: { label: "Lead", tone: "blue" },
  member: { label: "Anggota", tone: "slate" },
};

const ASSIGNMENT_ROLE_LABELS: Record<string, { label: string; tone: "emerald" | "amber" }> = {
  primary: { label: "Primary", tone: "emerald" },
  supporting: { label: "Supporting", tone: "amber" },
};

// ---- Types ----------------------------------------------------------

interface AvailableClient {
  client_id: string;
  nama: string;
  domain?: string | null;
}

// ---- Modal: Create Team --------------------------------------------

function CreateTeamModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: { name: string; description: string }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName("");
      setDescription("");
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  if (!open) return null;

  const modalRef = useModalKeyboard(open, onClose);

  return (
    <div ref={modalRef} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-100">Add New Team</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-400">
          Buat tim baru. Lead dan anggota bisa ditambah setelah tim dibuat.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) {
              setError("Team name is required");
              return;
            }
            setSubmitting(true);
            setError(null);
            try {
              await onSubmit({ name: name.trim(), description: description.trim() });
              toast.success(`Tim "${name.trim()}" berhasil dibuat`);
              onClose();
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Failed to create team";
              setError(msg);
              toast.error(msg);
            } finally {
              setSubmitting(false);
            }
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label htmlFor="create-team-name" className="text-xs font-medium text-slate-400">
              Nama Tim
            </label>
            <Input
              autoFocus
              id="create-team-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="contoh: Web Dev Division"
              disabled={submitting}
              required
            />
          </div>
          <div>
            <label htmlFor="create-team-desc" className="text-xs font-medium text-slate-400">
              Deskripsi (opsional)
            </label>
            <Input
              id="create-team-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="contoh: Tim yang handle web development"
              disabled={submitting}
            />
          </div>
          {error && (
            <div className="text-xs text-rose-400">{error}</div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Menyimpan..." : <><Save className="mr-1 h-4 w-4" /> Create Team</>}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---- Modal: Edit Team ----------------------------------------------

function EditTeamModal({
  open,
  team,
  onClose,
  onSubmit,
}: {
  open: boolean;
  team: Team | null;
  onClose: () => void;
  onSubmit: (payload: { name: string; description: string; status: TeamStatus }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TeamStatus>("active");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && team) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(team.name);
      setDescription(team.description || "");
      setStatus(team.status);
      setError(null);
      setSubmitting(false);
    }
  }, [open, team]);

  if (!open || !team) return null;

  const editModalRef = useModalKeyboard(open, onClose);

  return (
    <div ref={editModalRef} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-100">Edit Tim</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) {
              setError("Team name is required");
              return;
            }
            setSubmitting(true);
            setError(null);
            try {
              await onSubmit({ name: name.trim(), description: description.trim(), status });
              toast.success("Perubahan tim disimpan");
              onClose();
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Failed to update team";
              setError(msg);
              toast.error(msg);
            } finally {
              setSubmitting(false);
            }
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label htmlFor="edit-team-name" className="text-xs font-medium text-slate-400">Nama Tim</label>
            <Input
              id="edit-team-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              required
              autoFocus
            />
          </div>
          <div>
            <label htmlFor="edit-team-desc" className="text-xs font-medium text-slate-400">Deskripsi</label>
            <Input
              id="edit-team-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={submitting}
            />
          </div>
          <div>
            <label htmlFor="edit-team-status" className="text-xs font-medium text-slate-400">Status</label>
            <select
              id="edit-team-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as TeamStatus)}
              disabled={submitting}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="active">Active</option>
              <option value="archived">Diarsipkan</option>
            </select>
          </div>
          {error && <div className="text-xs text-rose-400">{error}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Menyimpan..." : <><Save className="mr-1 h-4 w-4" /> Save</>}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---- Inline: Add member --------------------------------------------

function AddMemberForm({
  teamId,
  onAdded,
}: {
  teamId: string;
  onAdded: () => Promise<void> | void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamMemberRole>("member");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) {
          setError("Member name is required");
          return;
        }
        setSubmitting(true);
        setError(null);
        try {
          const res = await addTeamMember(teamId, {
            member_name: name.trim(),
            member_email: email.trim() || undefined,
            role,
          });
          if (!res) throw new Error("Failed to add member");
          toast.success(`${name.trim()} ditambahkan ke tim`);
          setName("");
          setEmail("");
          setRole("member");
          await onAdded();
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Failed to add member";
          setError(msg);
          toast.error(msg);
        } finally {
          setSubmitting(false);
        }
      }}
      className="flex flex-col gap-2 rounded-md border border-slate-800 bg-slate-900/40 p-3 sm:flex-row sm:items-end"
    >
      <div className="flex-1">
        <label className="text-xs font-medium text-slate-400">Nama</label>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="contoh: Andi Pratama"
          disabled={submitting}
          required
        />
      </div>
      <div className="flex-1">
        <label className="text-xs font-medium text-slate-400">Email (opsional)</label>
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="contoh: andi@agency.id"
          disabled={submitting}
        />
      </div>
      <div className="w-full sm:w-32">
        <label className="text-xs font-medium text-slate-400">Role</label>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as TeamMemberRole)}
          disabled={submitting}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
          <option value="member">Anggota</option>
          <option value="lead">Lead</option>
        </select>
      </div>
      <Button type="submit" disabled={submitting} size="sm">
        {submitting ? "..." : <><UserPlus className="mr-1 h-4 w-4" /> Add</>}
      </Button>
      {error && <div className="text-xs text-rose-400 sm:basis-full">{error}</div>}
    </form>
  );
}

// ---- Inline: Assign client -----------------------------------------

function AssignClientForm({
  teamId,
  availableClients,
  onAssigned,
}: {
  teamId: string;
  availableClients: AvailableClient[];
  onAssigned: () => Promise<void> | void;
}) {
  const [clientId, setClientId] = useState("");
  const [role, setRole] = useState<TeamAssignmentRole>("primary");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!clientId) {
          setError("Select a client first");
          return;
        }
        setSubmitting(true);
        setError(null);
        try {
          const res = await assignClientToTeam(teamId, { client_id: clientId, role });
          if (!res) throw new Error("Failed to assign client");
          toast.success("Client berhasil di-assign ke tim");
          setClientId("");
          await onAssigned();
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Failed to assign client";
          setError(msg);
          toast.error(msg);
        } finally {
          setSubmitting(false);
        }
      }}
      className="flex flex-col gap-2 rounded-md border border-slate-800 bg-slate-900/40 p-3 sm:flex-row sm:items-end"
    >
      <div className="flex-1">
        <label className="text-xs font-medium text-slate-400">Client</label>
        <select
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          disabled={submitting}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
            <option value="">— Select client —</option>
          {availableClients.map((c) => (
            <option key={c.client_id} value={c.client_id}>
              {c.nama} ({c.client_id})
            </option>
          ))}
        </select>
      </div>
      <div className="w-full sm:w-36">
        <label className="text-xs font-medium text-slate-400">Peran</label>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as TeamAssignmentRole)}
          disabled={submitting}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
          <option value="primary">Primary</option>
          <option value="supporting">Supporting</option>
        </select>
      </div>
      <Button type="submit" disabled={submitting} size="sm">
        {submitting ? "…" : <><LinkIcon className="mr-1 h-4 w-4" /> Assign</>}
      </Button>
      {error && <div className="text-xs text-rose-400 sm:basis-full">{error}</div>}
    </form>
  );
}

// ---- Team Card (expanded view) -------------------------------------

function TeamCard({
  team,
  availableClients,
  onChanged,
}: {
  team: Team;
  availableClients: AvailableClient[];
  onChanged: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [assignments, setAssignments] = useState<TeamAssignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);

  const [pendingMemberRemove, setPendingMemberRemove] = useState<TeamMember | null>(null);
  const [pendingUnassign, setPendingUnassign] = useState<TeamAssignment | null>(null);

  const closeRemoveMember = useCallback(() => setPendingMemberRemove(null), []);
  const closeUnassign = useCallback(() => setPendingUnassign(null), []);
  const removeMemberRef = useModalKeyboard(!!pendingMemberRemove, closeRemoveMember);
  const unassignRef = useModalKeyboard(!!pendingUnassign, closeUnassign);

  async function loadDetail() {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/teams/${encodeURIComponent(team.id)}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        setMembers(data.members || []);
        setAssignments(data.assignments || []);
      }
    } catch (err) {
      console.error("loadDetail failed:", err);
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleExpand() {
    const next = !expanded;
    setExpanded(next);
    if (next && members.length === 0 && assignments.length === 0) {
      await loadDetail();
    }
  }

  async function handleRemoveMember(memberId: string) {
    const res = await removeTeamMember(team.id, memberId);
    if (res) {
      setMembers(res.members);
      setAssignments(res.assignments);
      await onChanged();
      toast.success("Anggota dihapus dari tim");
    } else {
      toast.error("Failed to remove member");
    }
  }

  async function handleUnassign(clientId: string) {
    const res = await unassignClientFromTeam(team.id, clientId);
    if (res) {
      setMembers(res.members);
      setAssignments(res.assignments);
      await onChanged();
      toast.success("Client di-unassign dari tim");
    } else {
      toast.error("Failed to unassign client");
    }
  }

  async function handleReload() {
    await loadDetail();
    await onChanged();
  }

  return (
    <Card className="border-slate-800 bg-slate-900/60">
      <CardContent className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-slate-400" />
              <h3 className="text-base font-semibold text-slate-100">{team.name}</h3>
              <AdminBadge
                label={STATUS_LABELS[team.status]?.label || team.status}
                tone={STATUS_LABELS[team.status]?.tone || "slate"}
              />
            </div>
            {team.description && (
              <p className="mt-1 text-sm text-slate-400">{team.description}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3 w-3" /> {team.member_count} anggota
                {team.lead_name && <span className="text-slate-300"> · Lead: {team.lead_name}</span>}
              </span>
              <span className="inline-flex items-center gap-1">
                <Building2 className="h-3 w-3" /> {team.client_count} client
              </span>
              <span>Dibuat <RelativeTime iso={team.created_at} /></span>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="sm" onClick={handleToggleExpand}>
              {expanded ? "Close" : "Detail"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)} aria-label="Edit team">
              <Edit className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {expanded && (
          <div className="mt-4 space-y-4 border-t border-slate-800 pt-4">
            {/* Members section */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-100">
                  Anggota Tim ({members.length})
                </h4>
              </div>
              {loading ? (
                <div className="text-xs text-slate-400">Loading…</div>
              ) : members.length === 0 ? (
                <div className="text-xs text-slate-400">No members yet.</div>
              ) : (
                <ul className="space-y-1">
                  {members.map((m) => (
                    <li
                      key={m.id}
                      className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-950/30 px-3 py-2 text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <Users className="h-3 w-3 text-slate-400" />
                        <span className="font-medium text-slate-100">{m.member_name}</span>
                        <AdminBadge
                          label={ROLE_LABELS[m.role]?.label || m.role}
                          tone={ROLE_LABELS[m.role]?.tone || "slate"}
                        />
                        {m.member_email && (
                          <span className="text-xs text-slate-500">{m.member_email}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingMemberRemove(m)}
                        className="text-xs text-rose-400 hover:text-rose-300"
                        aria-label={`Delete ${m.member_name}`}
                      >
                        <UserMinus className="h-3 w-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2">
                <AddMemberForm teamId={team.id} onAdded={handleReload} />
              </div>
            </div>

            {/* Assignments section */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-100">
                  Client yang Ditangani ({assignments.length})
                </h4>
              </div>
              {loading ? (
                <div className="text-xs text-slate-400">Loading…</div>
              ) : assignments.length === 0 ? (
                <div className="text-xs text-slate-400">
                  No clients assigned to this team yet.
                </div>
              ) : (
                <ul className="space-y-1">
                  {assignments.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-950/30 px-3 py-2 text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <Building2 className="h-3 w-3 text-slate-400" />
                        <span className="font-medium text-slate-100">
                          {a.client_name || a.client_id}
                        </span>
                        {a.client_domain && (
                          <span className="text-xs text-slate-500">{a.client_domain}</span>
                        )}
                        <AdminBadge
                          label={ASSIGNMENT_ROLE_LABELS[a.role]?.label || a.role}
                          tone={ASSIGNMENT_ROLE_LABELS[a.role]?.tone || "amber"}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingUnassign(a)}
                        className="text-xs text-rose-400 hover:text-rose-300"
                        aria-label={`Unassign ${a.client_name || a.client_id}`}
                      >
                        <Unlink className="h-3 w-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2">
                <AssignClientForm
                  teamId={team.id}
                  availableClients={availableClients}
                  onAssigned={handleReload}
                />
              </div>
            </div>
          </div>
        )}

        {editing && (
          <EditTeamModal
            open={editing}
            team={team}
            onClose={() => setEditing(false)}
            onSubmit={async (payload) => {
              const res = await updateTeam(team.id, payload);
              if (!res) throw new Error("Failed to update team");
              await onChanged();
              setEditing(false);
            }}
          />
        )}

        {/* Confirm dialogs */}
        {pendingMemberRemove && (
          <div
            ref={removeMemberRef}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={() => setPendingMemberRemove(null)}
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
                    Remove {pendingMemberRemove.member_name}?
                  </h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Anggota ini akan dihapus dari tim. Tindakan tidak bisa dibatalkan.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setPendingMemberRemove(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={async () => {
                    const m = pendingMemberRemove;
                    setPendingMemberRemove(null);
                    await handleRemoveMember(m.id);
                  }}
                  className="bg-rose-600 hover:bg-rose-700 text-white"
                >
                  <UserMinus size={14} className="mr-1" />
                  Delete
                </Button>
              </div>
            </div>
          </div>
        )}
        {pendingUnassign && (
          <div
            ref={unassignRef}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={() => setPendingUnassign(null)}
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
                    Unassign {pendingUnassign.client_name || pendingUnassign.client_id}?
                  </h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Client ini akan dilepas dari tim. Tindakan tidak bisa dibatalkan.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setPendingUnassign(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={async () => {
                    const a = pendingUnassign;
                    setPendingUnassign(null);
                    await handleUnassign(a.client_id);
                  }}
                  className="bg-rose-600 hover:bg-rose-700 text-white"
                >
                  <Unlink size={14} className="mr-1" />
                  Unassign
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---- Main Shell -----------------------------------------------------

export function TeamsShell({
  teams,
  summary,
  total,
  timestamp,
  initialStatus,
  availableClients,
}: {
  teams: Team[];
  summary: TeamSummary;
  total: number;
  timestamp: string;
  initialStatus: string;
  availableClients: AvailableClient[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | TeamStatus>((initialStatus || "") as "" | TeamStatus);
  const [creating, setCreating] = useState(false);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return teams;
    return teams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description || "").toLowerCase().includes(q) ||
        (t.lead_name || "").toLowerCase().includes(q)
    );
  }, [teams, search]);

  function applyFilter(next: { status?: "" | TeamStatus }) {
    const params = new URLSearchParams();
    if (next.status) params.set("status", next.status);
    router.push(`/admin/teams${params.toString() ? `?${params.toString()}` : ""}`);
  }

  async function handleRefresh() {
    router.refresh();
  }

  async function handleCreateTeam(payload: { name: string; description: string }) {
    setCreatingBusy(true);
    setCreateError(null);
    try {
      const res = await createTeam({
        name: payload.name,
        description: payload.description || undefined,
        status: "active",
      });
       if (!res) throw new Error("Failed to create team");
      await handleRefresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create team");
      throw err;
    } finally {
      setCreatingBusy(false);
    }
  }

  const teamsStatus = (summary.archived_teams ?? 0) > 0
    ? `🟡 ${summary.archived_teams} tim archived · ${summary.total_members} total anggota`
    : `🟢 ${summary.total_teams} tim aktif · ${summary.total_members} anggota · ${summary.total_assignments} client assignment`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Briefcase size={14} />
            <span>Operations</span>
            <span className="text-border">/</span>
            <span>Teams</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Team Management
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{teamsStatus}</p>
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage team"
        steps={[
          {
            emoji: "1",
            title: "Lihat KPI (Total/Active)",
            description: "Total teams, berapa yang aktif. Tim yang inactive biasanya archived atau paused.",
          },
          {
            emoji: "2",
            title: "Klik team untuk lihat detail",
            description: "Detail team: lead, members, assigned clients. Edit via dialog modal.",
          },
          {
            emoji: "3",
            title: "Add New Team untuk create baru",
            description: "Pastikan assign lead dan members. Lead biasanya yang accountable untuk delivery.",
          },
        ]}
        tips={[
          "Assign client to team untuk track ownership. Pindah team = pindah accountability.",
          "Team = unit kerja, bukan role. Lead bisa supervise multiple teams.",
          "Untuk lihat activity per team, ke Jobs page dan filter by user.",
        ]}
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Teams"
          value={summary.total_teams}
          sub={`${summary.active_teams} aktif`}
          icon={<Briefcase size={18} className="text-blue-300" />}
          accent="bg-blue-500/15"
        />
        <KpiCard
          label="Total Members"
          value={summary.total_members}
          sub="across all teams"
          icon={<Users size={18} className="text-success/80" />}
          accent="bg-success/50/15"
        />
        <KpiCard
          label="Client Ditangani"
          value={summary.total_assignments}
          sub="team-to-client assignments"
          icon={<Building2 size={18} className="text-warning/80" />}
          accent="bg-warning/50/15"
        />
        <KpiCard
          label="Tim Diarsipkan"
          value={summary.archived_teams}
          sub="non-active teams"
          icon={<CheckCircle2 size={18} className="text-slate-300" />}
          accent="bg-slate-500/15"
        />
      </div>

      {/* Filter bar */}
      <FilterBar>
        <div className="flex-1">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search team name, description, or lead…"
          />
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor="filter-team-status" className="mb-1 block text-xs uppercase text-slate-500">Status</label>
          <select
            id="filter-team-status"
            value={status}
            onChange={(e) => {
              const next = e.target.value as "" | TeamStatus;
              setStatus(next);
              applyFilter({ status: next });
            }}
            className="h-9 w-full rounded-md border border-slate-700 bg-slate-800 px-2 text-sm text-slate-100"
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <Button onClick={() => setCreating(true)} disabled={creatingBusy}>
          <Plus className="mr-1 h-4 w-4" /> Add Team
        </Button>
      </FilterBar>

      {/* Create Team Modal */}
      <CreateTeamModal
        open={creating}
        onClose={() => setCreating(false)}
        onSubmit={handleCreateTeam}
      />
      {createError && (
        <ErrorState
          title="Failed to create team"
          message={createError}
          onRetry={() => setCreateError(null)}
        />
      )}

      {/* Result count + list */}
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Showing <span className="font-medium text-slate-200">{filtered.length}</span> of{" "}
          <span className="font-medium text-slate-200">{total}</span> tim
        </span>
        <RelativeTime iso={timestamp} />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Briefcase className="h-8 w-8 text-slate-600" />}
          title={
            teams.length === 0
              ? "No teams yet"
              : "No teams match the current filter"
          }
          description={
            teams.length === 0
              ? 'Click "Add Team" to create the first team.'
              : "Try resetting the filter or searching with different keywords."
          }
          action={
            teams.length === 0 ? (
              <Button onClick={() => setCreating(true)}>
                <Plus size={14} className="mr-1" />
                Add Team
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((team) => (
            <TeamCard
              key={team.id}
              team={team}
              availableClients={availableClients}
              onChanged={handleRefresh}
            />
          ))}
        </div>
      )}
    </div>
  );
}
