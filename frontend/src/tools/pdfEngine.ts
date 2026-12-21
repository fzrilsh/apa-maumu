import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  convertOfficeToPdf,
  deleteRemoteFile,
  downloadRemoteBlob
} from '../lib/api';
import type {
  PdfAnnotation,
  PdfBuildOptions,
  PdfBuildResult,
  PdfImportProgress,
  PdfPageItem,
  PdfRotation
} from '../types/tools';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const OFFICE_EXT_RE = /\.(docx|pptx|xlsx|doc|ppt|xls)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const TEXT_EXT_RE = /\.(txt|md|markdown)$/i;

let workerInitialized = false;

function ensurePdfJsWorker(): void {
  if (!workerInitialized && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerInitialized = true;
  }
}

function makePageId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function hasBrowserDom(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function normalizeRotation(rotation?: number): PdfRotation {
  const mod = (((rotation || 0) % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar.'));
    img.src = src;
  });
}

async function renderImageThumbnail(file: File): Promise<string | undefined> {
  if (!hasBrowserDom()) return undefined;
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadHtmlImage(objectUrl);
      const imgW = img.naturalWidth || img.width;
      const imgH = img.naturalHeight || img.height;
      const maxThumb = 240;
      const scale = Math.min(1, maxThumb / Math.max(imgW, imgH, 1));
      const w = Math.max(1, Math.round(imgW * scale));
      const h = Math.max(1, Math.round(imgH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.8);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return undefined;
  }
}

async function renderPdfThumbnails(
  pdfBytes: Uint8Array,
  pageCount: number
): Promise<Array<string | undefined>> {
  const results: Array<string | undefined> = new Array(pageCount).fill(undefined);
  if (!hasBrowserDom()) return results;

  try {
    ensurePdfJsWorker();
    const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
    const pdf = await loadingTask.promise;
    try {
      const limit = Math.min(pageCount, pdf.numPages);
      for (let i = 1; i <= limit; i++) {
        const page = await pdf.getPage(i);
        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = 220;
        const scale = targetWidth / Math.max(baseViewport.width, 1);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        await page.render({ canvasContext: ctx, viewport }).promise;
        results[i - 1] = canvas.toDataURL('image/jpeg', 0.78);
      }
    } finally {
      await pdf.destroy();
    }
  } catch {
    // Graceful fallback without thumbnails if renderer unavailable
  }
  return results;
}

async function importPdfBytesAsPages(
  bytes: Uint8Array,
  fileName: string,
  sourceKind: 'pdf' | 'office',
  mimeType: string
): Promise<PdfPageItem[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch {
    throw new Error(
      `File "${fileName}" terkunci kata sandi atau rusak sehingga belum bisa dibuka.`
    );
  }

  const pageCount = doc.getPageCount();
  if (pageCount === 0) {
    throw new Error(`File "${fileName}" tidak memiliki halaman.`);
  }

  const thumbnails = await renderPdfThumbnails(bytes, pageCount);
  const perPageApproxBytes = Math.max(1, Math.round(bytes.byteLength / pageCount));
  const pages: PdfPageItem[] = [];

  for (let i = 0; i < pageCount; i++) {
    const labelBase = sourceKind === 'office' ? 'Dokumen Office' : 'PDF';
    pages.push({
      id: makePageId(sourceKind),
      name: pageCount > 1 ? `${fileName} (Hal. ${i + 1})` : fileName,
      typeLabel: `${labelBase} Hal. ${i + 1}`,
      sourceKind,
      mimeType,
      sizeBytes: perPageApproxBytes,
      thumbnailDataUrl: thumbnails[i],
      previewUrl: thumbnails[i],
      pdfBytes: bytes,
      pageIndex: i,
      rotation: 0,
      annotations: []
    });
  }

  return pages;
}

export function createBlankPdfPage(): PdfPageItem {
  return {
    id: makePageId('blank'),
    name: 'Halaman Kosong',
    typeLabel: 'Halaman Kosong',
    sourceKind: 'blank',
    mimeType: 'application/pdf',
    sizeBytes: 512,
    rotation: 0,
    annotations: []
  };
}

export async function importPdfPages(
  files: File[],
  onProgress?: (p: PdfImportProgress) => void,
  turnstileToken?: string
): Promise<PdfPageItem[]> {
  if (!files.length) {
    return [];
  }

  const allPages: PdfPageItem[] = [];
  const total = files.length;

  for (let idx = 0; idx < total; idx++) {
    const file = files[idx];
    const name = file.name || `berkas-${idx + 1}`;
    onProgress?.({
      stage: `Menyiapkan ${name}...`,
      current: idx + 1,
      total
    });

    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(name);
    const isOffice =
      OFFICE_EXT_RE.test(name) ||
      file.type.includes('wordprocessingml') ||
      file.type.includes('presentationml') ||
      file.type.includes('spreadsheetml') ||
      file.type === 'application/msword';
    const isImage =
      file.type.startsWith('image/') || IMAGE_EXT_RE.test(name);
    const isText =
      file.type.startsWith('text/') || TEXT_EXT_RE.test(name);

    if (isPdf) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pages = await importPdfBytesAsPages(bytes, name, 'pdf', 'application/pdf');
      allPages.push(...pages);
      continue;
    }

    if (isOffice) {
      onProgress?.({
        stage: `Mengubah ${name} ke halaman PDF...`,
        current: idx + 1,
        total
      });
      const workerRes = await convertOfficeToPdf(file, turnstileToken);
      const pdfBlob = await downloadRemoteBlob(workerRes.download_url);
      // Clean up temporary server file immediately once downloaded to browser memory
      deleteRemoteFile(workerRes.delete_url).catch(() => {});
      const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
      const pages = await importPdfBytesAsPages(bytes, name, 'office', 'application/pdf');
      allPages.push(...pages);
      continue;
    }

    if (isImage) {
      const thumb = await renderImageThumbnail(file);
      const previewUrl = hasBrowserDom() ? URL.createObjectURL(file) : undefined;
      allPages.push({
        id: makePageId('img'),
        name,
        typeLabel: 'Gambar',
        sourceKind: 'image',
        mimeType: file.type || 'image/jpeg',
        sizeBytes: file.size,
        thumbnailDataUrl: thumb,
        previewUrl,
        imageFile: file,
        rotation: 0,
        annotations: []
      });
      continue;
    }

    if (isText) {
      const textContent = await file.text();
      allPages.push({
        id: makePageId('txt'),
        name,
        typeLabel: 'Teks',
        sourceKind: 'text',
        mimeType: file.type || 'text/plain',
        sizeBytes: file.size,
        textContent,
        rotation: 0,
        annotations: []
      });
      continue;
    }

    throw new Error(
      `Format file "${name}" belum didukung. Gunakan PDF, gambar (JPG/PNG/WebP), teks, atau Office (.docx/.pptx/.xlsx).`
    );
  }

  return allPages;
}

