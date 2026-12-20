import { useRef, useState } from 'react';
import type { QuotaSnapshot } from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { extractTextFromFile } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

export interface ExtractState {
  file?: File;
  previewUrl?: string;
}

interface ExtractToolCardProps {
  msg: ToolCardMessage;
  extractState: ExtractState;
  onPickExtractFile: (file: File) => void;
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

export function ExtractToolCard({
  msg,
  extractState,
  onPickExtractFile,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: ExtractToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const file = extractState.file;

  const handleExtract = async () => {
    if (!file) {
      setLocalError('Pilih foto catatan, dokumen, atau PDF dulu ya.');
      return;
    }
    setLocalError(null);

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Menyiapkan pembacaan tulisan di file kamu...',
      loadingPct: 0,
      errorMessage: undefined
    }));

    try {
      const authRes = await authorizeQuota({
        tool: 'extract',
        size_bytes: file.size
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'extract',
            size_bytes: file.size,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await extractTextFromFile(file, (pct, statusLabel) => {
        onUpdateMessage(msg.id, (prev) => ({
          ...prev,
          loadingPct: pct,
          loadingLabel: statusLabel
        }));
      });

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: 'Tulisan berhasil diambil dan siap disalin',
          primaryBlob: res.txtBlob,
          primaryLabel: 'Teks',
          extractedText: res.text,
          ttlSeconds: 60
        }
      }));
      onAnnounce('Tulisan dari foto berhasil diambil dan siap disalin.');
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
            : 'Gagal membaca teks dari foto.'
      }));
    }
  };

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-base font-semibold">Salin Teks dari Foto</h2>
        <p
          className="text-xs mt-0.5 leading-relaxed"
          style={{ color: 'var(--ink-secondary)' }}
        >
          Ambil tulisan dari foto catatan, dokumen, struk, atau PDF supaya
          tinggal salin.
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
                previewUrl: extractState.previewUrl,
                sampleKind: 'note'
              }
            });
          }}
          aria-label={file ? `Lihat pratinjau ${file.name}` : 'Belum ada foto'}
        >
          <FileThumbnailInner
            file={{
              name: file?.name || 'contoh-catatan.jpg',
              sizeBytes: file?.size || 0,
              mimeType: file?.type || '',
              previewUrl: extractState.previewUrl,
              sampleKind: 'note'
            }}
          />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">
            {file ? file.name : 'Belum ada foto dipilih'}
          </div>
          <div
            className="text-xs font-mono-tabular"
            style={{ color: 'var(--ink-secondary)' }}
          >
            {file
              ? formatBytesCompact(file.size)
              : 'Mendukung JPG, PNG, WebP, dan PDF'}
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary !text-xs shrink-0"
          onClick={() => fileInputRef.current?.click()}
        >
          {file ? 'Ganti Foto' : 'Pilih Foto'}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="visually-hidden"
        aria-label="Pilih foto atau PDF untuk disalin teksnya"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            setLocalError(null);
            onPickExtractFile(f);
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

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading'}
          onClick={handleExtract}
        >
          Ambil Teks
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleExtract}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
