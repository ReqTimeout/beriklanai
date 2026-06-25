"use client";

import { useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Trash2, AlertTriangle } from "lucide-react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";

/**
 * Confirm dialog component. Use for destructive actions instead of raw confirm().
 *
 * Usage:
 *   <ConfirmDialog
 *     trigger={<Button variant="ghost">Delete</Button>}
 *     title="Delete this tag?"
 *     description="Tag VIP akan dihapus dari 3 client."
 *     confirmLabel="Delete"
 *     onConfirm={async () => { ... }}
 *     destructive
 *   />
 */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Konfirmasi",
  cancelLabel = "Cancel",
  destructive = false,
  onConfirm,
}: {
  trigger: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const closeDialog = useCallback(() => setOpen(false), []);
  const modalRef = useModalKeyboard(open, closeDialog);

  async function handleConfirm() {
    setBusy(true);
    try {
      await onConfirm();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span onClick={() => setOpen(true)} className="inline-block">
        {trigger}
      </span>
      {open && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !busy && setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              {destructive && (
                <div className="rounded-full border border-rose-500/30 bg-rose-500/10 p-2">
                  <AlertTriangle size={18} className="text-rose-300" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-semibold text-slate-100">{title}</h2>
                {description && (
                  <p className="mt-1 text-sm text-slate-400">{description}</p>
                )}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => setOpen(false)}
                disabled={busy}
              >
                {cancelLabel}
              </Button>
              <Button
                onClick={handleConfirm}
                disabled={busy}
                className={
                  destructive
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : undefined
                }
              >
                {destructive && <Trash2 size={14} className="mr-1" />}
                {busy ? "Memproses…" : confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}