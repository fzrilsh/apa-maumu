import { compressPdf, downloadRemoteBlob } from '../lib/api';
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

async function compressImageInBrowser(
  file: File,
  level: CompressLevel
): Promise<CompressResult> {
  if (typeof document === 'undefined') {
    throw new Error('Kompresi gambar hanya bisa dijalankan di browser.');
  }

  const profile = COMPRESS_PROFILES[level] || COMPRESS_PROFILES.seimbang;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await loadHtmlImage(objectUrl);
    const maxSide = Math.max(img.width, img.height, 1);
    const scale = maxSide > profile.maxDimension ? profile.maxDimension / maxSide : 1;
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan gambar.');
    }

    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    const outputMime = isPng ? 'image/webp' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const outputExt = outputMime === 'image/webp' ? 'webp' : 'jpg';

    if (outputMime === 'image/jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let blob = await canvasToBlob(canvas, outputMime, profile.quality);

    // If result is still larger than original on already compressed inputs, try WebP / lower pass
    if (blob.size >= file.size && outputMime === 'image/jpeg') {
      const webpFallback = await canvasToBlob(
        canvas,
        'image/webp',
        Math.max(0.32, profile.quality - 0.1)
      );
      if (webpFallback.size < blob.size) {
        blob = webpFallback;
      }
    }

    if (blob.size >= file.size && profile.quality > 0.35) {
      const tighterBlob = await canvasToBlob(
        canvas,
        blob.type || outputMime,
        Math.max(0.3, profile.quality - 0.18)
      );
      if (tighterBlob.size < blob.size) {
        blob = tighterBlob;
      }
    }

    const finalExt = blob.type === 'image/webp' ? 'webp' : outputExt;
    return {
      blob,
      fileName: buildCompressedName(file.name, finalExt),
      originalBytes: file.size,
      compressedBytes: blob.size,
      savedPercent: calcSavedPercent(file.size, blob.size)
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressFile(
  file: File,
  level: CompressLevel,
  turnstileToken?: string
): Promise<CompressResult> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    const workerRes = await compressPdf(file, level, turnstileToken);
    const blob = await downloadRemoteBlob(workerRes.download_url);
    const originalBytes = workerRes.original_bytes || file.size;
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
    return compressImageInBrowser(file, level);
  }

  throw new Error(
    'Format file belum didukung untuk kompresi. Gunakan gambar (JPG, PNG, WebP) atau PDF ya.'
  );
}