export async function createTextPdfPage(
  text: string,
  title?: string
): Promise<PdfPageItem> {
  const clean = text.trim();
  if (!clean) {
    throw new Error('Masukkan teks yang ingin dijadikan halaman PDF terlebih dahulu ya.');
  }
  const label = title?.trim() || 'Catatan Teks';
  const sizeBytes = new TextEncoder().encode(clean).byteLength;

  return {
    id: makePageId('txt'),
    name: label,
    typeLabel: 'Teks',
    sourceKind: 'text',
    mimeType: 'text/plain',
    sizeBytes,
    textContent: clean,
    rotation: 0,
    annotations: []
  };
}

function rotateCanvasClockwise(
  source: HTMLCanvasElement,
  rotation: PdfRotation
): HTMLCanvasElement {
  if (rotation === 0) return source;
  const swap = rotation === 90 || rotation === 270;
  const rotated = document.createElement('canvas');
  rotated.width = swap ? source.height : source.width;
  rotated.height = swap ? source.width : source.height;

  const ctx = rotated.getContext('2d');
  if (!ctx) return source;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rotated.width, rotated.height);
  ctx.translate(rotated.width / 2, rotated.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return rotated;
}

function drawWrappedCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxY: number
): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return y + lineHeight;
  }
  let line = '';
  let cursorY = y;

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) {
        if (cursorY > maxY) return cursorY;
        ctx.fillText(line, x, cursorY);
        cursorY += lineHeight;
      }
      line = word;
    }
  }
  if (line && cursorY <= maxY) {
    ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
  }
  return cursorY;
}

