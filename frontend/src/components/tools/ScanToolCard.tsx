import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react';
import type {
  AppStatusResponse,
  QuotaSnapshot,
  ScanCorner,
  ScanFilterMode
} from '../../types/tools';
import type { ChainAction, ToolCardMessage } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { detectDefaultCorners, warpAndEnhanceDocument } from '../../tools';
import { ResultCard } from '../ResultCard';

export interface ScanToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  initialFile?: File;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onDeleteResult: (msgId: string) => void;
  onChainAction?: (action: ChainAction, msg: ToolCardMessage) => void;
  onAnnounce: (text: string) => void;
}

const CORNER_LABELS = [
  'Sudut kiri atas',
  'Sudut kanan atas',
  'Sudut kanan bawah',
  'Sudut kiri bawah'
] as const;

const FILTER_OPTIONS: ReadonlyArray<{
  id: ScanFilterMode;
  label: string;
  desc: string;
}> = [
  { id: 'bw', label: 'Hitam-Putih Bersih', desc: 'Teks jelas tanpa bayangan' },
  { id: 'color', label: 'Warna Tajam', desc: 'Kertas cerah, cap tetap warna' },
  { id: 'original', label: 'Asli Diluruskan', desc: 'Hanya dirapikan sudutnya' }
];

const CHAIN_ACTIONS: ChainAction[] = [
  { label: 'Masukkan ke PDF', targetTool: 'pdf', pdfSubMode: 'gabung' },
  { label: 'Kecilkan Ukuran', targetTool: 'compress' }
];

function clampCorner(val: number): number {
  return Math.max(0.01, Math.min(0.99, val));
}

