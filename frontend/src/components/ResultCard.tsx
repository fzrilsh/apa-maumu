import { useState } from 'react';
import type { ChainAction, ToolCardMessage } from '../types/app';
import { triggerBlobDownload } from '../lib/objectUrls';
import { MumuMascot } from './MumuMascot';

function formatCountdown(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

interface ResultCardProps {
  msg: ToolCardMessage;
  onDeleteNow: (msgId: string) => void;
  onRetry?: () => void;
  onChainAction?: (action: ChainAction, msg: ToolCardMessage) => void;
  onAnnounce: (text: string) => void;
}

export function ResultCard({
  msg,
  onDeleteNow,
  onRetry,
  onChainAction,
  onAnnounce
}: ResultCardProps) {
  const [copied, setCopied] = useState(false);
  const [copiedImage, setCopiedImage] = useState<'idle' | 'copied' | 'error'>(
    'idle'
  );

  if (msg.status === 'loading') {
    return (
      <div
        className="mt-4 p-3.5 rounded-[12px] flex items-center gap-3"
        style={{ background: 'var(--bg-muted)' }}
        role="status"
      >
        <div className="shrink-0">
          <MumuMascot mood="fokus" size={44} className="mumu-working" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold mb-1.5">
            <span>{msg.loadingLabel}</span>
            {typeof msg.loadingPct === 'number' && (
              <span className="font-mono-tabular">{Math.round(msg.loadingPct)}%</span>
            )}
          </div>
          <progress
            className="w-full h-2"
            value={typeof msg.loadingPct === 'number' ? msg.loadingPct : undefined}
            max={100}
            aria-label="Sedang memproses"
          />
        </div>
      </div>
    );
  }

  if (msg.status === 'error') {
    return (
      <div className="mt-4 status-banner danger items-center" role="alert">
        <div className="shrink-0">
          <MumuMascot mood="maaf" size={38} />
        </div>
        <div className="flex-1 min-w-0">
          <strong className="block">Belum berhasil diproses</strong>
          <span>{msg.errorMessage || 'Terjadi kendala saat memproses file.'}</span>
          {onRetry && (
            <div className="mt-2">
              <button
                type="button"
                onClick={onRetry}
                className="btn-secondary btn-sm"
              >
                Coba Lagi
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (msg.status === 'expired') {
    return (
      <div className="mt-4 status-banner warn items-center">
        <div className="shrink-0">
          <MumuMascot mood="ramah" size={38} />
        </div>
        <div>
          <strong className="block">File sudah dihapus</strong>
          <span>
            Biar data kamu tetap aman, file sementara otomatis hilang setelah 1
            menit.
          </span>
        </div>
      </div>
    );
  }

  if (msg.status === 'done' && msg.result) {
    const r = msg.result;
    return (
      <div
        className="mt-4 p-3.5 rounded-[12px] border flex flex-col gap-3"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--accent)'
        }}
      >
        <div className="flex items-center gap-3">
          <div className="shrink-0">
            <MumuMascot mood="senang" size={44} className="mumu-happy" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold truncate">{r.fileName}</div>
            <div className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
              {r.meta}
            </div>
          </div>
        </div>

        <div
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] text-xs font-medium"
          style={{
            background: 'var(--warn-bg)',
            color: 'var(--warn-fg)',
            border: '1px solid var(--warn-border)'
          }}
        >
          <span>Otomatis terhapus dalam</span>
          <span
            className="font-mono-tabular font-semibold"
            data-ttl-msg={msg.id}
          >
            {formatCountdown(r.ttlSeconds)}
          </span>
        </div>

        {r.previewImageUrl && (
          <div className="flex justify-center py-1">
            <img
              src={r.previewImageUrl}
              alt={`Hasil ${r.fileName}`}
              width={180}
              height={240}
              className="max-h-56 w-auto rounded-[8px] border object-contain"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        )}

        {r.svgPreview && (
          <div
            className="flex justify-center py-1"
            dangerouslySetInnerHTML={{ __html: r.svgPreview }}
          />
        )}

        {r.extractedText !== undefined && (
          <div className="space-y-2">
            <pre
              className="text-xs p-3 rounded-[8px] whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              {r.extractedText || '(Tidak ada tulisan yang terbaca di foto ini)'}
            </pre>
            {r.extractedText && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(r.extractedText || '');
                    setCopied(true);
                    onAnnounce('Teks berhasil disalin.');
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    onAnnounce('Gagal menyalin otomatis, silakan simpan file teks.');
                  }
                }}
              >
                {copied ? 'Tersalin!' : 'Salin Teks'}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-primary flex-1 sm:flex-none"
            data-download-msg={msg.id}
            onClick={() => triggerBlobDownload(r.primaryBlob, r.fileName)}
          >
            Simpan {r.primaryLabel}
          </button>

          {r.secondaryBlob && r.secondaryFileName && r.secondaryLabel && (
            <button
              type="button"
              className="btn-secondary"
              data-download-secondary={msg.id}
              onClick={() =>
                triggerBlobDownload(r.secondaryBlob!, r.secondaryFileName!)
              }
            >
              Simpan {r.secondaryLabel}
            </button>
          )}

          {r.canCopyImage && r.primaryBlob && (
            <button
              type="button"
              className="btn-secondary"
              data-copy-image-msg={msg.id}
              onClick={async () => {
                if (
                  typeof navigator === 'undefined' ||
                  !navigator.clipboard?.write ||
                  typeof ClipboardItem === 'undefined'
                ) {
                  setCopiedImage('error');
                  onAnnounce(
                    'Browser ini belum mendukung salin gambar langsung, silakan pakai Simpan PNG.'
                  );
                  setTimeout(() => setCopiedImage('idle'), 2500);
                  return;
                }
                try {
                  const item = new ClipboardItem({
                    'image/png': r.primaryBlob
                  });
                  await navigator.clipboard.write([item]);
                  setCopiedImage('copied');
                  onAnnounce('Gambar QR berhasil disalin.');
                  setTimeout(() => setCopiedImage('idle'), 2000);
                } catch {
                  setCopiedImage('error');
                  onAnnounce(
                    'Gagal menyalin gambar ke papan klip, silakan pakai Simpan PNG.'
                  );
                  setTimeout(() => setCopiedImage('idle'), 2500);
                }
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>
                {copiedImage === 'copied'
                  ? 'Gambar Tersalin!'
                  : copiedImage === 'error'
                    ? 'Gagal Salin'
                    : 'Salin Gambar'}
              </span>
            </button>
          )}

          <button
            type="button"
            className="btn-icon-danger shrink-0 sm:ml-auto"
            data-delete-now={msg.id}
            onClick={() => onDeleteNow(msg.id)}
            aria-label="Hapus file sekarang"
            title="Hapus file sekarang"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18" />
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              <line x1="10" y1="11" x2="10" y2="17" />
              <line x1="14" y1="11" x2="14" y2="17" />
            </svg>
          </button>
        </div>

        {r.chainActions && r.chainActions.length > 0 && onChainAction && (
          <div
            className="pt-2.5 border-t flex flex-col sm:flex-row sm:items-center sm:flex-wrap gap-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span
              className="text-xs font-medium shrink-0"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Lanjut ke:
            </span>
            {r.chainActions.map((act, idx) => (
              <button
                key={`${act.targetTool}-${act.pdfSubMode || ''}-${idx}`}
                type="button"
                className="btn-secondary btn-sm w-full justify-between sm:w-auto sm:justify-center"
                onClick={() => onChainAction(act, msg)}
              >
                <span>{act.label}</span>
                <svg
                  className="sm:hidden shrink-0"
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return null;
}