export async function renderPdfPagePreview(
  page: PdfPageItem,
  targetWidth = 1000
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!hasBrowserDom()) {
    throw new Error('Pratinjau halaman PDF hanya bisa dirender di browser.');
  }

  const safeTargetW = Math.max(180, Math.min(2000, Math.round(targetWidth)));
  const rotation = normalizeRotation(page.rotation);
  let baseCanvas: HTMLCanvasElement;

  if ((page.sourceKind === 'pdf' || page.sourceKind === 'office') && page.pdfBytes) {
    ensurePdfJsWorker();
    const pdf = await pdfjsLib.getDocument({ data: page.pdfBytes.slice() }).promise;
    try {
      const oneBasedIdx = Math.min(pdf.numPages, Math.max(1, (page.pageIndex ?? 0) + 1));
      const pdfPage = await pdf.getPage(oneBasedIdx);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const scale = safeTargetW / Math.max(baseViewport.width, 1);
      const viewport = pdfPage.getViewport({ scale });

      baseCanvas = document.createElement('canvas');
      baseCanvas.width = Math.max(1, Math.round(viewport.width));
      baseCanvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = baseCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Gagal menyiapkan kanvas pratinjau halaman.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, baseCanvas.width, baseCanvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    } finally {
      await pdf.destroy();
    }
  } else if (page.sourceKind === 'image' && page.imageFile) {
    const objectUrl = URL.createObjectURL(page.imageFile);
    try {
      const img = await loadHtmlImage(objectUrl);
      const imgW = img.naturalWidth || img.width;
      const imgH = img.naturalHeight || img.height;
      const isLandscape = imgW > imgH * 1.15;
      const pageRatio = isLandscape ? A4_WIDTH / A4_HEIGHT : A4_HEIGHT / A4_WIDTH;
      const w = safeTargetW;
      const h = Math.round(w * pageRatio);

      baseCanvas = document.createElement('canvas');
      baseCanvas.width = w;
      baseCanvas.height = h;
      const ctx = baseCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Gagal menyiapkan kanvas pratinjau gambar.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      const margin = Math.round(w * (24 / A4_WIDTH));
      const availW = w - margin * 2;
      const availH = h - margin * 2;
      const imgScale = Math.min(availW / Math.max(imgW, 1), availH / Math.max(imgH, 1));
      const drawW = imgW * imgScale;
      const drawH = imgH * imgScale;
      ctx.drawImage(img, (w - drawW) / 2, (h - drawH) / 2, drawW, drawH);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } else if (page.sourceKind === 'text') {
    const w = safeTargetW;
    const h = Math.round(w * (A4_HEIGHT / A4_WIDTH));
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = w;
    baseCanvas.height = h;
    const ctx = baseCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan kanvas pratinjau teks.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    const scale = w / A4_WIDTH;
    const margin = 48 * scale;
    const maxW = w - margin * 2;
    const maxY = h - margin;
    let cursorY = margin + 16 * scale;
    ctx.fillStyle = '#1C1C1C';
    ctx.textBaseline = 'top';

    const lines = (page.textContent || '').split(/\r?\n/);
    for (const rawLine of lines) {
      if (cursorY > maxY) break;
      const trimmed = rawLine.trim();
      let fontSize = 11 * scale;
      let lineHeight = 16 * scale;
      let fontPrefix = '';
      let textToRender = rawLine;

      if (trimmed.startsWith('# ')) {
        fontPrefix = 'bold ';
        fontSize = 16 * scale;
        lineHeight = 24 * scale;
        textToRender = trimmed.slice(2);
      } else if (trimmed.startsWith('## ')) {
        fontPrefix = 'bold ';
        fontSize = 13 * scale;
        lineHeight = 20 * scale;
        textToRender = trimmed.slice(3);
      } else if (trimmed.startsWith('### ')) {
        fontPrefix = 'bold ';
        fontSize = 11.5 * scale;
        lineHeight = 18 * scale;
        textToRender = trimmed.slice(4);
      } else if (/^[-*]\s+/.test(trimmed)) {
        textToRender = `- ${trimmed.replace(/^[-*]\s+/, '')}`;
      }

      ctx.font = `${fontPrefix}${Math.round(fontSize)}px Helvetica, Arial, sans-serif`;
      cursorY = drawWrappedCanvasText(
        ctx,
        textToRender,
        margin,
        cursorY,
        maxW,
        lineHeight,
        maxY
      );
    }
  } else {
    // Blank A4 page
    const w = safeTargetW;
    const h = Math.round(w * (A4_HEIGHT / A4_WIDTH));
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = w;
    baseCanvas.height = h;
    const ctx = baseCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    }
  }

  const finalCanvas = rotateCanvasClockwise(baseCanvas, rotation);
  return {
    dataUrl: finalCanvas.toDataURL('image/png'),
    width: finalCanvas.width,
    height: finalCanvas.height
  };
}

