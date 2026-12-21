import { useEffect, useRef, useState } from 'react';
import type {
  AppStatusResponse,
  PdfAnnotation,
  PdfPageItem,
  PdfSubMode
} from '../../types/tools';
import type {
  ChainAction,
  ToolCardMessage,
  WorkbenchPayload
} from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import {
  buildMergedPdf,
  createBlankPdfPage,
  importPdfPages
} from '../../tools';
import { PdfReorderList } from './PdfReorderList';
import { PdfEditorModal } from './PdfEditorModal';
import { PdfLockToolCard } from './PdfLockToolCard';
import { ResultCard } from '../ResultCard';

interface PdfToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  pages: PdfPageItem[];
  onMovePage?: (pageId: string, direction: 'up' | 'down') => void;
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
  onSubModeChange?: (subMode: PdfSubMode) => void;
  onSyncStatus: () => Promise<void>;
  onQuotaUpdated: (q: import('../../types/tools').QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onChainAction?: (action: ChainAction, msg: ToolCardMessage) => void;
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
  status,
  pages,
  onReorderToIndex,
  onRotatePage,
  onDuplicatePage,
  onSavePageAnnotations,
  onRemovePage,
  onAppendPages,
  onUpdateMessage,
  onSubModeChange,
  onSyncStatus,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onChainAction,
  onAnnounce
}: PdfToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [subMode, setSubMode] = useState<PdfSubMode>(msg.pdfSubMode || 'gabung');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [outputName, setOutputName] = useState('');
  const [subsetRange, setSubsetRange] = useState('');
  const [normalizeToA4, setNormalizeToA4] = useState(true);
  const [showOptions, setShowOptions] = useState(false);
  const lastAutoRunSeqRef = useRef<number>(0);

  useEffect(() => {
    if (msg.pdfSubMode) {
      setSubMode(msg.pdfSubMode);
    }
  }, [msg.pdfSubMode]);

  const handleSelectSubMode = (nextMode: PdfSubMode) => {
    setSubMode(nextMode);
    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      pdfSubMode: nextMode
    }));
    onSubModeChange?.(nextMode);
  };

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

  const handleAddBlankPage = () => {
    const blank = createBlankPdfPage();
    onAppendPages([blank]);
    onAnnounce('Halaman kosong ditambahkan.');
  };

  const handleBuildPdf = async (
    overridePages?: PdfPageItem[],
    overrideOutputName?: string
  ) => {
    const effPages = overridePages ?? pages;
    if (effPages.length === 0) return;

    let selectedPages: PdfPageItem[];
    try {
      const indices = parsePageRange(subsetRange, effPages.length);
      selectedPages = indices.map((idx) => effPages[idx]);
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

      const rawNameSource = (overrideOutputName ?? outputName).trim();
      const rawOut = rawNameSource
        ? rawNameSource
        : `hasil-${selectedPages.length}-halaman.pdf`;
      const finalName = rawOut.toLowerCase().endsWith('.pdf')
        ? rawOut
        : `${rawOut}.pdf`;

      const built = await buildMergedPdf(selectedPages, {
        outputName: finalName,
        normalizeToA4: subMode === 'gabung' ? normalizeToA4 : false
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
          chainActions: [
            { label: 'Kunci Password', targetTool: 'pdf', pdfSubMode: 'kunci' },
            { label: 'Kecilkan Ukuran', targetTool: 'compress' }
          ],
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

  useEffect(() => {
    const p = msg.toolParams;
    const seq = msg.autoRunSeq || 0;
    const nextOutName = p?.pdf_output_name?.trim()
      ? p.pdf_output_name.trim()
      : outputName;
    if (p?.pdf_output_name?.trim()) {
      setOutputName(nextOutName);
    }
    if (
      seq > 0 &&
      lastAutoRunSeqRef.current !== seq &&
      subMode === 'gabung' &&
      pages.length > 0
    ) {
      lastAutoRunSeqRef.current = seq;
      void handleBuildPdf(pages, nextOutName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.toolParams, subMode, pages.length]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b space-y-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2>Olah &amp; Edit PDF</h2>
          <p className="tool-card-subtitle">
            Gabung, urutkan, putar, ambil halaman, tanda tangan, edit isi, atau
            kunci password PDF.
          </p>
        </div>

        <div
          className="grid grid-cols-3 gap-2"
          role="tablist"
          aria-label="Mode Olah dan Edit PDF"
        >
          {(
            [
              { id: 'gabung', label: 'Gabung' },
              { id: 'edit', label: 'Edit' },
              { id: 'kunci', label: 'Kunci' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subMode === tab.id}
              aria-pressed={subMode === tab.id}
              data-pdf-tab={tab.id}
              onClick={() => handleSelectSubMode(tab.id)}
              className="preset-btn text-center !py-2 text-xs sm:text-sm font-semibold"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {subMode === 'kunci' ? (
        <div className="mt-3">
          <PdfLockToolCard
            embedded
            msg={msg}
            status={status}
            initialFile={msg.initialFile}
            onUpdateMessage={onUpdateMessage}
            onQuotaUpdated={onQuotaUpdated}
            onVpnBlocked={onVpnBlocked}
            onRequestTurnstile={onRequestTurnstile}
            onDeleteResult={onDeleteResult}
            onChainAction={onChainAction}
            onAnnounce={onAnnounce}
          />
        </div>
      ) : (
        <>
          {subMode === 'edit' && (
            <div
              className="mt-3 px-3 py-2.5 rounded-[10px] flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--ink-secondary)'
              }}
            >
              <span>
                Ketuk ikon pensil di baris halaman untuk menulis teks, tanda
                tangan, stabilo, atau coret isi PDF.
              </span>
              {pages.length > 0 && (
                <button
                  type="button"
                  className="btn-secondary btn-sm shrink-0"
                  onClick={() => setEditingPageId(pages[0].id)}
                >
                  Edit Halaman 1
                </button>
              )}
            </div>
          )}

          <div className="mt-3">
            <PdfReorderList
              pages={pages}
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

          {subMode === 'gabung' && showOptions && (
            <div
              className="mt-3 p-3 rounded-[10px] border space-y-3"
              style={{
                background: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`pdf-range-${msg.id}`} className="field-label">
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
                  <label htmlFor={`pdf-outname-${msg.id}`} className="field-label">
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

              <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer text-xs sm:text-sm font-medium">
                <input
                  type="checkbox"
                  checked={normalizeToA4}
                  onChange={(e) => setNormalizeToA4(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
                <span>Samakan ukuran semua halaman ke A4 agar rapi</span>
              </label>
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

          <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <div
              className={`grid ${subMode === 'gabung' ? 'grid-cols-3' : 'grid-cols-2'} gap-2 sm:flex sm:flex-wrap sm:items-center`}
            >
              <button
                type="button"
                className="btn-secondary btn-sm whitespace-nowrap"
                disabled={importing || msg.status === 'loading'}
                onClick={() => fileInputRef.current?.click()}
              >
                <svg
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
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <path d="M14 2v6h6" />
                  <path d="M12 12v6M9 15h6" />
                </svg>
                <span>{importing ? 'Memuat...' : `+ File (${pages.length})`}</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm whitespace-nowrap"
                disabled={importing || msg.status === 'loading'}
                onClick={handleAddBlankPage}
              >
                <svg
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
                  <rect x="4" y="3" width="16" height="18" rx="2" />
                  <path d="M12 9v6M9 12h6" />
                </svg>
                <span>+ Kosong</span>
              </button>
              {subMode === 'gabung' && (
                <button
                  type="button"
                  className="btn-secondary btn-sm whitespace-nowrap"
                  aria-expanded={showOptions}
                  aria-pressed={showOptions}
                  aria-label="Atur pilihan halaman dan nama file"
                  onClick={() => setShowOptions((v) => !v)}
                >
                  <svg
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
                    <line x1="4" y1="21" x2="4" y2="14" />
                    <line x1="4" y1="10" x2="4" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12" y2="3" />
                    <line x1="20" y1="21" x2="20" y2="16" />
                    <line x1="20" y1="12" x2="20" y2="3" />
                    <line x1="1" y1="14" x2="7" y2="14" />
                    <line x1="9" y1="8" x2="15" y2="8" />
                    <line x1="17" y1="16" x2="23" y2="16" />
                  </svg>
                  <span>Opsi</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn-primary w-full sm:w-auto sm:ml-auto whitespace-nowrap"
              disabled={pages.length === 0 || importing || msg.status === 'loading'}
              onClick={() => void handleBuildPdf()}
            >
              {pages.length > 0
                ? `Simpan PDF (${formatBytesCompact(totalBytes)})`
                : 'Simpan PDF'}
            </button>
          </div>

          <ResultCard
            msg={msg}
            onDeleteNow={onDeleteResult}
            onRetry={() => void handleBuildPdf()}
            onChainAction={onChainAction}
            onAnnounce={onAnnounce}
          />
        </>
      )}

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
