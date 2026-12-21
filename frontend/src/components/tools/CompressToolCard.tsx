import { useEffect, useRef, useState } from 'react';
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
  mode?: 'preset' | 'target';
  targetKb?: number;
}

const TARGET_KB_PRESETS = [
  { kb: 200, label: '200 KB' },
  { kb: 500, label: '500 KB' },
  { kb: 1024, label: '1 MB' },
  { kb: 2048, label: '2 MB' }
];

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
  const lastAutoRunSeqRef = useRef<number>(0);

  const file = msg.initialFile || compressState.file;
  const compressMode = compressState.mode || 'preset';
  const targetKb = compressState.targetKb ?? 200;
  const isPdf =
    file?.type === 'application/pdf' ||
    file?.name.toLowerCase().endsWith('.pdf');

  const handleCompress = async (override?: {
    file?: File;
    level?: CompressLevel;
    mode?: 'preset' | 'target';
    targetKb?: number;
  }) => {
    const effFile = override?.file ?? file;
    const effLevel = override?.level ?? compressState.level;
    const effMode = override?.mode ?? compressMode;
    const effTargetKb = override?.targetKb ?? targetKb;
    const effIsPdf =
      effFile?.type === 'application/pdf' ||
      effFile?.name.toLowerCase().endsWith('.pdf');

    if (!effFile) {
      setLocalError('Pilih foto atau dokumen PDF dulu ya sebelum dikecilkan.');
      return;
    }
    const targetMaxBytes =
      effMode === 'target' ? Math.max(20, effTargetKb) * 1024 : undefined;
    setLocalError(null);

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: effIsPdf
        ? 'Lagi mengecilkan dokumen PDF kamu...'
        : 'Lagi mengecilkan ukuran gambar kamu...',
      errorMessage: undefined
    }));

    try {
      let token: string | undefined;
      if (!effIsPdf) {
        const authRes = await authorizeQuota({
          tool: 'compress',
          size_bytes: effFile.size
        }).catch(async (err) => {
          if (err instanceof ApiError && err.turnstileRequired) {
            token = await onRequestTurnstile();
            return authorizeQuota({
              tool: 'compress',
              size_bytes: effFile.size,
              turnstile_token: token
            });
          }
          throw err;
        });
        onQuotaUpdated(authRes.quota);
      }

      let res;
      try {
        res = await compressFile(effFile, effLevel, token, targetMaxBytes);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          res = await compressFile(effFile, effLevel, token, targetMaxBytes);
        } else {
          throw err;
        }
      }

      if (res.updatedQuota) {
        onQuotaUpdated(res.updatedQuota);
      }

      const keptOriginal =
        res.alreadyOptimal || res.compressedBytes >= res.originalBytes;
      const metaText = keptOriginal
        ? `File sudah optimal (${formatBytesCompact(res.originalBytes)}), ukuran tetap dipertahankan.`
        : `Turun dari ${formatBytesCompact(res.originalBytes)} jadi ${formatBytesCompact(res.compressedBytes)} (hemat ${Math.max(0, Math.round(res.savedPercent))}%)`;

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: metaText,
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
      onAnnounce(`Berhasil! ${res.fileName} sudah diproses.`);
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

  useEffect(() => {
    const seq = msg.autoRunSeq || 0;
    const p = msg.toolParams;
    const effFile = msg.initialFile || compressState.file;
    if (!seq || !effFile || lastAutoRunSeqRef.current === seq) return;
    lastAutoRunSeqRef.current = seq;
    const nextLevel = p?.compress_level || compressState.level;
    const nextMode =
      p?.compress_target_kb && p.compress_target_kb > 0
        ? 'target'
        : compressState.mode || 'preset';
    const nextTargetKb = p?.compress_target_kb ?? compressState.targetKb ?? 200;
    void handleCompress({
      file: effFile,
      level: nextLevel,
      mode: nextMode,
      targetKb: nextTargetKb
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.initialFile, compressState.file]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2>Kecilin Ukuran File</h2>
        <p className="tool-card-subtitle">
          Perkecil ukuran foto (JPG/PNG/WebP) jadi JPG yang lebih ringan atau
          PDF supaya mudah dikirim dan lolos syarat unggah.
        </p>
      </div>

      <div
        className="mt-3 p-3 rounded-[10px] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3"
        style={{ background: 'var(--bg-muted)' }}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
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
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm w-full sm:w-auto sm:shrink-0"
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

      <div
        className="mt-3 grid grid-cols-2 gap-2"
        role="tablist"
        aria-label="Cara mengecilkan ukuran file"
      >
        <button
          type="button"
          role="tab"
          aria-selected={compressMode === 'preset'}
          aria-pressed={compressMode === 'preset'}
          onClick={() =>
            onChangeCompressState({ ...compressState, mode: 'preset' })
          }
          className="preset-btn text-center !py-2 text-xs sm:text-sm font-semibold"
        >
          Pilih Kualitas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={compressMode === 'target'}
          aria-pressed={compressMode === 'target'}
          onClick={() =>
            onChangeCompressState({
              ...compressState,
              mode: 'target',
              targetKb
            })
          }
          className="preset-btn text-center !py-2 text-xs sm:text-sm font-semibold"
        >
          Target Ukuran (KB)
        </button>
      </div>

      {compressMode === 'preset' ? (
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
      ) : (
        <div
          className="mt-3 p-3 rounded-[10px] border space-y-2.5"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {TARGET_KB_PRESETS.map((p) => (
              <button
                key={p.kb}
                type="button"
                className="preset-btn text-center !py-2 text-xs font-semibold font-mono-tabular"
                aria-pressed={targetKb === p.kb}
                onClick={() =>
                  onChangeCompressState({
                    ...compressState,
                    mode: 'target',
                    targetKb: p.kb
                  })
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          <div>
            <label htmlFor="compress-target-kb" className="field-label">
              Atau isi batas ukuran sendiri (KB)
            </label>
            <input
              id="compress-target-kb"
              type="number"
              min={20}
              max={25000}
              value={targetKb}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                onChangeCompressState({
                  ...compressState,
                  mode: 'target',
                  targetKb: Number.isFinite(val) ? val : 200
                });
              }}
              className="field-input font-mono-tabular"
            />
          </div>
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading'}
          onClick={() => void handleCompress()}
        >
          Kecilin Sekarang
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleCompress()}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