function sanitizeWinAnsiText(input: string): string {
  return input
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function parseHexColor(hex?: string, fallback = { r: 0.08, g: 0.08, b: 0.08 }) {
  if (!hex) return rgb(fallback.r, fallback.g, fallback.b);
  const cleaned = hex.trim().replace(/^#/, '');
  let rHex = '';
  let gHex = '';
  let bHex = '';
  if (cleaned.length === 3) {
    rHex = cleaned[0] + cleaned[0];
    gHex = cleaned[1] + cleaned[1];
    bHex = cleaned[2] + cleaned[2];
  } else if (cleaned.length === 6) {
    rHex = cleaned.slice(0, 2);
    gHex = cleaned.slice(2, 4);
    bHex = cleaned.slice(4, 6);
  } else {
    return rgb(fallback.r, fallback.g, fallback.b);
  }
  const r = parseInt(rHex, 16);
  const g = parseInt(gHex, 16);
  const b = parseInt(bHex, 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) {
    return rgb(fallback.r, fallback.g, fallback.b);
  }
  return rgb(r / 255, g / 255, b / 255);
}

function dataUrlToImageBytes(
  dataUrl: string
): { kind: 'png' | 'jpg'; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    kind: mime === 'image/png' ? 'png' : 'jpg',
    bytes
  };
}

export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (offset + 2 > bytes.length) break;

    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;

    if (marker === 0xe1 && segmentLength >= 16) {
      const headerStart = offset + 2;
      // Check "Exif\0\0"
      if (
        bytes[headerStart] === 0x45 &&
        bytes[headerStart + 1] === 0x78 &&
        bytes[headerStart + 2] === 0x69 &&
        bytes[headerStart + 3] === 0x66 &&
        bytes[headerStart + 4] === 0x00 &&
        bytes[headerStart + 5] === 0x00
      ) {
        const tiffStart = headerStart + 6;
        const segmentEnd = offset + segmentLength;
        if (tiffStart + 8 <= segmentEnd) {
          const b0 = bytes[tiffStart];
          const b1 = bytes[tiffStart + 1];
          const littleEndian =
            b0 === 0x49 && b1 === 0x49 ? true : b0 === 0x4d && b1 === 0x4d ? false : null;

          if (littleEndian !== null && view.getUint16(tiffStart + 2, littleEndian) === 0x002a) {
            const ifd0Offset = view.getUint32(tiffStart + 4, littleEndian);
            const ifdStart = tiffStart + ifd0Offset;
            if (ifdStart >= tiffStart && ifdStart + 2 <= segmentEnd) {
              const entryCount = view.getUint16(ifdStart, littleEndian);
              for (let i = 0; i < entryCount; i++) {
                const entryOffset = ifdStart + 2 + i * 12;
                if (entryOffset + 12 > segmentEnd) break;
                if (view.getUint16(entryOffset, littleEndian) === 0x0112) {
                  const val = view.getUint16(entryOffset + 8, littleEndian);
                  return val >= 1 && val <= 8 ? val : 1;
                }
              }
            }
          }
        }
      }
    }

    offset += segmentLength;
  }

  return 1;
}

function exifOrientationToCwRotation(orientation: number): PdfRotation {
  switch (orientation) {
    case 6:
    case 5:
      return 90;
    case 3:
      return 180;
    case 8:
    case 7:
      return 270;
    default:
      return 0;
  }
}

