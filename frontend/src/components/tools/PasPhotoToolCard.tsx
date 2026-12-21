import { useEffect, useRef } from 'react';
import type {
  PasPhotoBgColor,
  PasPhotoRatio,
  QuotaSnapshot
} from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { processPasPhoto } from '../../tools';
import { ResultCard } from '../ResultCard';

export interface PasPhotoState {
  file?: File;
  previewUrl?: string;
  ratio: PasPhotoRatio;
  bgColor: PasPhotoBgColor;
}

interface PasPhotoToolCardProps {
  msg: ToolCardMessage;
  photoState: PasPhotoState;
  onChangePhotoState: (next: PasPhotoState) => void;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
  onPickPhotoFile: (file: File) => void;
}

export function PasPhotoToolCard({
  msg,
  photoState,
  onChangePhotoState,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce,
  onPickPhotoFile
}: PasPhotoToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoRunSeqRef = useRef<number>(0);

  const handleRunPasPhoto = async (override?: {
    file?: File;
    ratio?: PasPhotoRatio;
    bgColor?: PasPhotoBgColor;
  }) => {
    const effFile = override?.file ?? msg.initialFile ?? photoState.file;
    const effRatio = override?.ratio ?? photoState.ratio;
    const effBgColor = override?.bgColor ?? photoState.bgColor;

    if (!effFile) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage: 'Pilih foto potret (JPG atau PNG) dulu ya sebelum diproses.'
      }));
      return;
    }

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: `Lagi ganti latar dan memotong pas foto ${effRatio} cm...`,
      loadingPct: 5,
      errorMessage: undefined
    }));

    try {
      const authRes = await authorizeQuota({
        tool: 'pas-photo',
        size_bytes: effFile.size
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'pas-photo',
            size_bytes: effFile.size,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await processPasPhoto({
        file: effFile,
        ratio: effRatio,
        bgColor: effBgColor,
        onProgress: (pct, statusLabel) => {
          onUpdateMessage(msg.id, (prev) => ({
            ...prev,
            loadingPct: pct,
            loadingLabel: statusLabel
          }));
        }
      });

      const bgLabel = effBgColor === '#DB1514' ? 'Merah' : 'Biru';
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: `Ukuran ${effRatio} cm (${res.widthPx}x${res.heightPx} px), latar ${bgLabel} (${formatBytesCompact(res.sizeBytes)})`,
          primaryBlob: res.blob,
          primaryLabel: 'Foto',
          previewImageUrl: res.dataUrl,
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! Pas foto ${effRatio} siap disimpan.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VPN_OR_TOR_BLOCKED') {
        onVpnBlocked(err.message);
      }
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Gagal memproses pas foto.'
      }));
    }
  };

  useEffect(() => {
    const seq = msg.autoRunSeq || 0;
    const p = msg.toolParams;
    const effFile = msg.initialFile || photoState.file;
    if (!seq || !effFile || lastAutoRunSeqRef.current === seq) return;
    lastAutoRunSeqRef.current = seq;
    const nextRatio = p?.photo_ratio || photoState.ratio;
    const nextBg: PasPhotoBgColor =
      p?.photo_bg === 'biru'
        ? '#0090FF'
        : p?.photo_bg === 'merah'
          ? '#DB1514'
          : photoState.bgColor;
    void handleRunPasPhoto({
      file: effFile,
      ratio: nextRatio,
      bgColor: nextBg
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.initialFile, photoState.file]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="flex items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2>Pas Foto 3x4 &amp; 4x6</h2>
          <p className="tool-card-subtitle">
            Ganti latar jadi merah atau biru dan potong pas sesuai ukuran cetak
            resmi. Foto diproses langsung di perangkatmu.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm shrink-0"
          onClick={() => onOpenWorkbench({ type: 'pas-photo', msgId: msg.id })}
        >
          Perbesar
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-[116px_minmax(0,1fr)] gap-4 items-center">
        <div className="mx-auto sm:mx-0 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenWorkbench({ type: 'pas-photo', msgId: msg.id })}
            className="rounded-[8px] overflow-hidden border flex items-end justify-center relative p-0"
            aria-label="Perbesar pratinjau pas foto"
            style={{
              width: 104,
              aspectRatio: photoState.ratio === '3x4' ? '3 / 4' : '4 / 6',
              background: photoState.bgColor,
              borderColor: 'var(--border-control)'
            }}
          >
            {photoState.previewUrl ? (
              <img
                src={photoState.previewUrl}
                alt="Pratinjau pas foto kamu"
                width={104}
                height={photoState.ratio === '3x4' ? 139 : 156}
                className="w-full h-full object-cover"
              />
            ) : (
              <svg width="82" height="102" viewBox="0 0 86 106" aria-hidden="true">
                <circle cx="43" cy="36" r="18" fill="#FDFCF9" fillOpacity="0.9" />
                <path
                  d="M12 106c0-20 14-34 31-34s31 14 31 34"
                  fill="#FDFCF9"
                  fillOpacity="0.9"
                />
              </svg>
            )}
          </button>
          <span
            className="text-xs font-mono-tabular"
            style={{ color: 'var(--ink-secondary)' }}
          >
            {photoState.ratio} cm
          </span>
        </div>

        <div className="space-y-3">
          <div>
            <span className="field-label">1. Pilih Ukuran</span>
            <div className="flex gap-2">
              {(['3x4', '4x6'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  className="preset-btn flex-1 text-center !py-2 font-medium"
                  aria-pressed={photoState.ratio === ratio}
                  onClick={() => onChangePhotoState({ ...photoState, ratio })}
                >
                  {ratio} cm
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="field-label">2. Pilih Warna Latar</span>
            <div className="flex gap-2">
              <button
                type="button"
                className="preset-btn flex-1 flex items-center justify-center gap-2 !py-2"
                aria-pressed={photoState.bgColor === '#DB1514'}
                onClick={() =>
                  onChangePhotoState({ ...photoState, bgColor: '#DB1514' })
                }
              >
                <span
                  className="w-4 h-4 rounded-full border shrink-0"
                  style={{
                    background: '#DB1514',
                    borderColor: 'var(--border-control)'
                  }}
                  aria-hidden="true"
                />
                <span className="text-sm font-medium">Merah</span>
              </button>
              <button
                type="button"
                className="preset-btn flex-1 flex items-center justify-center gap-2 !py-2"
                aria-pressed={photoState.bgColor === '#0090FF'}
                onClick={() =>
                  onChangePhotoState({ ...photoState, bgColor: '#0090FF' })
                }
              >
                <span
                  className="w-4 h-4 rounded-full border shrink-0"
                  style={{
                    background: '#0090FF',
                    borderColor: 'var(--border-control)'
                  }}
                  aria-hidden="true"
                />
                <span className="text-sm font-medium">Biru</span>
              </button>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="visually-hidden"
            aria-label="Pilih foto potret"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPickPhotoFile(f);
              e.target.value = '';
            }}
          />

          <div className="flex flex-col gap-2 sm:flex-row pt-1">
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              onClick={() => fileInputRef.current?.click()}
            >
              {photoState.file ? 'Ganti Foto' : 'Pilih Foto'}
            </button>
            <button
              type="button"
              className="btn-primary w-full sm:flex-1"
              disabled={msg.status === 'loading'}
              onClick={() => void handleRunPasPhoto()}
            >
              Proses Pas Foto
            </button>
          </div>
        </div>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleRunPasPhoto()}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
