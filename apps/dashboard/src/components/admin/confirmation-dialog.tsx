'use client';
import { useState } from 'react';

interface ConfirmationDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'info';
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  isLoading?: boolean;
}

export function ConfirmationDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'warning',
  onConfirm,
  onCancel,
  isLoading = false,
}: ConfirmationDialogProps) {
  const [confirming, setConfirming] = useState(false);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setConfirming(true);
    try {
      await onConfirm();
    } finally {
      setConfirming(false);
    }
  };

  const bgColor = variant === 'danger' ? 'bg-red-900/50 border-red-500/30' :
                  variant === 'warning' ? 'bg-amber-900/50 border-amber-500/30' :
                  'bg-zinc-900/50 border-zinc-500/30';
  const iconColor = variant === 'danger' ? 'text-red-400' :
                    variant === 'warning' ? 'text-amber-400' :
                    'text-zinc-400';
  const icon = variant === 'danger' ? '⚠️' :
               variant === 'warning' ? '🔶' :
               'ℹ️';
  const confirmBg = variant === 'danger' ? 'bg-red-600 hover:bg-red-500' :
                    variant === 'warning' ? 'bg-amber-600 hover:bg-amber-500' :
                    'bg-blue-600 hover:bg-blue-500';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className={`w-full max-w-md rounded-xl border p-6 shadow-2xl ${bgColor}`}>
        <div className="flex items-start gap-4">
          <span className="text-3xl flex-shrink-0">{icon}</span>
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-white mb-2">{title}</h3>
            <p className="text-sm text-zinc-400 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-zinc-700/30">
          <button
            onClick={onCancel}
            disabled={isLoading || confirming}
            className="px-4 py-2 text-sm font-medium text-zinc-400 bg-zinc-800/50 border border-zinc-700/50 rounded-lg hover:bg-zinc-700 disabled:opacity-50 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            onClick={handleConfirm}
            disabled={isLoading || confirming}
            className={`px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors disabled:opacity-50 flex items-center gap-2 ${confirmBg}`}
          >
            {confirming && <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
            {(isLoading || confirming) ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}