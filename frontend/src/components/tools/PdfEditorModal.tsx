import { useEffect, useRef, useState } from 'react';
import type {
  PdfAnnotation,
  PdfAnnotationType,
  PdfPageItem
} from '../../types/tools';
import { renderPdfPagePreview } from '../../tools';

type EditorMode =
  | 'select'
  | 'text'
  | 'signature'
  | 'highlight'
  | 'draw'
  | 'rect'
  | 'line'
  | 'arrow'
  | 'whiteout'
  | 'redact'
  | 'image';

interface PdfEditorModalProps {
  open: boolean;
  page: PdfPageItem | null;
  pageIndex: number;
  totalPages: number;
  onSaveAnnotations: (pageId: string, annotations: PdfAnnotation[]) => void;
  onClose: () => void;
}

const COLOR_SWATCHES = [
  { label: 'Hitam', value: '#1C1B18' },
  { label: 'Hijau Pandan', value: '#0F6B5B' },
  { label: 'Biru', value: '#1D4ED8' },
  { label: 'Merah', value: '#B42318' },
  { label: 'Kuning Stabilo', value: '#FACC15' }
];

const COMPACT_SWATCHES = COLOR_SWATCHES.slice(0, 4);

function nextAnnId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ann-${crypto.randomUUID()}`;
  }
  return `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function PdfEditorModal({
  open,
  page,
  pageIndex,
  totalPages,
  onSaveAnnotations,
  onClose
}: PdfEditorModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const sigUploadInputRef = useRef<HTMLInputElement | null>(null);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: 794,
    height: 1123
  });
  const [stageWidth, setStageWidth] = useState<number>(595.28);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [mode, setMode] = useState<EditorMode>('select');
  const [activeColor, setActiveColor] = useState('#1C1B18');
  const [fontSizePt, setFontSizePt] = useState(14);
  const [strokeWidth, setStrokeWidth] = useState(2.5);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  // Signature pad sub-modal state
  const [sigPadOpen, setSigPadOpen] = useState(false);
  const [sigDrawing, setSigDrawing] = useState(false);
  const [sigHasStroke, setSigHasStroke] = useState(false);

  // Pointer interaction state
  const dragStateRef = useRef<{
    kind: 'create' | 'move' | 'resize';
    startX: number;
    startY: number;
    annId: string;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origPoints?: Array<{ x: number; y: number }>;
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!editingTextId) return;
    requestAnimationFrame(() => {
      const el = textInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(0, el.value.length);
    });
  }, [editingTextId]);

  // Track rendered stage width via ResizeObserver for proportional text rendering
  useEffect(() => {
    const el = stageRef.current;
    if (!open || !el) return;
    const updateWidth = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setStageWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [open, page, loadingPreview]);

  // Sync draft annotations when opening a page
  useEffect(() => {
    if (!open || !page) return;
    setAnnotations(page.annotations ? page.annotations.map((a) => ({ ...a })) : []);
    setSelectedId(null);
    setEditingTextId(null);
    setMode('select');
    setSigPadOpen(false);
  }, [open, page]);

  // Render high-res upright preview of the page
  useEffect(() => {
    if (!open || !page) return;
    let cancelled = false;
    setLoadingPreview(true);
    void renderPdfPagePreview(page, 1000)
      .then((res) => {
        if (cancelled) return;
        setPreviewUrl(res.dataUrl);
        setPageDims({ width: res.width, height: res.height });
      })
      .catch(() => {
        if (cancelled) return;
        setPreviewUrl(page.thumbnailDataUrl || page.previewUrl || '');
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, page]);

  const selectAnnotation = (id: string | null) => {
    setSelectedId(id);
    if (!id) return;
    const found = annotations.find((a) => a.id === id);
    if (!found) return;
    if (found.color && found.type !== 'whiteout' && found.type !== 'redact') {
      setActiveColor(found.color);
    }
    if (found.type === 'text' && found.fontSizePt) {
      setFontSizePt(found.fontSizePt);
    }
    if (found.strokeWidth) {
      setStrokeWidth(found.strokeWidth);
    }
  };

  const applyColorChange = (color: string) => {
    setActiveColor(color);
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId) return a;
        if (a.type === 'whiteout' || a.type === 'redact' || a.type === 'signature' || a.type === 'image') {
          return a;
        }
        return { ...a, color };
      })
    );
  };

  const applyFontSizeChange = (size: number) => {
    setFontSizePt(size);
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) =>
        a.id === selectedId && a.type === 'text'
          ? { ...a, fontSizePt: size }
          : a
      )
    );
  };

  const applyStrokeWidthChange = (sw: number) => {
    setStrokeWidth(sw);
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) =>
        a.id === selectedId &&
        (a.type === 'draw' || a.type === 'rect' || a.type === 'line' || a.type === 'arrow')
          ? { ...a, strokeWidth: sw }
          : a
      )
    );
  };

  const stepSelectedFontSize = (delta: number) => {
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId || a.type !== 'text') return a;
        const cur = a.fontSizePt || 14;
        const step =
          delta < 0 ? (cur <= 12 ? -1 : -2) : cur < 12 ? 1 : 2;
        const nextPt = Math.min(72, Math.max(1, cur + step));
        setFontSizePt(nextPt);
        return { ...a, fontSizePt: nextPt };
      })
    );
  };

  const toggleSelectedBold = () => {
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId || a.type !== 'text') return a;
        return {
          ...a,
          fontWeight: a.fontWeight === 'bold' ? 'normal' : 'bold'
        };
      })
    );
  };

  const toggleSelectedItalic = () => {
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId || a.type !== 'text') return a;
        return {
          ...a,
          fontStyle: a.fontStyle === 'italic' ? 'normal' : 'italic'
        };
      })
    );
  };

  const stepSelectedStroke = (delta: number) => {
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId) return a;
        const nextSw = Math.min(10, Math.max(1, Number(((a.strokeWidth || 2) + delta).toFixed(1))));
        setStrokeWidth(nextSw);
        return { ...a, strokeWidth: nextSw };
      })
    );
  };

  const scaleSelectedBox = (factor: number) => {
    if (!selectedId) return;
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== selectedId) return a;
        const nextW = Math.min(1 - a.x, Math.max(0.04, a.width * factor));
        const nextH = Math.min(1 - a.y, Math.max(0.03, a.height * factor));
        const actualFactorX = nextW / Math.max(0.001, a.width);
        const actualFactorY = nextH / Math.max(0.001, a.height);
        const uniformFactor =
          a.type === 'signature' || a.type === 'image'
            ? Math.min(actualFactorX, actualFactorY)
            : undefined;
        const finalW = uniformFactor ? a.width * uniformFactor : nextW;
        const finalH = uniformFactor ? a.height * uniformFactor : nextH;
        const scaleX = finalW / Math.max(0.001, a.width);
        const scaleY = finalH / Math.max(0.001, a.height);
        const nextPoints = a.points?.map((p) => ({
          x: a.x + (p.x - a.x) * scaleX,
          y: a.y + (p.y - a.y) * scaleY
        }));
        return {
          ...a,
          width: finalW,
          height: finalH,
          points: nextPoints
        };
      })
    );
  };

  const toNorm = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || sigPadOpen) return;
    const targetEl = e.target as HTMLElement;
    const resizeHandleEl = targetEl.closest<HTMLElement>('[data-resize-handle]');
    const existingAnnEl = targetEl.closest<HTMLElement>('[data-ann-id]');

    if (mode === 'select') {
      if (resizeHandleEl) {
        const id = resizeHandleEl.dataset.resizeHandle || '';
        const found = annotations.find((a) => a.id === id);
        if (found) {
          e.stopPropagation();
          selectAnnotation(id);
          const pt = toNorm(e.clientX, e.clientY);
          dragStateRef.current = {
            kind: 'resize',
            startX: pt.x,
            startY: pt.y,
            annId: id,
            origX: found.x,
            origY: found.y,
            origW: found.width,
            origH: found.height,
            origPoints: found.points?.map((p) => ({ ...p }))
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        return;
      }

      if (existingAnnEl) {
        const id = existingAnnEl.dataset.annId || '';
        selectAnnotation(id);
        const found = annotations.find((a) => a.id === id);
        if (found && editingTextId !== id) {
          const pt = toNorm(e.clientX, e.clientY);
          dragStateRef.current = {
            kind: 'move',
            startX: pt.x,
            startY: pt.y,
            annId: id,
            origX: found.x,
            origY: found.y,
            origW: found.width,
            origH: found.height
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      } else {
        selectAnnotation(null);
        setEditingTextId(null);
      }
      return;
    }

    if (mode === 'signature') {
      setSigPadOpen(true);
      setSigHasStroke(false);
      return;
    }

    if (mode === 'image') {
      imageInputRef.current?.click();
      return;
    }

    const pt = toNorm(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (mode === 'text') {
      const id = nextAnnId();
      const newAnn: PdfAnnotation = {
        id,
        type: 'text',
        x: Math.min(0.72, pt.x),
        y: Math.min(0.9, pt.y),
        width: 0.28,
        height: 0.08,
        text: 'Tulis teks di sini',
        fontSizePt,
        fontWeight: 'normal',
        fontStyle: 'normal',
        color: activeColor
      };
      setAnnotations((prev) => [...prev, newAnn]);
      setSelectedId(id);
      setEditingTextId(id);
      setMode('select');
      return;
    }

    const id = nextAnnId();
    const annType: PdfAnnotationType = mode;
    const color =
      mode === 'highlight' && activeColor === '#1C1B18'
        ? '#FACC15'
        : mode === 'whiteout'
          ? '#FFFFFF'
          : mode === 'redact'
            ? '#0D0D0D'
            : activeColor;

    const newAnn: PdfAnnotation = {
      id,
      type: annType,
      x: pt.x,
      y: pt.y,
      width: 0.005,
      height: 0.005,
      color,
      strokeWidth,
      opacity: mode === 'highlight' ? 0.38 : 1,
      points:
        mode === 'draw' || mode === 'line' || mode === 'arrow'
          ? [pt, pt]
          : undefined
    };

    setAnnotations((prev) => [...prev, newAnn]);
    setSelectedId(id);
    dragStateRef.current = {
      kind: 'create',
      startX: pt.x,
      startY: pt.y,
      annId: id,
      origX: pt.x,
      origY: pt.y,
      origW: 0.005,
      origH: 0.005
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d) return;
    const pt = toNorm(e.clientX, e.clientY);

    if (d.kind === 'move') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
      setAnnotations((prev) =>
        prev.map((a) => {
          if (a.id !== d.annId) return a;
          const nextX = Math.min(1 - a.width, Math.max(0, d.origX + dx));
          const nextY = Math.min(1 - a.height, Math.max(0, d.origY + dy));
          if (a.points && a.points.length > 0) {
            const deltaX = nextX - a.x;
            const deltaY = nextY - a.y;
            return {
              ...a,
              x: nextX,
              y: nextY,
              points: a.points.map((p) => ({ x: p.x + deltaX, y: p.y + deltaY }))
            };
          }
          return { ...a, x: nextX, y: nextY };
        })
      );
      return;
    }

    if (d.kind === 'resize') {
      const dx = pt.x - d.startX;
      const dy = pt.y - d.startY;
      setAnnotations((prev) =>
        prev.map((a) => {
          if (a.id !== d.annId) return a;
          let nextW = Math.min(1 - d.origX, Math.max(0.04, d.origW + dx));
          let nextH = Math.min(1 - d.origY, Math.max(0.03, d.origH + dy));

          if (a.type === 'signature' || a.type === 'image') {
            const aspect = d.origH / Math.max(0.001, d.origW);
            const scaleByW = nextW / Math.max(0.001, d.origW);
            const scaleByH = nextH / Math.max(0.001, d.origH);
            const chosenScale = Math.abs(dx) >= Math.abs(dy) ? scaleByW : scaleByH;
            nextW = Math.min(1 - d.origX, Math.max(0.04, d.origW * chosenScale));
            nextH = nextW * aspect;
            if (d.origY + nextH > 1) {
              nextH = 1 - d.origY;
              nextW = nextH / Math.max(0.001, aspect);
            }
          }

          if (d.origPoints && d.origPoints.length > 0) {
            const sx = nextW / Math.max(0.001, d.origW);
            const sy = nextH / Math.max(0.001, d.origH);
            const nextPts = d.origPoints.map((p) => ({
              x: d.origX + (p.x - d.origX) * sx,
              y: d.origY + (p.y - d.origY) * sy
            }));
            return { ...a, width: nextW, height: nextH, points: nextPts };
          }

          return { ...a, width: nextW, height: nextH };
        })
      );
      return;
    }

    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.id !== d.annId) return a;
        if (a.type === 'draw') {
          const pts = [...(a.points || []), pt];
          const xs = pts.map((p) => p.x);
          const ys = pts.map((p) => p.y);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          return {
            ...a,
            x: minX,
            y: minY,
            width: Math.max(0.01, maxX - minX),
            height: Math.max(0.01, maxY - minY),
            points: pts
          };
        }
        if (a.type === 'line' || a.type === 'arrow') {
          const p0 = { x: d.startX, y: d.startY };
          const minX = Math.min(p0.x, pt.x);
          const minY = Math.min(p0.y, pt.y);
          return {
            ...a,
            x: minX,
            y: minY,
            width: Math.max(0.01, Math.abs(pt.x - p0.x)),
            height: Math.max(0.01, Math.abs(pt.y - p0.y)),
            points: [p0, pt]
          };
        }
        const minX = Math.min(d.startX, pt.x);
        const minY = Math.min(d.startY, pt.y);
        return {
          ...a,
          x: minX,
          y: minY,
          width: Math.max(0.02, Math.abs(pt.x - d.startX)),
          height: Math.max(0.02, Math.abs(pt.y - d.startY))
        };
      })
    );
  };

  const handleStagePointerUp = () => {
    dragStateRef.current = null;
  };

  const handleInsertImageFile = (
    file: File,
    asType: 'image' | 'signature' = 'image'
  ) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const aspect = img.height / Math.max(1, img.width);
        const w = asType === 'signature' ? 0.3 : 0.28;
        const h = Math.min(
          0.45,
          Math.max(
            0.08,
            w * aspect * (pageDims.width / Math.max(1, pageDims.height))
          )
        );
        const id = nextAnnId();
        setAnnotations((prev) => [
          ...prev,
          {
            id,
            type: asType,
            x: asType === 'signature' ? 0.34 : 0.36,
            y: asType === 'signature' ? 0.72 : 0.36,
            width: w,
            height: h,
            imageDataUrl: dataUrl
          }
        ]);
        setSelectedId(id);
        setSigPadOpen(false);
        setMode('select');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Signature pad drawing
  const startSigDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    ctx.strokeStyle = activeColor === '#FACC15' ? '#1C1B18' : activeColor;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
    setSigDrawing(true);
    setSigHasStroke(true);
    canvas.setPointerCapture(e.pointerId);
  };

  const moveSigDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!sigDrawing) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    ctx.lineTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
    ctx.stroke();
  };

  const endSigDraw = () => {
    setSigDrawing(false);
  };

  const clearSigPad = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSigHasStroke(false);
  };

  const applySignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas || !sigHasStroke) return;
    const dataUrl = canvas.toDataURL('image/png');
    const id = nextAnnId();
    setAnnotations((prev) => [
      ...prev,
      {
        id,
        type: 'signature',
        x: 0.34,
        y: 0.72,
        width: 0.3,
        height: 0.12,
        imageDataUrl: dataUrl
      }
    ]);
    setSelectedId(id);
    setSigPadOpen(false);
    setMode('select');
  };

  const selectedAnn = annotations.find((a) => a.id === selectedId) || null;
  const textScale = stageWidth / 595.28;

  const toolButtons: Array<{ id: EditorMode; label: string }> = [
    { id: 'select', label: 'Pilih & Geser' },
    { id: 'text', label: 'Teks' },
    { id: 'signature', label: 'Tanda Tangan' },
    { id: 'highlight', label: 'Stabilo' },
    { id: 'draw', label: 'Coret' },
    { id: 'rect', label: 'Kotak' },
    { id: 'line', label: 'Garis' },
    { id: 'arrow', label: 'Panah' },
    { id: 'whiteout', label: 'Tutup Putih' },
    { id: 'redact', label: 'Sensor Hitam' },
    { id: 'image', label: 'Sisip Gambar' }
  ];

  const toolLabelByType: Record<PdfAnnotationType, string> = {
    text: 'Teks',
    signature: 'Tanda Tangan',
    highlight: 'Stabilo',
    draw: 'Coret',
    rect: 'Kotak',
    line: 'Garis',
    arrow: 'Panah',
    whiteout: 'Tutup Putih',
    redact: 'Sensor Hitam',
    image: 'Sisip Gambar'
  };

  const handleSaveAndClose = () => {
    if (page) {
      onSaveAnnotations(page.id, annotations);
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      id="pdf-editor-dialog"
      className="pdf-editor-dialog"
      onClose={onClose}
      aria-labelledby="pdf-editor-title"
    >
      {page && (
        <div className="flex flex-col h-full min-h-0">
          {/* Top Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b shrink-0"
            style={{
              borderColor: 'var(--border-subtle)',
              background: 'var(--bg-surface)'
            }}
          >
            <div className="min-w-0 flex-1">
              <h2 id="pdf-editor-title" className="text-sm sm:text-base font-bold truncate">
                Edit Hal. {pageIndex + 1}/{totalPages}
                <span
                  className="hidden sm:inline font-normal"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {' '}
                  ({page.name})
                </span>
              </h2>
              <p className="hidden sm:block text-xs truncate" style={{ color: 'var(--ink-secondary)' }}>
                Pilih alat di bawah, lalu ketuk atau seret di atas halaman.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                className="btn-icon"
                disabled={annotations.length === 0}
                onClick={() => {
                  setAnnotations((prev) => prev.slice(0, -1));
                  setSelectedId(null);
                }}
                aria-label="Urungkan"
                title="Urungkan"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 14 4 9l5-5" />
                  <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
                </svg>
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={onClose}
                aria-label="Batal"
                title="Batal"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
              <button
                type="button"
                className="btn-primary btn-sm whitespace-nowrap"
                onClick={handleSaveAndClose}
              >
                Simpan ({annotations.length})
              </button>
            </div>
          </div>

          {/* Toolbar */}
          <div
            className="px-4 py-2 border-b space-y-2 shrink-0"
            style={{
              borderColor: 'var(--border-subtle)',
              background: 'var(--bg-canvas)'
            }}
          >
            <div className="pdf-editor-tools-row">
              {toolButtons.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  className="preset-btn !min-h-[44px] !py-1.5 !px-2.5 text-xs font-medium shrink-0 whitespace-nowrap"
                  aria-pressed={mode === btn.id}
                  onClick={() => {
                    setMode(btn.id);
                    if (btn.id === 'signature') {
                      setSigPadOpen(true);
                      setSigHasStroke(false);
                    } else if (btn.id === 'image') {
                      imageInputRef.current?.click();
                    }
                  }}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  Warna:
                </span>
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.value}
                    type="button"
                    aria-label={`Warna ${sw.label}`}
                    aria-pressed={activeColor === sw.value}
                    onClick={() => applyColorChange(sw.value)}
                    className="w-8 h-8 rounded-full border-2 shrink-0"
                    style={{
                      background: sw.value,
                      borderColor:
                        activeColor === sw.value
                          ? 'var(--accent)'
                          : 'var(--border-control)',
                      boxShadow:
                        activeColor === sw.value
                          ? '0 0 0 2px var(--accent-soft)'
                          : undefined
                    }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <label htmlFor="editor-font-size" className="visually-hidden">
                  Ukuran huruf
                </label>
                <select
                  id="editor-font-size"
                  value={fontSizePt}
                  onChange={(e) => applyFontSizeChange(Number(e.target.value))}
                  className="field-input !w-auto !min-h-[44px] !py-1 !px-2.5 sm:!text-xs"
                  aria-label="Ukuran huruf teks"
                >
                  {Array.from(
                    new Set([
                      1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 22, 28, 36, 48, 64, 72,
                      fontSizePt
                    ])
                  )
                    .sort((a, b) => a - b)
                    .map((pt) => (
                      <option key={pt} value={pt}>
                        {pt} pt
                      </option>
                    ))}
                </select>

                <label htmlFor="editor-stroke-width" className="visually-hidden">
                  Ketebalan garis
                </label>
                <select
                  id="editor-stroke-width"
                  value={strokeWidth}
                  onChange={(e) => applyStrokeWidthChange(Number(e.target.value))}
                  className="field-input !w-auto !min-h-[44px] !py-1 !px-2.5 sm:!text-xs"
                  aria-label="Ketebalan garis"
                >
                  <option value={1.5}>Garis Tipis</option>
                  <option value={2.5}>Garis Sedang</option>
                  <option value={4}>Garis Tebal</option>
                  <option value={6}>Garis Sangat Tebal</option>
                </select>
              </div>
            </div>
          </div>

          {/* Main Interactive Page Canvas Viewport Wrapper */}
          <div
            className="flex-1 min-h-0 relative overflow-hidden"
            style={{ background: 'var(--bg-muted)' }}
          >
            <div className="w-full h-full overflow-auto p-4 sm:p-6 pb-28 flex items-start justify-center">
              <div
                ref={stageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                className={`relative bg-white shadow-md select-none ${
                  mode === 'select' ? 'touch-pan-y' : 'touch-none'
                }`}
                style={{
                  width: 'min(100%, 720px)',
                  aspectRatio: `${pageDims.width} / ${pageDims.height}`,
                  cursor: mode === 'select' ? 'default' : 'crosshair'
                }}
              >
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt={`Halaman ${pageIndex + 1}`}
                    width={pageDims.width}
                    height={pageDims.height}
                    draggable={false}
                    className="w-full h-full object-contain pointer-events-none block"
                  />
                )}

                {loadingPreview && (
                  <div
                    className="absolute inset-0 flex items-center justify-center text-xs font-medium"
                    style={{ background: 'rgba(246, 244, 238, 0.75)' }}
                  >
                    Memuat pratinjau halaman...
                  </div>
                )}

                {/* SVG overlay for vector shapes/drawings/highlights */}
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  aria-hidden="true"
                >
                  {annotations.map((ann) => {
                    if (ann.type === 'rect') {
                      return (
                        <rect
                          key={ann.id}
                          x={ann.x * 1000}
                          y={ann.y * 1000}
                          width={ann.width * 1000}
                          height={ann.height * 1000}
                          fill="none"
                          stroke={ann.color || '#1C1B18'}
                          strokeWidth={(ann.strokeWidth || 2) * 2}
                        />
                      );
                    }
                    if (ann.type === 'whiteout' || ann.type === 'redact') {
                      return (
                        <rect
                          key={ann.id}
                          x={ann.x * 1000}
                          y={ann.y * 1000}
                          width={ann.width * 1000}
                          height={ann.height * 1000}
                          fill={ann.type === 'whiteout' ? '#FFFFFF' : '#0D0D0D'}
                        />
                      );
                    }
                    if (ann.type === 'highlight') {
                      return (
                        <rect
                          key={ann.id}
                          x={ann.x * 1000}
                          y={ann.y * 1000}
                          width={ann.width * 1000}
                          height={ann.height * 1000}
                          fill={ann.color || '#FACC15'}
                          fillOpacity={ann.opacity ?? 0.38}
                        />
                      );
                    }
                    if (ann.type === 'draw' && ann.points && ann.points.length > 1) {
                      const d = ann.points
                        .map(
                          (p, idx) =>
                            `${idx === 0 ? 'M' : 'L'} ${p.x * 1000} ${p.y * 1000}`
                        )
                        .join(' ');
                      return (
                        <path
                          key={ann.id}
                          d={d}
                          fill="none"
                          stroke={ann.color || '#1C1B18'}
                          strokeWidth={(ann.strokeWidth || 2) * 2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      );
                    }
                    if (
                      (ann.type === 'line' || ann.type === 'arrow') &&
                      ann.points &&
                      ann.points.length >= 2
                    ) {
                      const [p0, p1] = ann.points;
                      const x1 = p0.x * 1000;
                      const y1 = p0.y * 1000;
                      const x2 = p1.x * 1000;
                      const y2 = p1.y * 1000;
                      const angle = Math.atan2(y2 - y1, x2 - x1);
                      const headLen = 18;
                      const ax1 = x2 - headLen * Math.cos(angle - Math.PI / 6);
                      const ay1 = y2 - headLen * Math.sin(angle - Math.PI / 6);
                      const ax2 = x2 - headLen * Math.cos(angle + Math.PI / 6);
                      const ay2 = y2 - headLen * Math.sin(angle + Math.PI / 6);
                      return (
                        <g
                          key={ann.id}
                          stroke={ann.color || '#1C1B18'}
                          strokeWidth={(ann.strokeWidth || 2) * 2}
                          strokeLinecap="round"
                        >
                          <line x1={x1} y1={y1} x2={x2} y2={y2} />
                          {ann.type === 'arrow' && (
                            <>
                              <line x1={x2} y1={y2} x2={ax1} y2={ay1} />
                              <line x1={x2} y1={y2} x2={ax2} y2={ay2} />
                            </>
                          )}
                        </g>
                      );
                    }
                    return null;
                  })}
                </svg>

                {/* Interactive bounding boxes & text / image overlays */}
                {annotations.map((ann) => {
                  const isSelected = selectedId === ann.id;
                  const scaledFontPx = Math.max(1, (ann.fontSizePt || 14) * textScale);
                  return (
                    <div
                      key={ann.id}
                      data-ann-id={ann.id}
                      className="touch-none"
                      style={{
                        position: 'absolute',
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        width: `${Math.max(2, ann.width * 100)}%`,
                        height: `${Math.max(2, ann.height * 100)}%`,
                        outline: isSelected ? '2px dashed var(--accent)' : undefined,
                        cursor: mode === 'select' ? 'move' : 'inherit'
                      }}
                    >
                      {ann.type === 'text' && (
                        <div
                          onDoubleClick={() => setEditingTextId(ann.id)}
                          className="w-full h-full leading-tight whitespace-pre-wrap break-words"
                          style={{
                            fontSize: `${scaledFontPx}px`,
                            color: ann.color || '#1C1B18',
                            fontWeight: ann.fontWeight || 'normal',
                            fontStyle: ann.fontStyle || 'normal'
                          }}
                        >
                          {ann.text}
                        </div>
                      )}

                      {(ann.type === 'signature' || ann.type === 'image') &&
                        ann.imageDataUrl && (
                          <img
                            src={ann.imageDataUrl}
                            alt={
                              ann.type === 'signature'
                                ? 'Tanda tangan'
                                : 'Gambar sisipan'
                            }
                            draggable={false}
                            className="w-full h-full object-contain pointer-events-none"
                          />
                        )}

                      {isSelected && mode === 'select' && editingTextId !== ann.id && (
                        <button
                          type="button"
                          data-resize-handle={ann.id}
                          className="pdf-resize-handle"
                          aria-label="Ubah ukuran elemen"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Signature Pad Floating Sheet */}
              {sigPadOpen && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center p-4"
                  style={{ background: 'rgba(24, 23, 21, 0.5)' }}
                  role="dialog"
                  aria-label="Buat tanda tangan"
                >
                  <div
                    className="tool-card w-full max-w-md space-y-3"
                    style={{ boxShadow: 'var(--shadow-float)' }}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold">Gambar Tanda Tangan</h3>
                      <button
                        type="button"
                        className="btn-icon"
                        onClick={() => setSigPadOpen(false)}
                        aria-label="Tutup papan tanda tangan"
                      >
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      Tanda tangan di kotak putih di bawah, atau unggah gambar
                      tanda tanganmu.
                    </p>
                    <canvas
                      ref={sigCanvasRef}
                      width={420}
                      height={180}
                      onPointerDown={startSigDraw}
                      onPointerMove={moveSigDraw}
                      onPointerUp={endSigDraw}
                      onPointerCancel={endSigDraw}
                      className="w-full h-44 rounded-[10px] border bg-white touch-none cursor-crosshair"
                      style={{ borderColor: 'var(--border-control)' }}
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={clearSigPad}
                        >
                          Ulangi
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => sigUploadInputRef.current?.click()}
                        >
                          Unggah
                        </button>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => setSigPadOpen(false)}
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={!sigHasStroke}
                          onClick={applySignature}
                        >
                          Tempel
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {selectedAnn && (
              <div
                id="pdf-editor-selection-bar"
                className="pdf-editor-selection-bar"
                role="region"
                aria-label="Aksi elemen terpilih"
              >
                {/* Top row: label + deselect + delete */}
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-xs font-semibold truncate" style={{ color: 'var(--accent)' }}>
                    Elemen terpilih ({toolLabelByType[selectedAnn.type]})
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      className="btn-icon !min-h-[44px] !min-w-[44px]"
                      onClick={() => {
                        selectAnnotation(null);
                        setEditingTextId(null);
                      }}
                      aria-label="Selesai memilih"
                      title="Selesai memilih"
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
                    <button
                      type="button"
                      className="btn-icon-danger"
                      onClick={() => {
                        setAnnotations((prev) =>
                          prev.filter((a) => a.id !== selectedAnn.id)
                        );
                        setSelectedId(null);
                      }}
                      aria-label="Hapus elemen"
                      title="Hapus elemen"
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
                </div>

                {/* Control row: type-specific size/style/color steppers */}
                <div className="flex flex-wrap items-center gap-1.5 w-full">
                  {selectedAnn.type === 'text' &&
                    editingTextId === selectedAnn.id && (
                      <div className="flex items-start gap-2 w-full mb-1">
                        <textarea
                          ref={textInputRef}
                          id="pdf-editor-text-input"
                          rows={2}
                          autoFocus
                          value={selectedAnn.text || ''}
                          onFocus={(e) => {
                            const el = e.currentTarget;
                            requestAnimationFrame(() =>
                              el.setSelectionRange(0, el.value.length)
                            );
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAnnotations((prev) =>
                              prev.map((a) =>
                                a.id === selectedAnn.id ? { ...a, text: val } : a
                              )
                            );
                          }}
                          className="field-input !min-h-[44px] py-2 flex-1"
                          aria-label="Edit teks anotasi"
                        />
                        <button
                          type="button"
                          className="btn-primary btn-sm shrink-0"
                          onClick={() => setEditingTextId(null)}
                        >
                          Selesai
                        </button>
                      </div>
                    )}
                  {selectedAnn.type === 'text' && (
                    <>
                      <button
                        type="button"
                        className="btn-secondary btn-sm font-semibold"
                        onClick={() => stepSelectedFontSize(-2)}
                        aria-label="Perkecil huruf"
                      >
                        A-
                      </button>
                      <span className="font-mono-tabular text-xs font-semibold px-1">
                        {selectedAnn.fontSizePt || 14} pt
                      </span>
                      <button
                        type="button"
                        className="btn-secondary btn-sm font-semibold"
                        onClick={() => stepSelectedFontSize(2)}
                        aria-label="Perbesar huruf"
                      >
                        A+
                      </button>
                      <button
                        type="button"
                        className="preset-btn !min-h-[44px] !px-3 !py-1 text-xs font-bold"
                        aria-pressed={selectedAnn.fontWeight === 'bold'}
                        onClick={toggleSelectedBold}
                        aria-label="Tebalkan teks"
                      >
                        B
                      </button>
                      <button
                        type="button"
                        className="preset-btn !min-h-[44px] !px-3 !py-1 text-xs italic font-serif"
                        aria-pressed={selectedAnn.fontStyle === 'italic'}
                        onClick={toggleSelectedItalic}
                        aria-label="Miringkan teks"
                      >
                        I
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => setEditingTextId(selectedAnn.id)}
                        aria-label="Ubah teks"
                      >
                        <svg
                          width="14"
                          height="14"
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
                        <span>Edit</span>
                      </button>
                    </>
                  )}

                  {(selectedAnn.type === 'signature' ||
                    selectedAnn.type === 'image' ||
                    selectedAnn.type === 'rect' ||
                    selectedAnn.type === 'highlight' ||
                    selectedAnn.type === 'whiteout' ||
                    selectedAnn.type === 'redact' ||
                    selectedAnn.type === 'draw' ||
                    selectedAnn.type === 'line' ||
                    selectedAnn.type === 'arrow') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn-secondary btn-sm !min-w-[44px] font-bold"
                        onClick={() => scaleSelectedBox(0.85)}
                        aria-label="Perkecil ukuran elemen"
                      >
                        -
                      </button>
                      <span className="text-xs font-medium px-1">Ukuran</span>
                      <button
                        type="button"
                        className="btn-secondary btn-sm !min-w-[44px] font-bold"
                        onClick={() => scaleSelectedBox(1.15)}
                        aria-label="Perbesar ukuran elemen"
                      >
                        +
                      </button>
                    </div>
                  )}

                  {(selectedAnn.type === 'rect' ||
                    selectedAnn.type === 'draw' ||
                    selectedAnn.type === 'line' ||
                    selectedAnn.type === 'arrow') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => stepSelectedStroke(-1)}
                        aria-label="Tipiskan garis"
                        title="Tipiskan garis"
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <line x1="4" y1="12" x2="20" y2="12" />
                        </svg>
                        <span>-</span>
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm !min-w-[44px]"
                        onClick={() => stepSelectedStroke(1)}
                        aria-label="Tebalkan garis"
                        title="Tebalkan garis"
                      >
                        +
                      </button>
                    </div>
                  )}

                  {(selectedAnn.type === 'text' ||
                    selectedAnn.type === 'rect' ||
                    selectedAnn.type === 'highlight' ||
                    selectedAnn.type === 'draw' ||
                    selectedAnn.type === 'line' ||
                    selectedAnn.type === 'arrow') && (
                    <div className="flex items-center gap-1.5 ml-auto">
                      {COMPACT_SWATCHES.map((sw) => (
                        <button
                          key={`sel-${sw.value}`}
                          type="button"
                          aria-label={`Ubah warna ke ${sw.label}`}
                          aria-pressed={selectedAnn.color === sw.value}
                          onClick={() => applyColorChange(sw.value)}
                          className="w-7 h-7 rounded-full border-2 shrink-0"
                          style={{
                            background: sw.value,
                            borderColor:
                              selectedAnn.color === sw.value
                                ? 'var(--accent)'
                                : 'var(--border-control)'
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="visually-hidden"
            aria-label="Pilih gambar atau cap untuk disisipkan ke PDF"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleInsertImageFile(f, 'image');
              e.target.value = '';
            }}
          />

          <input
            ref={sigUploadInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="visually-hidden"
            aria-label="Unggah gambar tanda tangan"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleInsertImageFile(f, 'signature');
              e.target.value = '';
            }}
          />
        </div>
      )}
    </dialog>
  );
}
