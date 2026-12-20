import { useRef, useState } from 'react';
import type { PdfPageItem } from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { createTrackedObjectUrl } from '../../lib/objectUrls';
import { buildMergedPdf, createTextPdfPage, importPdfPages } from '../../tools';
import { PdfReorderList } from './PdfReorderList';
import { ResultCard } from '../ResultCard';

interface PdfToolCardProps {
  msg: ToolCardMessage;
  pages: PdfPageItem[];
  onMovePage: (pageId: string, direction: 'up' | 'down') => void;
  onReorderToIndex: (pageId: string, targetIndex: number) => void;
  onRemovePage: (pageId: string) => void;
  onAppendPages: (newPages: PdfPageItem[]) => void;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onSyncStatus: () => Promise<void>;
  onQuotaUpdated: (q: import('../../types/tools').QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
}

export function PdfToolCard({
  msg,
  pages,
  onMovePage,
  onReorderToIndex,
  onRemovePage,
  onAppendPages,
  onUpdateMessage,
  onSyncStatus,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: PdfToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [showTextAdder, setShowTextAdder] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const totalBytes = pages.reduce((acc, p) => acc + p.sizeBytes, 0);

  const handleImportFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImporting(true);
    setImportError(null);
    try {
      let token: string | undefined;
      let imported: PdfPageItem[];
      try {
        imported = await importPdfPages(files);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          imported = await importPdfPages(files, undefined, token);
        } else {
          throw err;
        }
      }
      onAppendPages(imported);
      if (imported.some((p) => p.sourceKind === 'office')) {
        void onSyncStatus();
      }
      onAnnounce(`${imported.length} halaman ditambahkan ke daftar PDF.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VPN_OR_TOR_BLOCKED') {
        onVpnBlocked(err.message);
      }
      setImportError(
        err instanceof Error
          ? err.message
          : 'Gagal membaca file yang dipilih. Pastikan formatnya foto, PDF, Word, Excel, atau PowerPoint.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleAddTextPage = async () => {
    const clean = textDraft.trim();
    if (!clean) return;
    setImporting(true);
    setImportError(null);
    try {
      const page = await createTextPdfPage(clean, 'Catatan Teks');
      onAppendPages([page]);
      setTextDraft('');
      setShowTextAdder(false);
      onAnnounce('Halaman teks berhasil ditambahkan.');
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Gagal membuat halaman teks.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleBuildPdf = async () => {
    if (pages.length === 0) return;
    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi nyusun dan menggabungkan halaman PDF kamu...',
      loadingPct: undefined,
      errorMessage: undefined
    }));

    try {
      const nonOfficeBytes = pages
        .filter((p) => p.sourceKind !== 'office')
        .reduce((acc, p) => acc + p.sizeBytes, 0);

      if (nonOfficeBytes > 0) {
        const authRes = await authorizeQuota({
          tool: 'pdf',
          size_bytes: Math.max(1024, nonOfficeBytes)
        }).catch(async (err) => {
          if (err instanceof ApiError && err.turnstileRequired) {
            const token = await onRequestTurnstile();
            return authorizeQuota({
              tool: 'pdf',
              size_bytes: Math.max(1024, nonOfficeBytes),
              turnstile_token: token
            });
          }
          throw err;
        });
        onQuotaUpdated(authRes.quota);
      }

      const built = await buildMergedPdf(
        pages,
        `gabungan-${pages.length}-halaman.pdf`
      );
      const previewUrl = createTrackedObjectUrl(built.blob);

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: built.fileName,
          meta: `${built.pageCount} halaman siap kirim (${formatBytesCompact(built.sizeBytes)})`,
          primaryBlob: built.blob,
          primaryLabel: 'PDF',
          previewImageUrl: undefined,
          ttlSeconds: 60,
          remoteJob: undefined
        }
      }));
      // Store previewUrl cleanup via pages/result lifecycle; trigger announcement
      void previewUrl;
      onAnnounce(`Berhasil! ${built.fileName} siap disimpan.`);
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
            : 'Gagal menggabungkan halaman PDF.'
      }));
    }
  };

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="flex items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2 className="text-base font-semibold">Ubah &amp; Urutkan PDF</h2>
          <p
            className="text-xs mt-0.5 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Tambah foto, PDF, Word, Excel, PowerPoint, atau catatan. Ketuk
            pratinjau untuk melihat lebih besar.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary !text-xs !px-3 shrink-0"
          onClick={() => onOpenWorkbench({ type: 'pdf', msgId: msg.id })}
        >
          Layar Penuh
        </button>
      </div>

      <div className="mt-3">
        <PdfReorderList
          pages={pages}
          onMove={onMovePage}
          onReorderToIndex={onReorderToIndex}
          onRemove={onRemovePage}
          onPreview={(file) =>
            onOpenWorkbench({
              type: 'file-preview',
              msgId: msg.id,
              file,
              backToPdf: true
            })
          }
        />
      </div>

      {importError && (
        <p
          className="mt-2 text-xs font-medium px-3 py-2 rounded-[8px]"
          style={{
            background: 'var(--danger-bg)',
            color: 'var(--danger-fg)'
          }}
          role="alert"
        >
          {importError}
        </p>
      )}

      {showTextAdder && (
        <div
          className="mt-3 p-3 rounded-[10px] border space-y-2"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <label htmlFor={`pdf-text-${msg.id}`} className="block text-xs font-medium">
            Tulis atau tempel teks untuk dijadikan halaman PDF
          </label>
          <textarea
            id={`pdf-text-${msg.id}`}
            rows={4}
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Ketik catatan atau tempel tulisan di sini..."
            className="field-input !min-h-[92px] py-2"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-secondary !text-xs"
              onClick={() => setShowTextAdder(false)}
            >
              Batal
            </button>
            <button
              type="button"
              className="btn-primary !text-xs"
              disabled={!textDraft.trim() || importing}
              onClick={handleAddTextPage}
            >
              Tambahkan Halaman
            </button>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,application/pdf,.docx,.pptx,.xlsx,.txt,.md"
        className="visually-hidden"
        aria-label="Tambah file untuk PDF"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          void handleImportFiles(picked);
          e.target.value = '';
        }}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary !text-xs whitespace-nowrap"
            disabled={importing || msg.status === 'loading'}
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? 'Memuat file...' : `+ Tambah File (${pages.length})`}
          </button>
          <button
            type="button"
            className="btn-secondary !text-xs whitespace-nowrap"
            disabled={importing || msg.status === 'loading'}
            onClick={() => setShowTextAdder((v) => !v)}
          >
            + Tulis Teks
          </button>
        </div>

        <button
          type="button"
          className="btn-primary flex-1 sm:flex-none whitespace-nowrap !text-sm"
          disabled={pages.length === 0 || importing || msg.status === 'loading'}
          onClick={handleBuildPdf}
        >
          Gabungkan ({formatBytesCompact(totalBytes)})
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleBuildPdf}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
