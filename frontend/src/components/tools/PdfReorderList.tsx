import { useRef, useState } from 'react';
import type { PdfPageItem } from '../../types/tools';
import type { PreviewFilePayload } from '../../types/app';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { FileThumbnailInner } from '../FileThumbnail';

interface PdfReorderListProps {
  pages: PdfPageItem[];
  onMove: (pageId: string, direction: 'up' | 'down') => void;
  onReorderToIndex: (pageId: string, targetIndex: number) => void;
  onRemove?: (pageId: string) => void;
  onPreview: (file: PreviewFilePayload) => void;
}

export function PdfReorderList({
  pages,
  onMove,
  onReorderToIndex,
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
        Belum ada file. Ketuk Tambah File atau tarik foto, PDF, Word ke sini.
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
      {pages.map((page, i) => (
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
            <span className="thumb-badge">{i + 1}</span>
          </button>

          <div className="pdf-row-meta">
            <div className="text-sm font-medium truncate">{page.name}</div>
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

            <div className="flex items-center gap-0.5">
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
      ))}
    </div>
  );
}
