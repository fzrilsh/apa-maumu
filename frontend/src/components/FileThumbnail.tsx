import { useEffect, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PreviewFilePayload } from '../types/app';
import type { PdfPageItem } from '../types/tools';
import { renderPdfPagePreview } from '../tools';

let previewWorkerInitialized = false;
function ensurePreviewPdfWorker(): void {
  if (!previewWorkerInitialized && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    previewWorkerInitialized = true;
  }
}

export function SamplePageSvg({
  kind = 'doc',
  size = 'thumb'
}: {
  kind?: 'cover' | 'idcard' | 'doc' | 'note' | 'signature';
  size?: 'thumb' | 'full';
}) {
  const width = size === 'full' ? 240 : undefined;
  const height = size === 'full' ? 300 : undefined;
  const className = size === 'full' ? '' : 'w-full h-full';

  if (kind === 'cover') {
    return (
      <svg
        viewBox="0 0 80 100"
        width={width}
        height={height}
        className={className}
        aria-hidden="true"
      >
        <rect width="80" height="100" fill="#E3F0EC" />
        <rect x="0" y="0" width="80" height="34" fill="#0F6B5B" />
        <rect x="12" y="46" width="56" height="6" rx="2" fill="#1C1B18" />
        <rect x="18" y="57" width="44" height="4" rx="2" fill="#57534A" />
        <circle cx="40" cy="80" r="9" fill="#0F6B5B" fillOpacity="0.22" />
        <path
          d="M37 83l6-6"
          stroke="#0F6B5B"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === 'note') {
    return (
      <svg
        viewBox="0 0 80 100"
        width={width}
        height={height}
        className={className}
        aria-hidden="true"
      >
        <rect width="80" height="100" fill="#FDFCF9" />
        <path d="M12 22h56M12 36h56M12 50h56M12 64h56M12 78h40" stroke="#DCD6C8" strokeWidth="1.5" />
        <rect x="14" y="14" width="38" height="4" rx="2" fill="#0F6B5B" />
        <rect x="14" y="28" width="46" height="4" rx="2" fill="#1C1B18" fillOpacity="0.7" />
        <rect x="14" y="42" width="50" height="4" rx="2" fill="#57534A" fillOpacity="0.7" />
        <rect x="14" y="56" width="34" height="4" rx="2" fill="#57534A" fillOpacity="0.7" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 80 100"
      width={width}
      height={height}
      className={className}
      aria-hidden="true"
    >
      <rect width="80" height="100" fill="#FDFCF9" />
      <rect x="14" y="14" width="36" height="5" rx="2" fill="#0F6B5B" />
      <rect x="14" y="26" width="52" height="3" rx="1.5" fill="#57534A" />
      <rect x="14" y="34" width="48" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="42" width="52" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="50" width="42" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="62" width="52" height="18" rx="2" fill="#ECE8DF" />
      <rect x="14" y="86" width="38" height="3" rx="1.5" fill="#DCD6C8" />
    </svg>
  );
}

export function FileThumbnailInner({ file }: { file: PreviewFilePayload }) {
  if (file.thumbnailDataUrl) {
    return (
      <img
        src={file.thumbnailDataUrl}
        alt={`Pratinjau ${file.name}`}
        width={48}
        height={60}
        className="w-full h-full object-cover"
      />
    );
  }
  if (file.previewUrl && file.mimeType.startsWith('image/')) {
    return (
      <img
        src={file.previewUrl}
        alt={`Pratinjau ${file.name}`}
        width={48}
        height={60}
        className="w-full h-full object-cover"
      />
    );
  }
  if (file.mimeType === 'application/pdf') {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center p-1"
        style={{ background: '#FCECEB', color: '#B42318' }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
        </svg>
        <span className="font-mono-tabular text-[0.6rem] font-bold mt-0.5">
          PDF
        </span>
      </div>
    );
  }
  if (file.textSnippet) {
    return (
      <div
        className="w-full h-full p-1.5 text-[0.42rem] leading-tight overflow-hidden text-left font-mono-tabular"
        style={{ background: '#FDFCF9', color: '#1C1B18' }}
      >
        {file.textSnippet}
      </div>
    );
  }
  return <SamplePageSvg kind={file.sampleKind || 'doc'} size="thumb" />;
}

export function FullFilePreview({
  file,
  pdfPage
}: {
  file: PreviewFilePayload;
  pdfPage?: PdfPageItem;
}) {
  const [renderedSrc, setRenderedSrc] = useState<string>('');
  const [pdfPageCount, setPdfPageCount] = useState<number>(1);
  const [renderFailed, setRenderFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const isDataImage = Boolean(file.previewUrl?.startsWith('data:image/'));
  const isBlobPdf = Boolean(
    !pdfPage &&
      file.mimeType === 'application/pdf' &&
      file.previewUrl &&
      file.previewUrl.startsWith('blob:')
  );

  useEffect(() => {
    let cancelled = false;
    setRenderedSrc('');
    setPdfPageCount(1);
    setRenderFailed(false);

    if (pdfPage) {
      setLoading(true);
      void renderPdfPagePreview(pdfPage, 900)
        .then((res) => {
          if (!cancelled) setRenderedSrc(res.dataUrl);
        })
        .catch(() => {
          if (!cancelled) setRenderFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (isBlobPdf && file.previewUrl) {
      setLoading(true);
      void (async () => {
        try {
          ensurePreviewPdfWorker();
          const task = pdfjsLib.getDocument({ url: file.previewUrl });
          const pdf = await task.promise;
          try {
            if (cancelled) return;
            setPdfPageCount(pdf.numPages);
            const firstPage = await pdf.getPage(1);
            const base = firstPage.getViewport({ scale: 1 });
            const scale = Math.min(2, 900 / Math.max(base.width, 1));
            const viewport = firstPage.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Kanvas tidak tersedia');
            await firstPage.render({ canvasContext: ctx, viewport }).promise;
            if (!cancelled) setRenderedSrc(canvas.toDataURL('image/png'));
          } finally {
            await pdf.destroy();
          }
        } catch {
          if (!cancelled) setRenderFailed(true);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    setLoading(false);
    return undefined;
  }, [pdfPage, isBlobPdf, file.previewUrl]);

  if (pdfPage) {
    const src = renderedSrc || file.thumbnailDataUrl || (isDataImage ? file.previewUrl : '');
    if (src) {
      return (
        <div
          className="rounded-[10px] border overflow-hidden flex flex-col items-center justify-center p-2 gap-2"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <img
            src={src}
            alt={`Pratinjau halaman ${file.name}`}
            width={420}
            height={560}
            className="max-w-full max-h-[62dvh] w-auto h-auto object-contain rounded-[6px] bg-white"
          />
          {loading && !renderedSrc && (
            <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Mempertajam pratinjau halaman...
            </span>
          )}
        </div>
      );
    }
    if (!renderFailed && loading) {
      return (
        <div
          className="rounded-[10px] border p-8 flex items-center justify-center text-xs"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)'
          }}
        >
          Memuat pratinjau halaman...
        </div>
      );
    }
  }

  if (file.previewUrl && (file.mimeType.startsWith('image/') || isDataImage)) {
    return (
      <div
        className="rounded-[10px] border overflow-hidden flex items-center justify-center p-2"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <img
          src={file.previewUrl}
          alt={`Pratinjau penuh ${file.name}`}
          width={420}
          height={420}
          className="max-w-full max-h-[62dvh] w-auto h-auto object-contain rounded-[6px]"
        />
      </div>
    );
  }

  if (isBlobPdf && file.previewUrl) {
    const src = renderedSrc || file.thumbnailDataUrl || '';
    if (src) {
      return (
        <div
          className="rounded-[10px] border overflow-hidden flex flex-col items-center justify-center p-2 gap-2"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <img
            src={src}
            alt={`Pratinjau halaman pertama ${file.name}`}
            width={420}
            height={560}
            className="max-w-full max-h-[58dvh] w-auto h-auto object-contain rounded-[6px] bg-white"
          />
          <div className="flex items-center justify-between gap-2 w-full px-1">
            <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              {pdfPageCount > 1
                ? `Menampilkan halaman 1 dari ${pdfPageCount}`
                : 'Pratinjau halaman PDF'}
            </span>
            <a
              href={file.previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary !min-h-[44px] !py-1 !px-3 !text-xs shrink-0"
            >
              Buka PDF
            </a>
          </div>
        </div>
      );
    }
    if (loading && !renderFailed) {
      return (
        <div
          className="rounded-[10px] border p-8 flex items-center justify-center text-xs"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)'
          }}
        >
          Memuat pratinjau PDF...
        </div>
      );
    }
    return (
      <div
        className="rounded-[10px] border p-6 flex flex-col items-center justify-center gap-3 text-center"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <SamplePageSvg kind="doc" size="full" />
        <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          Pratinjau langsung tidak tersedia untuk PDF ini.
        </span>
        <a
          href={file.previewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-secondary !text-xs"
        >
          Buka PDF di Tab Baru
        </a>
      </div>
    );
  }

  if (file.thumbnailDataUrl) {
    return (
      <div
        className="rounded-[10px] border overflow-hidden flex items-center justify-center p-2"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <img
          src={file.thumbnailDataUrl}
          alt={`Pratinjau halaman ${file.name}`}
          width={420}
          height={560}
          className="max-w-full max-h-[62dvh] w-auto h-auto object-contain rounded-[6px]"
        />
      </div>
    );
  }
  if (file.textSnippet) {
    return (
      <pre
        className="text-xs p-4 rounded-[10px] border whitespace-pre-wrap leading-relaxed font-mono-tabular max-h-[62dvh] overflow-y-auto"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        {file.textSnippet}
      </pre>
    );
  }
  return (
    <div
      className="rounded-[10px] border p-6 flex flex-col items-center justify-center gap-3"
      style={{
        background: 'var(--bg-canvas)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      <div
        className="rounded-[8px] overflow-hidden border"
        style={{
          borderColor: 'var(--border-control)',
          boxShadow: '0 6px 18px rgba(28,27,24,0.08)'
        }}
      >
        <SamplePageSvg kind={file.sampleKind || 'doc'} size="full" />
      </div>
      <span className="text-xs text-center" style={{ color: 'var(--ink-secondary)' }}>
        Pratinjau berkas. Unggah foto atau PDF asli untuk melihat tampilan penuhnya.
      </span>
    </div>
  );
}
