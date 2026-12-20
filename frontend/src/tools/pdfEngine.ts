import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  convertOfficeToPdf,
  deleteRemoteFile,
  downloadRemoteBlob
} from '../lib/api';
import type {
  PdfBuildResult,
  PdfImportProgress,
  PdfPageItem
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

async function renderImageThumbnail(file: File): Promise<string | undefined> {
  if (!hasBrowserDom()) return undefined;
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadHtmlImage(objectUrl);
      const maxThumb = 240;
      const scale = Math.min(1, maxThumb / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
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

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar.'));
    img.src = src;
  });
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
      pageIndex: i
    });
  }

  return pages;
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
        imageFile: file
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
        textContent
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
    textContent: clean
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

async function imageFileToEmbeddableBytes(
  file: File
): Promise<{ kind: 'jpg' | 'png'; bytes: Uint8Array }> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const lower = file.name.toLowerCase();
  const isJpg = file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
  const isPng = file.type === 'image/png' || lower.endsWith('.png');

  if (isJpg) return { kind: 'jpg', bytes: rawBytes };
  if (isPng) return { kind: 'png', bytes: rawBytes };

  // Convert WebP or other browser-decodable image formats via Canvas
  if (!hasBrowserDom()) {
    throw new Error(`Format gambar "${file.name}" membutuhkan browser untuk konversi.`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.width);
    canvas.height = Math.max(1, img.height);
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
    return { kind: 'png', bytes: new Uint8Array(await pngBlob.arrayBuffer()) };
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
      // Handle very long single token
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

export async function buildMergedPdf(
  pages: PdfPageItem[],
  outputName?: string
): Promise<PdfBuildResult> {
  if (!pages.length) {
    throw new Error('Tambahkan minimal satu file atau halaman terlebih dahulu ya.');
  }

  const mergedPdf = await PDFDocument.create();
  const sourceDocCache = new Map<Uint8Array, PDFDocument>();
  let regularFont: Awaited<ReturnType<PDFDocument['embedFont']>> | null = null;
  let boldFont: Awaited<ReturnType<PDFDocument['embedFont']>> | null = null;

  for (const item of pages) {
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
      const [copiedPage] = await mergedPdf.copyPages(srcDoc, [targetIdx]);
      mergedPdf.addPage(copiedPage);
      continue;
    }

    if (item.sourceKind === 'image' && item.imageFile) {
      const { kind, bytes } = await imageFileToEmbeddableBytes(item.imageFile);
      const embedded =
        kind === 'jpg'
          ? await mergedPdf.embedJpg(bytes)
          : await mergedPdf.embedPng(bytes);

      const isLandscape = embedded.width > embedded.height * 1.15;
      const pageW = isLandscape ? A4_HEIGHT : A4_WIDTH;
      const pageH = isLandscape ? A4_WIDTH : A4_HEIGHT;
      const margin = 24;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;
      const scale = Math.min(availW / embedded.width, availH / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;

      const page = mergedPdf.addPage([pageW, pageH]);
      page.drawImage(embedded, {
        x: (pageW - drawW) / 2,
        y: (pageH - drawH) / 2,
        width: drawW,
        height: drawH
      });
      continue;
    }

    if (item.sourceKind === 'text' && item.textContent !== undefined) {
      if (!regularFont) {
        regularFont = await mergedPdf.embedFont(StandardFonts.Helvetica);
      }
      if (!boldFont) {
        boldFont = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
      }

      const margin = 48;
      const maxWidth = A4_WIDTH - margin * 2;
      let page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
      let y = A4_HEIGHT - margin;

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
            page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
            y = A4_HEIGHT - margin;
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
      continue;
    }

    throw new Error(`Halaman "${item.name}" belum memiliki data untuk digabungkan.`);
  }

  const outBytes = await mergedPdf.save();
  const cleanName = (outputName?.trim() || 'dokumen-gabungan')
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
