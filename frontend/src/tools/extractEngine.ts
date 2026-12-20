import { createWorker } from 'tesseract.js';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ExtractProgressCallback, ExtractResult } from '../types/tools';

let pdfWorkerReady = false;

function ensurePdfWorker(): void {
  if (!pdfWorkerReady && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    pdfWorkerReady = true;
  }
}

function mapStatusToIndonesian(rawStatus: string, pageLabel?: string): string {
  const s = rawStatus.toLowerCase();
  if (s.includes('loading tesseract') || s.includes('initializing tesseract')) {
    return 'Menyiapkan pembaca teks...';
  }
  if (s.includes('loading language') || s.includes('traineddata')) {
    return 'Menyiapkan kamus bahasa Indonesia & Inggris...';
  }
  if (s.includes('initializing api')) {
    return 'Memulai pengenalan huruf...';
  }
  if (s.includes('recognizing')) {
    return pageLabel ? `Sedang membaca teks (${pageLabel})...` : 'Sedang membaca teks dari gambar...';
  }
  return pageLabel ? `Memproses (${pageLabel})...` : 'Sedang memproses berkas...';
}

async function renderPdfPagesToCanvases(
  file: File,
  onProgress?: ExtractProgressCallback
): Promise<HTMLCanvasElement[]> {
  if (typeof document === 'undefined') {
    throw new Error('Pembacaan PDF hanya bisa dijalankan di browser.');
  }

  ensurePdfWorker();
  onProgress?.(4, 'Membuka dokumen PDF...');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;

  try {
    const maxPages = Math.min(pdf.numPages, 20);
    const canvases: HTMLCanvasElement[] = [];

    for (let i = 1; i <= maxPages; i++) {
      onProgress?.(
        Math.round(5 + (i / maxPages) * 15),
        `Menyiapkan halaman ${i} dari ${maxPages}...`
      );
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      canvases.push(canvas);
    }

    return canvases;
  } finally {
    await pdf.destroy();
  }
}

export async function extractTextFromFile(
  file: File,
  onProgress?: ExtractProgressCallback
): Promise<ExtractResult> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage =
    file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|bmp|gif)$/i.test(file.name);

  if (!isPdf && !isImage) {
    throw new Error(
      'Format berkas belum didukung. Unggah foto (JPG/PNG/WebP) atau dokumen PDF ya.'
    );
  }

  let currentPageIndex = 0;
  let totalPages = 1;

  onProgress?.(2, 'Menyiapkan pembaca teks...');

  const worker = await createWorker('ind+eng', 1, {
    logger: (msg) => {
      const pageLabel =
        totalPages > 1 ? `halaman ${currentPageIndex + 1} dari ${totalPages}` : undefined;
      const basePct = isPdf ? 20 : 5;
      const spanPct = 100 - basePct;
      const localProgress = typeof msg.progress === 'number' ? msg.progress : 0;
      const overallPct = Math.min(
        99,
        Math.max(
          1,
          Math.round(basePct + ((currentPageIndex + localProgress) / totalPages) * spanPct)
        )
      );
      onProgress?.(overallPct, mapStatusToIndonesian(msg.status || '', pageLabel));
    }
  });

  try {
    let extractedText = '';
    let confidenceSum = 0;
    let confidenceCount = 0;

    if (isPdf) {
      const canvases = await renderPdfPagesToCanvases(file, onProgress);
      if (canvases.length === 0) {
        throw new Error('Tidak ada halaman PDF yang dapat dibaca.');
      }
      totalPages = canvases.length;
      const pageTexts: string[] = [];

      for (let i = 0; i < canvases.length; i++) {
        currentPageIndex = i;
        const result = await worker.recognize(canvases[i]);
        const cleaned = result.data.text.trim();
        if (cleaned) {
          pageTexts.push(
            canvases.length > 1 ? `--- Halaman ${i + 1} ---\n${cleaned}` : cleaned
          );
        }
        if (typeof result.data.confidence === 'number') {
          confidenceSum += result.data.confidence;
          confidenceCount++;
        }
      }
      extractedText = pageTexts.join('\n\n').trim();
    } else {
      const result = await worker.recognize(file);
      extractedText = result.data.text.trim();
      if (typeof result.data.confidence === 'number') {
        confidenceSum = result.data.confidence;
        confidenceCount = 1;
      }
    }

    onProgress?.(100, 'Teks selesai dibaca');

    const stem = file.name.replace(/\.[^.]+$/, '').trim() || 'hasil-ekstrak';
    const finalText = extractedText || '(Tidak ada teks yang terbaca jelas pada gambar ini.)';
    const txtBlob = new Blob([finalText], { type: 'text/plain;charset=utf-8' });

    return {
      text: finalText,
      fileName: `${stem}-teks.txt`,
      txtBlob,
      confidence: confidenceCount > 0 ? Math.round(confidenceSum / confidenceCount) : undefined
    };
  } finally {
    await worker.terminate();
  }
}
