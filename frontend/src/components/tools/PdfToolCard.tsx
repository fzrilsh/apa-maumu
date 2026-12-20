import { useRef, useState } from 'react';
import type {
  PdfAnnotation,
  PdfPageItem,
  PdfPageNumberPosition
} from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import {
  buildMergedPdf,
  createBlankPdfPage,
  createTextPdfPage,
  importPdfPages
} from '../../tools';
import { PdfReorderList } from './PdfReorderList';
import { PdfEditorModal } from './PdfEditorModal';
import { ResultCard } from '../ResultCard';

interface PdfToolCardProps {
  msg: ToolCardMessage;
  pages: PdfPageItem[];
  onMovePage: (pageId: string, direction: 'up' | 'down') => void;
  onReorderToIndex: (pageId: string, targetIndex: number) => void;
  onRotatePage: (pageId: string) => void;
  onDuplicatePage: (pageId: string) => void;
  onSavePageAnnotations: (pageId: string, annotations: PdfAnnotation[]) => void;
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

function parsePageRange(input: string, maxPages: number): number[] {
  const clean = input.trim();
  if (!clean) return Array.from({ length: maxPages }, (_, i) => i);
  const picked = new Set<number>();
  const parts = clean.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
    if (rangeMatch) {
      const a = Math.max(1, parseInt(rangeMatch[1], 10));
      const b = Math.min(maxPages, parseInt(rangeMatch[2], 10));
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      for (let n = start; n <= end; n += 1) {
        if (n >= 1 && n <= maxPages) picked.add(n - 1);
      }
    } else if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      if (n >= 1 && n <= maxPages) picked.add(n - 1);
    } else {
      throw new Error(
        'Format halaman belum sesuai. Contoh yang benar: 1-3, 5.'
      );
    }
  }
  if (picked.size === 0) {
    throw new Error('Tidak ada nomor halaman yang cocok dengan daftar saat ini.');
  }
  return Array.from(picked).sort((a, b) => a - b);
}

