import { useEffect, useRef } from 'react';

interface QuotaDialogProps {
  open: boolean;
  onClose: () => void;
}

export function QuotaDialog({ open, onClose }: QuotaDialogProps) {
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
              Status &amp; Privacy
            </h2>
            <p
              className="text-[0.8125rem] mt-0.5 leading-relaxed"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Gratis tanpa login. File terhapus otomatis dalam 1 menit.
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

        <div className="text-xs leading-relaxed space-y-2" style={{ color: 'var(--ink-secondary)' }}>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>
              Bebas pakai:
            </strong>{' '}
            Semua alat bisa dipakai langsung tanpa akun dan tanpa batas harian
            per pengguna.
          </p>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>
              Hapus otomatis 1 menit:
            </strong>{' '}
            File yang kamu kirim atau unduh langsung terhapus otomatis dalam 1
            menit.
          </p>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>Tanpa VPN:</strong>{' '}
            Supaya tetap gratis buat semua orang, matikan VPN sebelum memakai
            alat di sini.
          </p>
          <p>
            <strong style={{ color: 'var(--ink-primary)' }}>Fitur AI:</strong>{' '}
            Fitur AI (/cv, /surat, Tabel) hanya berhenti sementara sampai jam
            15.00 WIB jika kapasitas pemakaian global lagi penuh.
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
