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
            <h2
              id="quota-dialog-title"
              className="text-lg font-bold tracking-tight"
            >
              Status &amp; Privasi
            </h2>
            <p
              className="text-[0.8125rem] mt-0.5 leading-relaxed"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Semua alat bebas dipakai tanpa batas harian per pengguna.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon -mt-1 -mr-1"
            aria-label="Tutup jendela status dan privasi"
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
          className="flex flex-col gap-2.5 p-3.5 rounded-[12px]"
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Status Fitur AI (/cv, /surat, Tabel)</span>
            <span
              className="font-mono-tabular px-2 py-0.5 rounded-[6px]"
              id="modal-ai-status"
              style={{
                background: status.ai_global_exhausted
                  ? 'var(--warn-bg)'
                  : 'var(--accent-soft)',
                color: status.ai_global_exhausted
                  ? 'var(--warn-fg)'
                  : 'var(--accent)'
              }}
            >
              {status.ai_global_exhausted ? 'Istirahat s.d. 15.00 WIB' : 'Siap Dipakai'}
            </span>
          </div>

          <p
            className="text-xs leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Tidak ada batasan kuota pribadi. Fitur AI hanya berhenti sementara jika
            kapasitas global harian penuh dan aktif lagi otomatis jam 15.00 WIB.
          </p>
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