async function normalizeJpegInBrowser(file: File): Promise<Uint8Array> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const w = Math.max(1, bitmap.width);
      const h = Math.max(1, bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Gagal menyiapkan kanvas gambar.');
      }
      ctx.drawImage(bitmap, 0, 0, w, h);
      const jpgBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan gambar.'))),
          'image/jpeg',
          0.92
        );
      });
      return new Uint8Array(await jpgBlob.arrayBuffer());
    } finally {
      bitmap.close();
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const w = Math.max(1, img.naturalWidth || img.width);
    const h = Math.max(1, img.naturalHeight || img.height);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan kanvas gambar.');
    }
    ctx.drawImage(img, 0, 0, w, h);
    const jpgBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan gambar.'))),
        'image/jpeg',
        0.92
      );
    });
    return new Uint8Array(await jpgBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function imageFileToEmbeddableBytes(
  file: File
): Promise<{ kind: 'jpg' | 'png'; bytes: Uint8Array; exifRotation: PdfRotation }> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const lower = file.name.toLowerCase();
  const isJpg = file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
  const isPng = file.type === 'image/png' || lower.endsWith('.png');

  if (isJpg) {
    const exifOrientation = readJpegExifOrientation(rawBytes);
    if (exifOrientation === 1) {
      return { kind: 'jpg', bytes: rawBytes, exifRotation: 0 };
    }
    if (hasBrowserDom()) {
      try {
        const normalizedBytes = await normalizeJpegInBrowser(file);
        return { kind: 'jpg', bytes: normalizedBytes, exifRotation: 0 };
      } catch {
        return {
          kind: 'jpg',
          bytes: rawBytes,
          exifRotation: exifOrientationToCwRotation(exifOrientation)
        };
      }
    }
    return {
      kind: 'jpg',
      bytes: rawBytes,
      exifRotation: exifOrientationToCwRotation(exifOrientation)
    };
  }
  if (isPng) return { kind: 'png', bytes: rawBytes, exifRotation: 0 };

  // Convert WebP or other browser-decodable image formats via Canvas
  if (!hasBrowserDom()) {
    throw new Error(`Format gambar "${file.name}" membutuhkan browser untuk konversi.`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || img.width);
    canvas.height = Math.max(1, img.naturalHeight || img.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan gambar untuk disusun ke PDF.');
    }
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal mengonversi gambar.'))),
        'image/png'
      );
    });
    return {
      kind: 'png',
      bytes: new Uint8Array(await pngBlob.arrayBuffer()),
      exifRotation: 0
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function wrapTextToWidth(
  text: string,
  maxWidth: number,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  fontSize: number
): string[] {
  const clean = sanitizeWinAnsiText(text);
  if (!clean.trim()) return [''];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface FontRegistry {
  regular?: PDFFont;
  bold?: PDFFont;
  italic?: PDFFont;
  boldItalic?: PDFFont;
}

async function getAnnotationFont(
  pdfDoc: PDFDocument,
  registry: FontRegistry,
  weight?: 'normal' | 'bold',
  style?: 'normal' | 'italic'
): Promise<PDFFont> {
  const isBold = weight === 'bold';
  const isItalic = style === 'italic';
  if (isBold && isItalic) {
    if (!registry.boldItalic) {
      registry.boldItalic = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);
    }
    return registry.boldItalic;
  }
  if (isBold) {
    if (!registry.bold) {
      registry.bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    }
    return registry.bold;
  }
  if (isItalic) {
    if (!registry.italic) {
      registry.italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    }
    return registry.italic;
  }
  if (!registry.regular) {
    registry.regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  }
  return registry.regular;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

async function applyAnnotationsToPage(
  mergedPdf: PDFDocument,
  page: PDFPage,
  annotations: PdfAnnotation[],
  fonts: FontRegistry
): Promise<void> {
  if (!annotations.length) return;
  const pageW = page.getWidth();
  const pageH = page.getHeight();

  for (const ann of annotations) {
    const nx = clamp01(ann.x);
    const ny = clamp01(ann.y);
    const nw = Math.max(0.002, Math.min(1 - nx, ann.width));
    const nh = Math.max(0.002, Math.min(1 - ny, ann.height));
    const pdfX = nx * pageW;
    const pdfW = nw * pageW;
    const pdfH = nh * pageH;
    const pdfY = pageH - (ny + nh) * pageH;

    switch (ann.type) {
      case 'whiteout': {
        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          color: rgb(1, 1, 1),
          opacity: 1
        });
        break;
      }

      case 'redact': {
        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          color: rgb(0.05, 0.05, 0.05),
          opacity: 1
        });
        break;
      }

      case 'highlight': {
        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          color: parseHexColor(ann.color, { r: 0.99, g: 0.88, b: 0.28 }),
          opacity: ann.opacity ?? 0.38
        });
        break;
      }

      case 'rect': {
        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          borderColor: parseHexColor(ann.color, { r: 0.06, g: 0.42, b: 0.36 }),
          borderWidth: ann.strokeWidth ?? 2,
          opacity: ann.opacity ?? 1
        });
        break;
      }

      case 'line':
      case 'arrow': {
        const pts =
          ann.points && ann.points.length >= 2
            ? [ann.points[0], ann.points[ann.points.length - 1]]
            : [
                { x: nx, y: ny + nh },
                { x: nx + nw, y: ny }
              ];
        const x1 = clamp01(pts[0].x) * pageW;
        const y1 = pageH - clamp01(pts[0].y) * pageH;
        const x2 = clamp01(pts[1].x) * pageW;
        const y2 = pageH - clamp01(pts[1].y) * pageH;
        const strokeColor = parseHexColor(ann.color, { r: 0.06, g: 0.42, b: 0.36 });
        const thickness = ann.strokeWidth ?? 2;

        page.drawLine({
          start: { x: x1, y: y1 },
          end: { x: x2, y: y2 },
          thickness,
          color: strokeColor,
          opacity: ann.opacity ?? 1
        });

        if (ann.type === 'arrow') {
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const headLen = Math.max(8, Math.min(18, thickness * 5));
          const spread = (28 * Math.PI) / 180;
          const ax1 = x2 - headLen * Math.cos(angle - spread);
          const ay1 = y2 - headLen * Math.sin(angle - spread);
          const ax2 = x2 - headLen * Math.cos(angle + spread);
          const ay2 = y2 - headLen * Math.sin(angle + spread);

          page.drawLine({
            start: { x: x2, y: y2 },
            end: { x: ax1, y: ay1 },
            thickness,
            color: strokeColor,
            opacity: ann.opacity ?? 1
          });
          page.drawLine({
            start: { x: x2, y: y2 },
            end: { x: ax2, y: ay2 },
            thickness,
            color: strokeColor,
            opacity: ann.opacity ?? 1
          });
        }
        break;
      }

      case 'draw': {
        const pts = ann.points || [];
        if (pts.length < 2) break;
        const strokeColor = parseHexColor(ann.color, { r: 0.1, g: 0.1, b: 0.1 });
        const thickness = ann.strokeWidth ?? 2;
        for (let i = 1; i < pts.length; i++) {
          page.drawLine({
            start: {
              x: clamp01(pts[i - 1].x) * pageW,
              y: pageH - clamp01(pts[i - 1].y) * pageH
            },
            end: {
              x: clamp01(pts[i].x) * pageW,
              y: pageH - clamp01(pts[i].y) * pageH
            },
            thickness,
            color: strokeColor,
            opacity: ann.opacity ?? 1
          });
        }
        break;
      }

      case 'text': {
        const text = ann.text || '';
        if (!text.trim()) break;
        const font = await getAnnotationFont(
          mergedPdf,
          fonts,
          ann.fontWeight,
          ann.fontStyle
        );
        const fontSize = Math.max(1, Math.min(72, ann.fontSizePt ?? 12));
        const lineHeight = fontSize * 1.3;
        const textColor = parseHexColor(ann.color, { r: 0.08, g: 0.08, b: 0.08 });
        let cursorY = pageH - ny * pageH - fontSize;
        const minY = pdfY - fontSize * 0.2;

        const rawLines = text.split(/\r?\n/);
        for (const rawLine of rawLines) {
          const wrapped = wrapTextToWidth(rawLine, Math.max(20, pdfW), font, fontSize);
          for (const line of wrapped) {
            if (cursorY < minY) break;
            if (line.length > 0) {
              page.drawText(line, {
                x: pdfX,
                y: cursorY,
                size: fontSize,
                font,
                color: textColor,
                opacity: ann.opacity ?? 1
              });
            }
            cursorY -= lineHeight;
          }
        }
        break;
      }

      case 'signature':
      case 'image': {
        if (!ann.imageDataUrl) break;
        const decoded = dataUrlToImageBytes(ann.imageDataUrl);
        if (!decoded) break;
        const embeddedImg =
          decoded.kind === 'png'
            ? await mergedPdf.embedPng(decoded.bytes)
            : await mergedPdf.embedJpg(decoded.bytes);
        page.drawImage(embeddedImg, {
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          opacity: ann.opacity ?? 1
        });
        break;
      }
    }
  }
}

