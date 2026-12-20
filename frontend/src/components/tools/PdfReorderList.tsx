import { useRef, useState } from 'react';
import type { PdfPageItem } from '../../types/tools';
import type { PreviewFilePayload } from '../../types/app';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { FileThumbnailInner } from '../FileThumbnail';

interface PdfReorderListProps {
  pages: PdfPageItem[];
  onMove: (pageId: string, direction: 'up' | 'down') => void;
  onReorderToIndex: (pageId: string, targetIndex: number) => void;
  onRotate?: (pageId: string) => void;
  onEdit?: (pageId: string) => void;
  onDuplicate?: (pageId: string) => void;
  onRemove?: (pageId: string) => void;
  onPreview: (file: PreviewFilePayload) => void;
}

export function PdfReorderList({
  pages,
  onMove,
  onReorderToIndex,
  onRotate,
  onEdit,
  onDuplicate,
  onRemove,
  onPreview
}: PdfReorderListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  if (pages.length === 0) {
    return (
      <p
        className="text-sm py-4 px-3 text-center rounded-[10px]"
        style={{ background: 'var(--bg-muted)', color: 'var(--ink-secondary)' }}
      >
        Belum ada halaman. Ketuk Tambah File, Halaman Kosong, atau tarik foto,
        PDF, Word ke sini.
      </p>
    );
  }

  const startPointerDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    pageId: string
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.documentElement.classList.add('is-dragging');
    setDraggingId(pageId);

    const onMovePointer = (ev: PointerEvent) => {
      if (!listRef.current) return;
      const rows = Array.from(
        listRef.current.querySelectorAll<HTMLElement>('[data-page-id]')
      );
      const hoveredIdx = rows.findIndex((row) => {
        const rect = row.getBoundingClientRect();
        return ev.clientY >= rect.top && ev.clientY <= rect.bottom;
      });
      if (hoveredIdx >= 0) {
        onReorderToIndex(pageId, hoveredIdx);
      }
    };

    const cleanup = () => {
      document.documentElement.classList.remove('is-dragging');
      setDraggingId(null);
      document.removeEventListener('pointermove', onMovePointer);
      document.removeEventListener('pointerup', cleanup);
      document.removeEventListener('pointercancel', cleanup);
    };

    document.addEventListener('pointermove', onMovePointer);
    document.addEventListener('pointerup', cleanup);
    document.addEventListener('pointercancel', cleanup);
  };

  return (
    <div ref={listRef} className="flex flex-col gap-2">
      {pages.map((page, i) => {
        const rot = page.rotation || 0;
        const annCount = page.annotations?.length || 0;
        return (
          <div
            key={page.id}
            className="pdf-page-row"
            data-page-id={page.id}
            data-dragging={draggingId === page.id ? 'true' : undefined}
          >
            <button
              type="button"
              className="thumb-btn pdf-row-thumb"
              onClick={() =>
                onPreview({
                  pageId: page.id,
                  name: page.name,
                  sizeBytes: page.sizeBytes,
                  mimeType: page.mimeType,
                  previewUrl: page.previewUrl,
                  thumbnailDataUrl: page.thumbnailDataUrl,
                  textSnippet: page.textContent
                })
              }
              aria-label={`Lihat pratinjau ${page.name}`}
            >
              <span
                className="w-full h-full flex items-center justify-center"
                style={{
                  transform: rot ? `rotate(${rot}deg)` : undefined,
                  transition: 'transform 160ms ease'
                }}
              >
                <FileThumbnailInner
                  file={{
                    name: page.name,
                    sizeBytes: page.sizeBytes,
                    mimeType: page.mimeType,
                    previewUrl: page.previewUrl,
                    thumbnailDataUrl: page.thumbnailDataUrl,
                    textSnippet: page.textContent
                  }}
                />
              </span>
              <span className="thumb-badge">{i + 1}</span>
            </button>

            <div className="pdf-row-meta">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-sm font-medium truncate">{page.name}</span>
                {rot !== 0 && (
                  <span
                    className="font-mono-tabular text-[0.68rem] font-semibold px-1.5 py-0.5 rounded-[5px] shrink-0"
                    style={{
                      background: 'var(--bg-muted)',
                      color: 'var(--ink-secondary)'
                    }}
                  >
                    {rot}°
                  </span>
                )}
                {annCount > 0 && (
                  <span
                    className="font-mono-tabular text-[0.68rem] font-semibold px-1.5 py-0.5 rounded-[5px] shrink-0"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)'
                    }}
                  >
                    {annCount} edit
                  </span>
                )}
              </div>
              <div
                className="text-xs font-mono-tabular"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {page.typeLabel} ({formatBytesCompact(page.sizeBytes)})
              </div>
            </div>

            <div className="pdf-row-actions">
              <button
                type="button"
                className="drag-handle"
                onPointerDown={(e) => startPointerDrag(e, page.id)}
                aria-label={`Geser halaman ${i + 1}, ${page.name}`}
                title="Tahan dan geser untuk ubah urutan"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="9" cy="6" r="1" />
                  <circle cx="15" cy="6" r="1" />
                  <circle cx="9" cy="12" r="1" />
                  <circle cx="15" cy="12" r="1" />
                  <circle cx="9" cy="18" r="1" />
                  <circle cx="15" cy="18" r="1" />
                </svg>
              </button>

              <div className="flex items-center gap-0.5 flex-wrap justify-end">
                {onEdit && (
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => onEdit(page.id)}
                    aria-label={`Edit isi halaman ${i + 1}, ${page.name}`}
                    title="Edit teks, tanda tangan, stabilo, atau coret"
                    style={{ color: 'var(--accent)' }}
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
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                  </button>
                )}

                {onRotate && (
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => onRotate(page.id)}
                    aria-label={`Putar 90 derajat ${page.name}`}
                    title="Putar 90° searah jarum jam"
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
                      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                      <path d="M21 3v5h-5" />
                    </svg>
                  </button>
                )}

                {onDuplicate && (
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => onDuplicate(page.id)}
                    aria-label={`Duplikat ${page.name}`}
                    title="Gandakan halaman ini"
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
                      <rect x="9" y="9" width="13" height="13" rx="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  className="btn-icon"
                  disabled={i === 0}
                  onClick={() => onMove(page.id, 'up')}
                  aria-label={`Naikkan ${page.name}`}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="m18 15-6-6-6 6" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  disabled={i === pages.length - 1}
                  onClick={() => onMove(page.id, 'down')}
                  aria-label={`Turunkan ${page.name}`}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                {onRemove && (
                  <button
                    type="button"
                    className="btn-icon"
                    style={{ color: 'var(--danger-fg)' }}
                    onClick={() => onRemove(page.id)}
                    aria-label={`Hapus ${page.name}`}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