export function ScanToolCard({
  msg,
  status,
  initialFile,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onDeleteResult,
  onChainAction,
  onAnnounce
}: ScanToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const draggingIndexRef = useRef<number | null>(null);

  const effectiveInitialFile = initialFile ?? msg.initialFile;
  const [file, setFile] = useState<File | undefined>(effectiveInitialFile);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [imgDims, setImgDims] = useState<{ w: number; h: number }>({ w: 3, h: 4 });
  const [corners, setCorners] = useState<
    [ScanCorner, ScanCorner, ScanCorner, ScanCorner]
  >(() => detectDefaultCorners());
  const [filter, setFilter] = useState<ScanFilterMode>('bw');
  const [activeCorner, setActiveCorner] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (effectiveInitialFile && effectiveInitialFile.type.startsWith('image/')) {
      setFile(effectiveInitialFile);
      setCorners(detectDefaultCorners());
      setLocalError(null);
    }
  }, [effectiveInitialFile]);

  useEffect(() => {
    if (msg.toolParams?.scan_filter) {
      setFilter(msg.toolParams.scan_filter);
    }
  }, [msg.toolParams]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const handlePickFile = (picked: File) => {
    const isImage =
      picked.type.startsWith('image/') ||
      /\.(jpg|jpeg|png|webp)$/i.test(picked.name);
    if (!isImage) {
      setLocalError('Pilih foto dokumen berformat JPG, PNG, atau WebP ya.');
      return;
    }
    setLocalError(null);
    setFile(picked);
    setCorners(detectDefaultCorners());
  };

  const updateCornerFromClientPoint = (
    idx: number,
    clientX: number,
    clientY: number
  ) => {
    const box = overlayRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    const nx = clampCorner((clientX - box.left) / box.width);
    const ny = clampCorner((clientY - box.top) / box.height);
    setCorners((prev) => {
      const next = [...prev] as [ScanCorner, ScanCorner, ScanCorner, ScanCorner];
      next[idx] = { x: nx, y: ny };
      return next;
    });
  };

  const handleCornerPointerDown = (
    idx: number,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    draggingIndexRef.current = idx;
    setActiveCorner(idx);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if synthetic pointer event
    }
    updateCornerFromClientPoint(idx, e.clientX, e.clientY);
  };

  const handleCornerPointerMove = (
    idx: number,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    if (draggingIndexRef.current !== idx) return;
    updateCornerFromClientPoint(idx, e.clientX, e.clientY);
  };

  const handleCornerPointerUp = (
    idx: number,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    if (draggingIndexRef.current !== idx) return;
    draggingIndexRef.current = null;
    setActiveCorner(null);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture unavailable
    }
  };

  const handleCornerKeyDown = (
    idx: number,
    e: ReactKeyboardEvent<HTMLButtonElement>
  ) => {
    const step = e.shiftKey ? 0.05 : 0.02;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;

    e.preventDefault();
    setCorners((prev) => {
      const next = [...prev] as [ScanCorner, ScanCorner, ScanCorner, ScanCorner];
      next[idx] = {
        x: clampCorner(prev[idx].x + dx),
        y: clampCorner(prev[idx].y + dy)
      };
      return next;
    });
  };

  const handleScan = async () => {
    if (!file) {
      setLocalError('Pilih atau foto dokumen terlebih dahulu ya.');
      return;
    }
    setLocalError(null);

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi meluruskan sudut dan membersihkan dokumen...',
      errorMessage: undefined
    }));

    try {
      const authRes = await authorizeQuota({
        tool: 'scan',
        size_bytes: file.size
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'scan',
            size_bytes: file.size,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await warpAndEnhanceDocument(file, corners, filter);
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: `Hasil pindai ${res.widthPx}x${res.heightPx} px (${formatBytesCompact(res.sizeBytes)})`,
          primaryBlob: res.blob,
          primaryLabel: 'PNG',
          previewImageUrl: res.dataUrl,
          chainActions: CHAIN_ACTIONS,
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! ${res.fileName} sudah diluruskan dan siap disimpan.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VPN_OR_TOR_BLOCKED') {
        onVpnBlocked(err.message);
      }
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Gagal merapikan foto dokumen.'
      }));
    }
  };

  const quadPoints = corners
    .map((c) => `${(c.x * 100).toFixed(2)},${(c.y * 100).toFixed(2)}`)
    .join(' ');
  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${(corners[0].x * 100).toFixed(2)} ${(corners[0].y * 100).toFixed(2)} L ${(corners[1].x * 100).toFixed(2)} ${(corners[1].y * 100).toFixed(2)} L ${(corners[2].x * 100).toFixed(2)} ${(corners[2].y * 100).toFixed(2)} L ${(corners[3].x * 100).toFixed(2)} ${(corners[3].y * 100).toFixed(2)} Z`;

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2>Scan &amp; Rapikan Dokumen</h2>
        <p className="tool-card-subtitle">
          Foto kertas miring atau redup, geser 4 titik sudutnya, lalu bersihkan
          jadi seperti hasil mesin pindai.
        </p>
      </div>

      {file && (
        <div
          className="mt-3 p-3 rounded-[10px] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
          style={{ background: 'var(--bg-muted)' }}
        >
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold truncate">{file.name}</div>
            <div
              className="text-xs font-mono-tabular mt-0.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {formatBytesCompact(file.size)} | Geser 4 bulatan di sudut kertas
            </div>
          </div>
          <div className="flex flex-col gap-2 w-full sm:flex-row sm:items-center sm:w-auto sm:shrink-0">
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              onClick={() => {
                setCorners(detectDefaultCorners());
                onAnnounce('Posisi sudut dikembalikan ke awal.');
              }}
            >
              Reset Sudut
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              onClick={() => fileInputRef.current?.click()}
            >
              Ganti Foto
            </button>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="visually-hidden"
        aria-label="Pilih foto dokumen untuk dipindai"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) handlePickFile(picked);
          e.target.value = '';
        }}
      />

      {previewUrl ? (
        <div className="mt-3 flex flex-col items-center">
          <div
            ref={overlayRef}
            className="relative w-full max-w-[440px] rounded-[10px] overflow-hidden border select-none"
            style={{
              borderColor: 'var(--border-control)',
              background: '#181715',
              aspectRatio: `${imgDims.w} / ${imgDims.h}`
            }}
          >
            <img
              src={previewUrl}
              alt="Pratinjau foto dokumen dengan titik sudut"
              className="w-full h-full object-fill block pointer-events-none select-none"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
            />

            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none"
              aria-hidden="true"
            >
              <path
                d={maskPath}
                fill="rgba(24, 23, 21, 0.42)"
                fillRule="evenodd"
              />
              <polygon
                points={quadPoints}
                fill="none"
                stroke="#52B8A5"
                strokeWidth="0.75"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {corners.map((corner, idx) => (
              <button
                key={idx}
                type="button"
                className="absolute flex items-center justify-center p-0 border-0 bg-transparent rounded-full"
                style={{
                  left: `${corner.x * 100}%`,
                  top: `${corner.y * 100}%`,
                  width: 44,
                  height: 44,
                  transform: 'translate(-50%, -50%)',
                  touchAction: 'none',
                  cursor: activeCorner === idx ? 'grabbing' : 'grab',
                  zIndex: activeCorner === idx ? 20 : 10
                }}
                aria-label={`${CORNER_LABELS[idx]}. Gunakan tombol panah atau seret untuk mengatur sudut.`}
                onPointerDown={(e) => handleCornerPointerDown(idx, e)}
                onPointerMove={(e) => handleCornerPointerMove(idx, e)}
                onPointerUp={(e) => handleCornerPointerUp(idx, e)}
                onPointerCancel={(e) => handleCornerPointerUp(idx, e)}
                onKeyDown={(e) => handleCornerKeyDown(idx, e)}
              >
                <span
                  className="w-5 h-5 rounded-full block transition-transform"
                  style={{
                    background: activeCorner === idx ? 'var(--accent)' : '#FDFCF9',
                    border: '2.5px solid var(--accent)',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.35)',
                    transform: activeCorner === idx ? 'scale(1.18)' : 'scale(1)'
                  }}
                />
              </button>
            ))}
          </div>
          <p
            className="text-xs mt-1.5 text-center"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Seret keempat bulatan hijau pas ke sudut kertas dokumenmu.
          </p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-3 w-full rounded-[12px] border-2 border-dashed p-6 flex flex-col items-center justify-center gap-2 text-center transition-colors"
          style={{
            borderColor: 'var(--border-control)',
            background: 'var(--bg-canvas)',
            minHeight: 132
          }}
        >
          <span
            className="w-11 h-11 rounded-full flex items-center justify-center"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            aria-hidden="true"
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
            >
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </span>
          <span className="text-sm font-semibold">
            Ketuk untuk pilih foto dokumen
          </span>
          <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Cocok untuk tugas, surat, kwitansi, atau catatan yang difoto miring (JPG, PNG, atau WebP)
          </span>
        </button>
      )}

      {localError && (
        <p
          className="mt-2 text-xs font-medium px-3 py-2 rounded-[8px]"
          style={{ background: 'var(--danger-bg)', color: 'var(--danger-fg)' }}
          role="alert"
        >
          {localError}
        </p>
      )}

      <div className="mt-3">
        <span className="field-label">Tampilan Hasil</span>
        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-2"
          role="group"
          aria-label="Pilihan tampilan hasil scan"
        >
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="preset-btn text-center !py-2"
              aria-pressed={filter === opt.id}
              onClick={() => setFilter(opt.id)}
            >
              <span className="block text-sm font-semibold">{opt.label}</span>
              <span
                className="block text-[0.75rem]"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {opt.desc}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading' || status.vpn_blocked}
          onClick={handleScan}
        >
          Luruskan &amp; Bersihkan
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleScan}
        onChainAction={onChainAction}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
