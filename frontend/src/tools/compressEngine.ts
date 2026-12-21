import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { compressPdf, deleteRemoteFile, downloadRemoteBlob } from '../lib/api';
import type { CompressLevel, CompressResult } from '../types/tools';

interface CompressProfile {
  quality: number;
  maxDimension: number;
}

const COMPRESS_PROFILES: Record<CompressLevel, CompressProfile> = {
  ringan: { quality: 0.82, maxDimension: 2400 },
  seimbang: { quality: 0.62, maxDimension: 1600 },
  maksimal: { quality: 0.4, maxDimension: 1080 }
};

let pdfWorkerReady = false;

function ensurePdfWorker(): void {
  if (!pdfWorkerReady && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    pdfWorkerReady = true;
  }
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal membaca gambar yang diunggah.'));
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal mengecilkan ukuran gambar.'));
      },
      mimeType,
      quality
    );
  });
}

function calcSavedPercent(originalBytes: number, compressedBytes: number): number {
  if (originalBytes <= 0) return 0;
  return Math.max(0, Math.round(((originalBytes - compressedBytes) / originalBytes) * 100));
}

function buildCompressedName(originalName: string, ext: string): string {
  const stem = originalName.replace(/\.[^.]+$/, '').trim() || 'file';
  return `${stem}-kompres.${ext}`;
}

