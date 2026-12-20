import { useEffect, useRef } from 'react';
import type { AppStatusResponse } from '../types/tools';

interface QuotaDialogProps {
  open: boolean;
  status: AppStatusResponse;
  onClose: () => void;
}

export function QuotaDialog({ open, status, onClose }: QuotaDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let pressedOutside = false;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const q = status.quota;
  const usedMb = q.file_bytes_used / (1024 * 1024);
  const maxMb = q.file_bytes_max / (1024 * 1024);
  const pct = Math.min(100, (q.file_bytes_used / Math.max(1, q.file_bytes_max)) * 100);
  const cvLeft = Math.max(0, q.cv_max - q.cv_used);
  const qrLeft = Math.max(0, q.qr_max - q.qr_used);
  const aiLeft = Math.max(0, q.ai_max - q.ai_used);

  return (
    <dialog
      ref={dialogRef}
      id="quota-dialog"
      className="modal-center"
      onClose={onClose}
      aria-labelledby="quota-dialog-title"
    >
      <div className="p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="quota-dialog-title" className="text-lg font-bold">
              Batas Harian &amp; Privasi
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
              Penuh lagi setiap jam 00.00 WIB. Khusus pemakaian pribadi.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon -mt-1 -mr-1"
            aria-label="Tutup jendela batas harian"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div
          className="flex flex-col gap-3 p-3.5 rounded-[12px]"
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div>
            <div className="flex justify-between text-xs font-medium mb-1">
              <span>Batas Ukuran File Hari Ini</span>
              <span className="font-mono-tabular" id="modal-file-quota">
                {usedMb.toFixed(1)} / {maxMb.toFixed(1)} MB
              </span>
            </div>
            <div
              className="w-full h-2 rounded-full overflow-hidden"
              style={{ background: 'var(--bg-muted)' }}
            >
              <div
                id="modal-file-bar"
                className="h-full rounded-full transition-all"
                style={{
                  background: pct >= 95 ? 'var(--danger-fg)' : 'var(--accent)',
                  width: `${pct}%`
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div
              className="p-2 rounded-[8px]"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              <div className="text-[0.75rem]" style={{ color: 'var(--ink-secondary)' }}>
                Bikin CV
              </div>
              <div className="font-mono-tabular font-semibold text-sm mt-0.5" id="modal-cv-quota">
                {cvLeft} / {q.cv_max}
              </div>
            </div>
            <div
              className="p-2 rounded-[8px]"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              <div className="text-[0.75rem]" style={{ color: 'var(--ink-secondary)' }}>
                QR Code
              </div>
              <div className="font-mono-tabular font-semibold text-sm mt-0.5" id="modal-qr-quota">
                {qrLeft} / {q.qr_max}
              </div>
            </div>
            <div
              className="p-2 rounded-[8px]"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              <div className="text-[0.75rem]" style={{ color: 'var(--ink-secondary)' }}>
                Tanya Mumu
              </div>
              <div className="font-mono-tabular font-semibold text-sm mt-0.5" id="modal-ai-quota">
                {status.ai_global_exhausted ? 'Habis' : `${aiLeft} / ${q.ai_max}`}
              </div>
            </div>
          </div>
        </div>

        <div className="text-xs leading-relaxed space-y-1.5" style={{ color: 'var(--ink-secondary)' }}>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>
              Hapus otomatis 1 menit:
            </strong>{' '}
            Semua file yang kamu kirim atau unduh langsung terhapus dalam 1
            menit.
          </p>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>Tanpa VPN:</strong>{' '}
            Supaya tetap gratis buat semua orang, matikan VPN sebelum memakai
            alat di sini.
          </p>
        </div>

        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="btn-primary">
            Tutup
          </button>
        </div>
      </div>
    </dialog>
  );
}
