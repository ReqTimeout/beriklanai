"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Send, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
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

export function SendBriefingDialog({ clients }: { clients: ClientInfo[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [clientId, setClientId] = useState(clients[0]?.client_id ?? "");
  const [type, setType] = useState("morning");
  const [channel, setChannel] = useState("both");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) {
      toast.error("Client is required");
      return;
    }
    try {
      const res = await clientFetch<any>("/api/admin/briefing/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, type, channel }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(data.message || "Briefing sent");
        setOpen(false);
        startTransition(() => router.refresh());
      } else {
        toast.error(data.error || "Failed to send briefing");
      }
    } catch {
      toast.error("Failed to send briefing");
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Send className="size-3.5 mr-1" />
          Send Briefing
        </Button>
      </DialogTrigger>
      <DialogContent>
        <div className="mb-4">
          <DialogTitle>Send Briefing</DialogTitle>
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
            <Label>Tipe Briefing</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="morning">Pagi (08:00)</option>
              <option value="evening">Sore (18:00)</option>
              <option value="weekly">Mingguan</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label>Channel</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            >
              <option value="both">Telegram + WhatsApp</option>
              <option value="telegram">Telegram</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending}>
              {isPending && <Loader2 className="size-3.5 mr-1 animate-spin" />}
              Send
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