export async function buildMergedPdf(
  pages: PdfPageItem[],
  outputNameOrOptions?: string | PdfBuildOptions
): Promise<PdfBuildResult> {
  if (!pages.length) {
    throw new Error('Tambahkan minimal satu file atau halaman terlebih dahulu ya.');
  }

  const opts: PdfBuildOptions =
    typeof outputNameOrOptions === 'string'
      ? { outputName: outputNameOrOptions }
      : outputNameOrOptions || {};

  const mergedPdf = await PDFDocument.create();
  const sourceDocCache = new Map<Uint8Array, PDFDocument>();
  const fonts: FontRegistry = {};
  const builtPages: PDFPage[] = [];

  for (const item of pages) {
    const rotation = normalizeRotation(item.rotation);
    const annotations = item.annotations || [];
    let outPage: PDFPage;

    if ((item.sourceKind === 'pdf' || item.sourceKind === 'office') && item.pdfBytes) {
      let srcDoc = sourceDocCache.get(item.pdfBytes);
      if (!srcDoc) {
        srcDoc = await PDFDocument.load(item.pdfBytes, { ignoreEncryption: false });
        sourceDocCache.set(item.pdfBytes, srcDoc);
      }
      const targetIdx = item.pageIndex ?? 0;
      if (targetIdx < 0 || targetIdx >= srcDoc.getPageCount()) {
        throw new Error(`Halaman "${item.name}" tidak ditemukan di dokumen sumber.`);
      }

      const srcPage = srcDoc.getPage(targetIdx);
      const srcAngle = normalizeRotation(srcPage.getRotation().angle);
      const totalCw = normalizeRotation(srcAngle + rotation);
      const rawSize = srcPage.getSize();
      const isSwapped = totalCw === 90 || totalCw === 270;
      const uprightW = isSwapped ? rawSize.height : rawSize.width;
      const uprightH = isSwapped ? rawSize.width : rawSize.height;
      const a4TargetW = uprightW > uprightH ? A4_HEIGHT : A4_WIDTH;
      const a4TargetH = uprightW > uprightH ? A4_WIDTH : A4_HEIGHT;
      const needsA4Scale =
        Boolean(opts.normalizeToA4) &&
        (Math.abs(uprightW - a4TargetW) > 12 || Math.abs(uprightH - a4TargetH) > 12);
      const needsEmbed =
        needsA4Scale || rotation !== 0 || (srcAngle !== 0 && annotations.length > 0);

      if (!needsEmbed) {
        const [copiedPage] = await mergedPdf.copyPages(srcDoc, [targetIdx]);
        outPage = mergedPdf.addPage(copiedPage);
      } else {
        const w = rawSize.width;
        const h = rawSize.height;
        const hasContents = Boolean(srcPage.node.Contents());

        if (needsA4Scale) {
          outPage = mergedPdf.addPage([a4TargetW, a4TargetH]);
          if (hasContents) {
            const embedded = await mergedPdf.embedPage(srcPage);
            const scale = Math.min(
              a4TargetW / Math.max(uprightW, 1),
              a4TargetH / Math.max(uprightH, 1)
            );
            const padX = (a4TargetW - uprightW * scale) / 2;
            const padY = (a4TargetH - uprightH * scale) / 2;

            if (totalCw === 90) {
              outPage.drawPage(embedded, {
                x: padX,
                y: a4TargetH - padY,
                xScale: scale,
                yScale: scale,
                rotate: degrees(-90)
              });
            } else if (totalCw === 180) {
              outPage.drawPage(embedded, {
                x: a4TargetW - padX,
                y: a4TargetH - padY,
                xScale: scale,
                yScale: scale,
                rotate: degrees(180)
              });
            } else if (totalCw === 270) {
              outPage.drawPage(embedded, {
                x: a4TargetW - padX,
                y: padY,
                xScale: scale,
                yScale: scale,
                rotate: degrees(90)
              });
            } else {
              outPage.drawPage(embedded, {
                x: padX,
                y: padY,
                xScale: scale,
                yScale: scale
              });
            }
          }
        } else if (!hasContents) {
          // Empty source PDF page has no Contents stream; create upright rotated blank dimensions
          outPage = mergedPdf.addPage([uprightW, uprightH]);
        } else {
          const embedded = await mergedPdf.embedPage(srcPage);

          if (totalCw === 90) {
            outPage = mergedPdf.addPage([h, w]);
            outPage.drawPage(embedded, { x: 0, y: w, rotate: degrees(-90) });
          } else if (totalCw === 180) {
            outPage = mergedPdf.addPage([w, h]);
            outPage.drawPage(embedded, { x: w, y: h, rotate: degrees(180) });
          } else if (totalCw === 270) {
            outPage = mergedPdf.addPage([h, w]);
            outPage.drawPage(embedded, { x: h, y: 0, rotate: degrees(90) });
          } else {
            outPage = mergedPdf.addPage([w, h]);
            outPage.drawPage(embedded, { x: 0, y: 0, rotate: degrees(0) });
          }
        }
      }
    } else if (item.sourceKind === 'image' && item.imageFile) {
      const { kind, bytes, exifRotation } = await imageFileToEmbeddableBytes(item.imageFile);
      const effectiveRotation = normalizeRotation(rotation + exifRotation);
      const embedded =
        kind === 'jpg'
          ? await mergedPdf.embedJpg(bytes)
          : await mergedPdf.embedPng(bytes);

      const isLandscape = embedded.width > embedded.height * 1.15;
      const baseW = isLandscape ? A4_HEIGHT : A4_WIDTH;
      const baseH = isLandscape ? A4_WIDTH : A4_HEIGHT;
      const margin = 24;
      const availW = baseW - margin * 2;
      const availH = baseH - margin * 2;
      const scale = Math.min(availW / embedded.width, availH / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;

      const swap = effectiveRotation === 90 || effectiveRotation === 270;
      const pageW = swap ? baseH : baseW;
      const pageH = swap ? baseW : baseH;
      outPage = mergedPdf.addPage([pageW, pageH]);

      if (effectiveRotation === 0) {
        outPage.drawImage(embedded, {
          x: (baseW - drawW) / 2,
          y: (baseH - drawH) / 2,
          width: drawW,
          height: drawH
        });
      } else if (effectiveRotation === 90) {
        const dx = (baseW - drawW) / 2;
        const dy = (baseH - drawH) / 2;
        outPage.drawImage(embedded, {
          x: dy,
          y: baseW - dx,
          width: drawW,
          height: drawH,
          rotate: degrees(-90)
        });
      } else if (effectiveRotation === 180) {
        const dx = (baseW - drawW) / 2;
        const dy = (baseH - drawH) / 2;
        outPage.drawImage(embedded, {
          x: baseW - dx,
          y: baseH - dy,
          width: drawW,
          height: drawH,
          rotate: degrees(180)
        });
      } else {
        const dx = (baseW - drawW) / 2;
        const dy = (baseH - drawH) / 2;
        outPage.drawImage(embedded, {
          x: baseH - dy,
          y: dx,
          width: drawW,
          height: drawH,
          rotate: degrees(90)
        });
      }
    } else if (item.sourceKind === 'text' && item.textContent !== undefined) {
      const regularFont = await getAnnotationFont(mergedPdf, fonts, 'normal', 'normal');
      const boldFont = await getAnnotationFont(mergedPdf, fonts, 'bold', 'normal');

      const swap = rotation === 90 || rotation === 270;
      const pageW = swap ? A4_HEIGHT : A4_WIDTH;
      const pageH = swap ? A4_WIDTH : A4_HEIGHT;
      const margin = 48;
      const maxWidth = pageW - margin * 2;
      let page = mergedPdf.addPage([pageW, pageH]);
      outPage = page;
      let y = pageH - margin;

      const rawLines = item.textContent.split(/\r?\n/);
      for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        let font = regularFont;
        let fontSize = 11;
        let lineHeight = 16;
        let textToRender = rawLine;

        if (trimmed.startsWith('# ')) {
          font = boldFont;
          fontSize = 16;
          lineHeight = 24;
          textToRender = trimmed.slice(2);
        } else if (trimmed.startsWith('## ')) {
          font = boldFont;
          fontSize = 13;
          lineHeight = 20;
          textToRender = trimmed.slice(3);
        } else if (trimmed.startsWith('### ')) {
          font = boldFont;
          fontSize = 11.5;
          lineHeight = 18;
          textToRender = trimmed.slice(4);
        } else if (/^[-*]\s+/.test(trimmed)) {
          textToRender = `- ${trimmed.replace(/^[-*]\s+/, '')}`;
        }

        const wrapped = wrapTextToWidth(textToRender, maxWidth, font, fontSize);
        for (const line of wrapped) {
          if (y - lineHeight < margin) {
            builtPages.push(page);
            page = mergedPdf.addPage([pageW, pageH]);
            outPage = page;
            y = pageH - margin;
          }
          if (line.length > 0) {
            page.drawText(line, {
              x: margin,
              y: y - fontSize,
              size: fontSize,
              font,
              color: rgb(0.11, 0.11, 0.11)
            });
          }
          y -= lineHeight;
        }
      }
    } else if (item.sourceKind === 'blank') {
      const swap = rotation === 90 || rotation === 270;
      const pageW = swap ? A4_HEIGHT : A4_WIDTH;
      const pageH = swap ? A4_WIDTH : A4_HEIGHT;
      outPage = mergedPdf.addPage([pageW, pageH]);
    } else {
      throw new Error(`Halaman "${item.name}" belum memiliki data untuk digabungkan.`);
    }

    if (annotations.length > 0) {
      await applyAnnotationsToPage(mergedPdf, outPage, annotations, fonts);
    }
    builtPages.push(outPage);
  }

  // Optional page numbers across all rendered pages
  const pageNumberPos = opts.pageNumbers || 'none';
  if (pageNumberPos !== 'none' && builtPages.length > 0) {
    const numberFont = await getAnnotationFont(mergedPdf, fonts, 'normal', 'normal');
    const total = builtPages.length;
    const format = opts.pageNumberFormat || 'simple';
    const fontSize = 10;
    const numberColor = rgb(0.25, 0.25, 0.25);

    for (let i = 0; i < total; i++) {
      const page = builtPages[i];
      const pageW = page.getWidth();
      const label = format === 'of-total' ? `${i + 1} / ${total}` : `${i + 1}`;
      const textWidth = numberFont.widthOfTextAtSize(label, fontSize);
      const x =
        pageNumberPos === 'bottom-right'
          ? Math.max(24, pageW - 28 - textWidth)
          : (pageW - textWidth) / 2;
      page.drawText(label, {
        x,
        y: 18,
        size: fontSize,
        font: numberFont,
        color: numberColor
      });
    }
  }

  const outBytes = await mergedPdf.save();
  const cleanName = (opts.outputName?.trim() || 'dokumen-gabungan')
    .replace(/\.pdf$/i, '')
    .trim();
  const fileName = `${cleanName || 'dokumen-gabungan'}.pdf`;
  const blob = new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });

  return {
    blob,
    fileName,
    pageCount: mergedPdf.getPageCount(),
    sizeBytes: blob.size
  };
}
