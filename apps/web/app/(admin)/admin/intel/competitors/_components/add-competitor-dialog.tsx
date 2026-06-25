"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { clientFetch } from "@/lib/api/client";
import { toast } from "sonner";

interface ClientInfo {
  client_id: string;
  nama: string;
}

export function AddCompetitorDialog({ clients }: { clients: ClientInfo[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [clientId, setClientId] = useState(clients[0]?.client_id ?? "");
  const [domain, setDomain] = useState("");
  const [notes, setNotes] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !domain) {
      toast.error("Client and Domain are required");
      return;
    }
    try {
      const res = await clientFetch<any>(`/api/admin/competitors/${clientId}/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domain.trim(), client_id: clientId, notes: notes.trim() || undefined }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(`Competitor ${domain} ditambahkan`);
        setOpen(false);
        setDomain("");
        setNotes("");
        startTransition(() => router.refresh());
      } else {
        toast.error(data.error || "Failed to add competitor");
      }
    } catch {
      toast.error("Failed to add competitor");
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="size-3.5 mr-1" />
          Add Competitor
        </Button>
      </DialogTrigger>
      <DialogContent>
        <div className="mb-4">
          <DialogTitle>Add Competitor</DialogTitle>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <Label>Client</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              required
            >
              {clients.map((c) => (
                <option key={c.client_id} value={c.client_id}>
                  {c.nama} ({c.client_id})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label>Domain Competitor</Label>
            <Input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="contoh.com"
              required
            />
          </div>
          <div className="space-y-1">
            <Label>Notes (optional)</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Competitor notes..."
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending}>
              {isPending && <Loader2 className="size-3.5 mr-1 animate-spin" />}
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
