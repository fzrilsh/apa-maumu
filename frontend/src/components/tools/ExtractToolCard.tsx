import { useEffect, useRef, useState } from 'react';
import type { AppStatusResponse, QuotaSnapshot } from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { buildTableFromOcrText, extractTextFromFile } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

export interface ExtractState {
  file?: File;
  previewUrl?: string;
}

interface ExtractToolCardProps {
  msg: ToolCardMessage;
  status?: AppStatusResponse;
  extractState: ExtractState;
  onPickExtractFile: (file: File) => void;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onAiExhausted?: (message: string, retryAfter?: string) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
}

export function ExtractToolCard({
  msg,
  status,
  extractState,
  onPickExtractFile,
  onUpdateMessage,
  onQuotaUpdated,
  onAiExhausted,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: ExtractToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [convertingTable, setConvertingTable] = useState(false);
  const lastAutoRunSeqRef = useRef<number>(0);

  const file = msg.initialFile || extractState.file;

  const handleConvertToTable = async (
    overrideText?: string,
    overrideFileName?: string
  ) => {
    const rawText = (overrideText ?? msg.result?.extractedText)?.trim();
    if (!rawText) return;
    setLocalError(null);
    setConvertingTable(true);

    try {
      let tbl;
      try {
        tbl = await buildTableFromOcrText(
          rawText,
          overrideFileName ?? file?.name
        );
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          tbl = await buildTableFromOcrText(
            rawText,
            overrideFileName ?? file?.name,
            token
          );
        } else {
          throw err;
        }
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: tbl.xlsxFileName,
          meta: `${tbl.data.headers.length} kolom, ${tbl.data.rows.length} baris siap dibuka di Excel`,
          primaryBlob: tbl.xlsxBlob,
          primaryLabel: 'Excel',
          secondaryBlob: tbl.csvBlob,
          secondaryFileName: tbl.csvFileName,
          secondaryLabel: 'CSV',
          extractedText: prev.result?.extractedText,
          ttlSeconds: 60
        }
      }));
      onAnnounce('Tabel berhasil dirapikan ke file Excel dan CSV.');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'AI_GLOBAL_QUOTA_EXHAUSTED' && onAiExhausted) {
          onAiExhausted(err.message, err.retryAfter);
        } else if (err.code === 'VPN_OR_TOR_BLOCKED') {
          onVpnBlocked(err.message);
        }
      }
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Gagal merapikan teks menjadi tabel Excel/CSV.'
      );
    } finally {
      setConvertingTable(false);
    }
  };

  const handleExtract = async (override?: {
    file?: File;
    convertToTable?: boolean;
  }) => {
    const effFile = override?.file ?? file;
    const convertToTable = override?.convertToTable ?? false;
    if (!effFile) {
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
        size_bytes: effFile.size
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'extract',
            size_bytes: effFile.size,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await extractTextFromFile(effFile, (pct, statusLabel) => {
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

      if (
        convertToTable &&
        res.text.trim() &&
        !status?.vpn_blocked &&
        !status?.ai_global_exhausted
      ) {
        await handleConvertToTable(res.text, effFile.name);
      }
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

  useEffect(() => {
    const seq = msg.autoRunSeq || 0;
    const effFile = msg.initialFile || extractState.file;
    if (!seq || !effFile || lastAutoRunSeqRef.current === seq) return;
    lastAutoRunSeqRef.current = seq;
    void handleExtract({
      file: effFile,
      convertToTable: msg.toolParams?.extract_mode === 'table'
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.initialFile, extractState.file]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2>Salin Teks dari Foto</h2>
        <p className="tool-card-subtitle">
          Ambil tulisan dari foto catatan, dokumen, struk, atau PDF supaya
          tinggal salin.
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
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm w-full sm:w-auto sm:shrink-0"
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

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {msg.status === 'done' &&
          Boolean(msg.result?.extractedText?.trim()) &&
          !status?.vpn_blocked &&
          !status?.ai_global_exhausted && (
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              disabled={convertingTable}
              onClick={() => void handleConvertToTable()}
            >
              {convertingTable ? 'Menyusun tabel...' : 'Rapikan Jadi Tabel (Excel / CSV)'}
            </button>
          )}
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading' || convertingTable}
          onClick={() => void handleExtract()}
        >
          Ambil Teks
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleExtract()}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