export function PdfToolCard({
  msg,
  pages,
  onMovePage,
  onReorderToIndex,
  onRotatePage,
  onDuplicatePage,
  onSavePageAnnotations,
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

  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [outputName, setOutputName] = useState('');
  const [pageNumbers, setPageNumbers] =
    useState<PdfPageNumberPosition>('none');
  const [pageNumberFormat, setPageNumberFormat] = useState<'simple' | 'of-total'>(
    'of-total'
  );
  const [subsetRange, setSubsetRange] = useState('');
  const [showOptions, setShowOptions] = useState(false);

  const totalBytes = pages.reduce((acc, p) => acc + p.sizeBytes, 0);
  const editingIdx = editingPageId
    ? pages.findIndex((p) => p.id === editingPageId)
    : -1;
  const editingPage = editingIdx >= 0 ? pages[editingIdx] : null;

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

  const handleAddBlankPage = () => {
    const blank = createBlankPdfPage();
    onAppendPages([blank]);
    onAnnounce('Halaman kosong ditambahkan.');
  };

  const handleBuildPdf = async () => {
    if (pages.length === 0) return;

    let selectedPages: PdfPageItem[];
    try {
      const indices = parsePageRange(subsetRange, pages.length);
      selectedPages = indices.map((idx) => pages[idx]);
    } catch (err) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Format halaman tidak valid.'
      }));
      return;
    }

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi menyusun dan menyimpan halaman PDF kamu...',
      loadingPct: undefined,
      errorMessage: undefined
    }));

    try {
      const nonOfficeBytes = selectedPages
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

      const rawOut = outputName.trim()
        ? outputName.trim()
        : `hasil-${selectedPages.length}-halaman.pdf`;
      const finalName = rawOut.toLowerCase().endsWith('.pdf')
        ? rawOut
        : `${rawOut}.pdf`;

      const built = await buildMergedPdf(selectedPages, {
        outputName: finalName,
        pageNumbers,
        pageNumberFormat
      });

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
            : 'Gagal memproses halaman PDF.'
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
          <h2 className="text-base font-semibold">Olah &amp; Edit PDF</h2>
          <p
            className="text-xs mt-0.5 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Gabung, urutkan, putar, ambil halaman, tanda tangan, atau edit isi
            PDF langsung di sini.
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
          onRotate={onRotatePage}
          onEdit={(pageId) => setEditingPageId(pageId)}
          onDuplicate={onDuplicatePage}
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

      {/* Additional studio options (split/extract range, page numbering, custom filename) */}
      <div className="mt-3">
        <button
          type="button"
          className="text-xs font-medium underline py-1 min-h-[44px]"
          style={{ color: 'var(--accent)' }}
          aria-expanded={showOptions}
          onClick={() => setShowOptions((v) => !v)}
        >
          {showOptions
            ? 'Sembunyikan pilihan halaman & nomor'
            : 'Atur nomor halaman, ambil sebagian halaman, atau nama file'}
        </button>

        {showOptions && (
          <div
            className="mt-1 p-3 rounded-[10px] border grid grid-cols-1 sm:grid-cols-3 gap-2.5"
            style={{
              background: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div>
              <label
                htmlFor={`pdf-range-${msg.id}`}
                className="block text-xs font-medium mb-1"
              >
                Ambil Halaman (opsional)
              </label>
              <input
                id={`pdf-range-${msg.id}`}
                type="text"
                value={subsetRange}
                onChange={(e) => setSubsetRange(e.target.value)}
                placeholder="Semua (mis. 1-3, 5)"
                className="field-input font-mono-tabular"
              />
            </div>

            <div>
              <label
                htmlFor={`pdf-num-${msg.id}`}
                className="block text-xs font-medium mb-1"
              >
                Nomor Halaman
              </label>
              <select
                id={`pdf-num-${msg.id}`}
                value={
                  pageNumbers === 'none'
                    ? 'none'
                    : `${pageNumbers}|${pageNumberFormat}`
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'none') {
                    setPageNumbers('none');
                  } else {
                    const [pos, fmt] = val.split('|');
                    setPageNumbers(pos as PdfPageNumberPosition);
                    setPageNumberFormat(fmt as 'simple' | 'of-total');
                  }
                }}
                className="field-input"
              >
                <option value="none">Tanpa nomor</option>
                <option value="bottom-center|of-total">Tengah bawah (1 / 5)</option>
                <option value="bottom-center|simple">Tengah bawah (1)</option>
                <option value="bottom-right|of-total">Kanan bawah (1 / 5)</option>
                <option value="bottom-right|simple">Kanan bawah (1)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`pdf-outname-${msg.id}`}
                className="block text-xs font-medium mb-1"
              >
                Nama File Hasil (opsional)
              </label>
              <input
                id={`pdf-outname-${msg.id}`}
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="hasil-dokumen.pdf"
                className="field-input"
              />
            </div>
          </div>
        )}
      </div>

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

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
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
          <button
            type="button"
            className="btn-secondary !text-xs whitespace-nowrap"
            disabled={importing || msg.status === 'loading'}
            onClick={handleAddBlankPage}
          >
            + Halaman Kosong
          </button>
        </div>

        <button
          type="button"
          className="btn-primary flex-1 sm:flex-none whitespace-nowrap !text-sm"
          disabled={pages.length === 0 || importing || msg.status === 'loading'}
          onClick={handleBuildPdf}
        >
          Simpan Jadi PDF ({formatBytesCompact(totalBytes)})
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleBuildPdf}
        onAnnounce={onAnnounce}
      />

      <PdfEditorModal
        open={Boolean(editingPage)}
        page={editingPage}
        pageIndex={editingIdx}
        totalPages={pages.length}
        onSaveAnnotations={(pageId, anns) => {
          onSavePageAnnotations(pageId, anns);
          onAnnounce(`Editan halaman disimpan (${anns.length} elemen).`);
        }}
        onClose={() => setEditingPageId(null)}
      />
    </article>
  );
}
