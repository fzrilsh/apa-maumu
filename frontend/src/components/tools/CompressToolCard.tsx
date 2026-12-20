import { useRef, useState } from 'react';
import type { CompressLevel, QuotaSnapshot } from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { compressFile } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

export interface CompressState {
  file?: File;
  previewUrl?: string;
  level: CompressLevel;
}

interface CompressToolCardProps {
  msg: ToolCardMessage;
  compressState: CompressState;
  onChangeCompressState: (next: CompressState) => void;
  onPickCompressFile: (file: File) => void;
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
}

export function CompressToolCard({
  msg,
  compressState,
  onChangeCompressState,
  onPickCompressFile,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: CompressToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const file = compressState.file;
  const isPdf =
    file?.type === 'application/pdf' ||
    file?.name.toLowerCase().endsWith('.pdf');

  const handleCompress = async () => {
    if (!file) {
      setLocalError('Pilih foto atau dokumen PDF dulu ya sebelum dikecilkan.');
      return;
    }
    setLocalError(null);

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: isPdf
        ? 'Lagi mengecilkan dokumen PDF kamu...'
        : 'Lagi mengecilkan ukuran gambar kamu...',
      errorMessage: undefined
    }));

    try {
      let token: string | undefined;
      if (!isPdf) {
        const authRes = await authorizeQuota({
          tool: 'compress',
          size_bytes: file.size
        }).catch(async (err) => {
          if (err instanceof ApiError && err.turnstileRequired) {
            token = await onRequestTurnstile();
            return authorizeQuota({
              tool: 'compress',
              size_bytes: file.size,
              turnstile_token: token
            });
          }
          throw err;
        });
        onQuotaUpdated(authRes.quota);
      }

      let res;
      try {
        res = await compressFile(file, compressState.level, token);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          res = await compressFile(file, compressState.level, token);
        } else {
          throw err;
        }
      }

      if (res.updatedQuota) {
        onQuotaUpdated(res.updatedQuota);
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: `Turun dari ${formatBytesCompact(res.originalBytes)} jadi ${formatBytesCompact(res.compressedBytes)} (hemat ${Math.max(0, Math.round(res.savedPercent))}%)`,
          primaryBlob: res.blob,
          primaryLabel: 'File',
          ttlSeconds: res.remoteJob?.ttlSeconds ?? 60,
          remoteJob: res.remoteJob
            ? {
                jobId: res.remoteJob.jobId,
                deleteUrl: res.remoteJob.deleteUrl
              }
            : undefined
        }
      }));
      onAnnounce(`Berhasil! ${res.fileName} sudah dikecilkan.`);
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
            : 'Gagal mengecilkan ukuran file.'
      }));
    }
  };

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">Kecilin Ukuran File</h2>
        <p
          className="text-xs mt-0.5 leading-relaxed"
          style={{ color: 'var(--ink-secondary)' }}
        >
          Perkecil ukuran foto (JPG/PNG/WebP) atau PDF supaya mudah dikirim dan
          lolos syarat unggah.
        </p>
      </div>

      <div
        className="mt-3 p-3 rounded-[10px] flex items-center gap-3"
        style={{ background: 'var(--bg-muted)' }}
      >
        <button
          type="button"
          className="thumb-btn thumb-btn-lg"
          disabled={!file}
          onClick={() => {
            if (!file) return;
            onOpenWorkbench({
              type: 'file-preview',
              msgId: msg.id,
              file: {
                name: file.name,
                sizeBytes: file.size,
                mimeType: file.type,
                previewUrl: compressState.previewUrl,
                sampleKind: isPdf ? 'signature' : 'doc'
              }
            });
          }}
          aria-label={file ? `Lihat pratinjau ${file.name}` : 'Belum ada file'}
        >
          <FileThumbnailInner
            file={{
              name: file?.name || 'contoh.pdf',
              sizeBytes: file?.size || 0,
              mimeType: file?.type || '',
              previewUrl: compressState.previewUrl,
              sampleKind: isPdf ? 'signature' : 'doc'
            }}
          />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">
            {file ? file.name : 'Belum ada file dipilih'}
          </div>
          <div
            className="text-xs font-mono-tabular"
            style={{ color: 'var(--ink-secondary)' }}
          >
            {file
              ? `Ukuran awal ${formatBytesCompact(file.size)}`
              : 'Pilih foto atau PDF (maks 25 MB per file)'}
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary !text-xs shrink-0"
          onClick={() => fileInputRef.current?.click()}
        >
          {file ? 'Ganti File' : 'Pilih File'}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="visually-hidden"
        aria-label="Pilih foto atau PDF untuk dikecilkan"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setLocalError(null);
            onPickCompressFile(f);
          }
          e.target.value = '';
        }}
      />

      {localError && (
        <p
          className="mt-2 text-xs font-medium px-3 py-2 rounded-[8px]"
          style={{ background: 'var(--danger-bg)', color: 'var(--danger-fg)' }}
          role="alert"
        >
          {localError}
        </p>
      )}

      <div className="mt-3 grid grid-cols-3 gap-2">
        {(
          [
            { id: 'ringan', title: 'Ringan', desc: 'Tetap tajam' },
            { id: 'seimbang', title: 'Pas', desc: 'Disarankan' },
            { id: 'maksimal', title: 'Kecil Pol', desc: 'Paling hemat' }
          ] as const
        ).map((lv) => (
          <button
            key={lv.id}
            type="button"
            className="preset-btn text-center !py-2"
            aria-pressed={compressState.level === lv.id}
            onClick={() =>
              onChangeCompressState({ ...compressState, level: lv.id })
            }
          >
            <span className="block text-sm font-semibold">{lv.title}</span>
            <span
              className="block text-[0.75rem]"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {lv.desc}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading'}
          onClick={handleCompress}
        >
          Kecilin Sekarang
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleCompress}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