async function decodeUprightImage(
  file: File
): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: Math.max(1, bitmap.width),
        height: Math.max(1, bitmap.height),
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close()
      };
    } catch {
      // Fall through to HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    return {
      width: Math.max(1, img.naturalWidth || img.width),
      height: Math.max(1, img.naturalHeight || img.height),
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function binarySearchImageQuality(
  canvas: HTMLCanvasElement,
  mimeType: string,
  targetMaxBytes: number,
  minQ = 0.25,
  maxQ = 0.92,
  steps = 7
): Promise<Blob> {
  let lo = minQ;
  let hi = maxQ;
  let bestUnderTarget: Blob | null = null;
  let smallestBlob = await canvasToBlob(canvas, mimeType, minQ);

  if (smallestBlob.size > targetMaxBytes) {
    return smallestBlob;
  }
  bestUnderTarget = smallestBlob;

  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    const candidate = await canvasToBlob(canvas, mimeType, mid);
    if (candidate.size < smallestBlob.size) {
      smallestBlob = candidate;
    }
    if (candidate.size <= targetMaxBytes) {
      bestUnderTarget = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return bestUnderTarget || smallestBlob;
}

function buildOptimalResult(
  file: File,
  updatedQuota?: CompressResult['updatedQuota']
): CompressResult {
  return {
    blob: file,
    fileName: file.name,
    originalBytes: file.size,
    compressedBytes: file.size,
    savedPercent: 0,
    alreadyOptimal: true,
    updatedQuota
  };
}

async function compressImageInBrowser(
  file: File,
  level: CompressLevel,
  targetMaxBytes?: number
): Promise<CompressResult> {
  if (typeof document === 'undefined') {
    throw new Error('Kompresi gambar hanya bisa dijalankan di browser.');
  }

  if (targetMaxBytes && targetMaxBytes > 0 && file.size <= targetMaxBytes) {
    return buildOptimalResult(file);
  }

  const profile = COMPRESS_PROFILES[level] || COMPRESS_PROFILES.seimbang;
  const decoded = await decodeUprightImage(file);

  try {
    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    const outputMime = isPng
      ? 'image/webp'
      : file.type === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';
    const outputExt = outputMime === 'image/webp' ? 'webp' : 'jpg';

    const renderScaled = (scale: number) => {
      const targetW = Math.max(1, Math.round(decoded.width * scale));
      const targetH = Math.max(1, Math.round(decoded.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Gagal menyiapkan gambar.');
      }
      if (outputMime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      decoded.draw(ctx, targetW, targetH);
      return canvas;
    };

    const maxSide = Math.max(decoded.width, decoded.height, 1);
    const baseScale =
      maxSide > profile.maxDimension ? profile.maxDimension / maxSide : 1;

    if (targetMaxBytes && targetMaxBytes > 0) {
      const initialCanvas = renderScaled(1);
      let bestBlob = await binarySearchImageQuality(
        initialCanvas,
        outputMime,
        targetMaxBytes,
        0.25,
        0.92,
        7
      );

      if (bestBlob.size > targetMaxBytes) {
        const scaleSteps = [0.85, 0.7, 0.55, 0.4, 0.3, 0.2];
        for (const s of scaleSteps) {
          const canvas = renderScaled(s);
          const candidate = await binarySearchImageQuality(
            canvas,
            outputMime,
            targetMaxBytes,
            0.25,
            0.9,
            7
          );
          if (candidate.size < bestBlob.size) {
            bestBlob = candidate;
          }
          if (bestBlob.size <= targetMaxBytes) {
            break;
          }
        }
      }

      if (
        (bestBlob.size > targetMaxBytes || bestBlob.size >= file.size) &&
        outputMime === 'image/jpeg'
      ) {
        for (const s of [1, 0.7, 0.45]) {
          const webpCanvas = renderScaled(s);
          const webpCandidate = await binarySearchImageQuality(
            webpCanvas,
            'image/webp',
            targetMaxBytes,
            0.25,
            0.88,
            7
          );
          if (webpCandidate.size < bestBlob.size) {
            bestBlob = webpCandidate;
          }
          if (bestBlob.size <= targetMaxBytes && bestBlob.size < file.size) {
            break;
          }
        }
      }

      if (bestBlob.size >= file.size) {
        return buildOptimalResult(file);
      }

      const finalExt = bestBlob.type === 'image/webp' ? 'webp' : outputExt;
      return {
        blob: bestBlob,
        fileName: buildCompressedName(file.name, finalExt),
        originalBytes: file.size,
        compressedBytes: bestBlob.size,
        savedPercent: calcSavedPercent(file.size, bestBlob.size)
      };
    }

    const baseCanvas = renderScaled(baseScale);
    let bestBlob = await canvasToBlob(baseCanvas, outputMime, profile.quality);

    const considerCandidate = (candidate: Blob) => {
      if (candidate.size < bestBlob.size) {
        bestBlob = candidate;
      }
    };

    if (bestBlob.size >= file.size && outputMime === 'image/jpeg') {
      considerCandidate(
        await canvasToBlob(baseCanvas, 'image/webp', Math.max(0.32, profile.quality - 0.1))
      );
    }

    if (bestBlob.size >= file.size) {
      for (const q of [0.35, 0.25]) {
        considerCandidate(await canvasToBlob(baseCanvas, outputMime, q));
        if (outputMime === 'image/jpeg') {
          considerCandidate(await canvasToBlob(baseCanvas, 'image/webp', q));
        }
      }
    }

    if (bestBlob.size >= file.size) {
      for (const s of [0.85, 0.7]) {
        const downCanvas = renderScaled(baseScale * s);
        considerCandidate(
          await canvasToBlob(downCanvas, outputMime, Math.min(profile.quality, 0.5))
        );
        if (outputMime === 'image/jpeg') {
          considerCandidate(await canvasToBlob(downCanvas, 'image/webp', 0.45));
        }
        if (bestBlob.size < file.size) break;
      }
    }

    if (bestBlob.size >= file.size) {
      return buildOptimalResult(file);
    }

    const finalExt = bestBlob.type === 'image/webp' ? 'webp' : outputExt;
    return {
      blob: bestBlob,
      fileName: buildCompressedName(file.name, finalExt),
      originalBytes: file.size,
      compressedBytes: bestBlob.size,
      savedPercent: calcSavedPercent(file.size, bestBlob.size)
    };
  } finally {
    decoded.cleanup();
  }
}

async function compressPdfClientFallback(
  pdfBytes: Uint8Array,
  targetMaxBytes: number
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('Kompresi PDF cadangan membutuhkan browser.');
  }

  ensurePdfWorker();
  const pdf = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;

  try {
    const pageLimit = Math.min(pdf.numPages, 25);
    const scaleCandidates = [1.4, 1.1, 0.85, 0.65];
    const qualityCandidates = [0.78, 0.58, 0.42, 0.28];
    let smallestBlob: Blob | null = null;

    for (const renderScale of scaleCandidates) {
      // Pre-render canvases once per scale
      const renderedPages: Array<{
        canvas: HTMLCanvasElement;
        ptW: number;
        ptH: number;
      }> = [];

      for (let i = 1; i <= pageLimit; i++) {
        const page = await pdf.getPage(i);
        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: renderScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        renderedPages.push({
          canvas,
          ptW: baseViewport.width,
          ptH: baseViewport.height
        });
      }

      for (const quality of qualityCandidates) {
        const outDoc = await PDFDocument.create();
        for (const rp of renderedPages) {
          const jpgBlob = await canvasToBlob(rp.canvas, 'image/jpeg', quality);
          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          const img = await outDoc.embedJpg(jpgBytes);
          const outPage = outDoc.addPage([rp.ptW, rp.ptH]);
          outPage.drawImage(img, {
            x: 0,
            y: 0,
            width: rp.ptW,
            height: rp.ptH
          });
        }
        const outBytes = await outDoc.save();
        const candidate = new Blob([new Uint8Array(outBytes)], {
          type: 'application/pdf'
        });
        if (!smallestBlob || candidate.size < smallestBlob.size) {
          smallestBlob = candidate;
        }
        if (candidate.size <= targetMaxBytes) {
          return candidate;
        }
      }
    }

    if (!smallestBlob) {
      throw new Error('Gagal mengecilkan PDF di perangkat.');
    }
    return smallestBlob;
  } finally {
    await pdf.destroy();
  }
}

export async function compressFile(
  file: File,
  level: CompressLevel,
  turnstileToken?: string,
  targetMaxBytes?: number
): Promise<CompressResult> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    if (targetMaxBytes && targetMaxBytes > 0) {
      if (file.size <= targetMaxBytes) {
        return buildOptimalResult(file);
      }

      let bestResult: CompressResult | null = null;
      let latestQuota: CompressResult['updatedQuota'] = undefined;
      const levelsToTry: CompressLevel[] = ['seimbang', 'maksimal'];

      for (const lv of levelsToTry) {
        try {
          const workerRes = await compressPdf(file, lv, turnstileToken);
          const blob = await downloadRemoteBlob(workerRes.download_url);
          const originalBytes = workerRes.original_bytes || file.size;
          latestQuota = workerRes.quota;

          if (!bestResult || blob.size < bestResult.compressedBytes) {
            if (bestResult?.remoteJob?.deleteUrl) {
              deleteRemoteFile(bestResult.remoteJob.deleteUrl).catch(() => {});
            }
            bestResult = {
              blob,
              fileName: workerRes.filename || buildCompressedName(file.name, 'pdf'),
              originalBytes,
              compressedBytes: blob.size,
              savedPercent: calcSavedPercent(originalBytes, blob.size),
              remoteJob: {
                jobId: workerRes.job_id,
                downloadUrl: workerRes.download_url,
                deleteUrl: workerRes.delete_url,
                expiresAt: workerRes.expires_at,
                ttlSeconds: workerRes.ttl_seconds
              },
              updatedQuota: workerRes.quota
            };
          } else {
            deleteRemoteFile(workerRes.delete_url).catch(() => {});
          }

          if (blob.size <= targetMaxBytes && blob.size < file.size) {
            return bestResult;
          }
        } catch {
          // Fall through to client-side raster compression
          break;
        }
      }

      if (typeof document !== 'undefined') {
        const sourceBytes = new Uint8Array(await file.arrayBuffer());
        const fallbackBlob = await compressPdfClientFallback(sourceBytes, targetMaxBytes);
        if (!bestResult || fallbackBlob.size < bestResult.compressedBytes) {
          if (bestResult?.remoteJob?.deleteUrl) {
            deleteRemoteFile(bestResult.remoteJob.deleteUrl).catch(() => {});
          }
          bestResult = {
            blob: fallbackBlob,
            fileName: buildCompressedName(file.name, 'pdf'),
            originalBytes: file.size,
            compressedBytes: fallbackBlob.size,
            savedPercent: calcSavedPercent(file.size, fallbackBlob.size),
            updatedQuota: latestQuota
          };
        }
      }

      if (bestResult && bestResult.compressedBytes < file.size) {
        return bestResult;
      }

      if (bestResult?.remoteJob?.deleteUrl) {
        deleteRemoteFile(bestResult.remoteJob.deleteUrl).catch(() => {});
      }
      return buildOptimalResult(file, bestResult?.updatedQuota ?? latestQuota);
    }

    const workerRes = await compressPdf(file, level, turnstileToken);
    const blob = await downloadRemoteBlob(workerRes.download_url);
    const originalBytes = workerRes.original_bytes || file.size;

    if (blob.size >= file.size) {
      if (level === 'maksimal' && typeof document !== 'undefined') {
        try {
          const sourceBytes = new Uint8Array(await file.arrayBuffer());
          const fallbackBlob = await compressPdfClientFallback(
            sourceBytes,
            Math.max(1, file.size - 1)
          );
          if (fallbackBlob.size < file.size) {
            deleteRemoteFile(workerRes.delete_url).catch(() => {});
            return {
              blob: fallbackBlob,
              fileName: buildCompressedName(file.name, 'pdf'),
              originalBytes: file.size,
              compressedBytes: fallbackBlob.size,
              savedPercent: calcSavedPercent(file.size, fallbackBlob.size),
              updatedQuota: workerRes.quota
            };
          }
        } catch {
          // Fall back to keeping original file
        }
      }

      deleteRemoteFile(workerRes.delete_url).catch(() => {});
      return buildOptimalResult(file, workerRes.quota);
    }

    return {
      blob,
      fileName: workerRes.filename || buildCompressedName(file.name, 'pdf'),
      originalBytes,
      compressedBytes: blob.size,
      savedPercent: calcSavedPercent(originalBytes, blob.size),
      remoteJob: {
        jobId: workerRes.job_id,
        downloadUrl: workerRes.download_url,
        deleteUrl: workerRes.delete_url,
        expiresAt: workerRes.expires_at,
        ttlSeconds: workerRes.ttl_seconds
      },
      updatedQuota: workerRes.quota
    };
  }

  const isImage =
    file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);
  if (isImage) {
    return compressImageInBrowser(file, level, targetMaxBytes);
  }

  throw new Error(
    'Format file belum didukung untuk kompresi. Gunakan gambar (JPG, PNG, WebP) atau PDF ya.'
  );
}
