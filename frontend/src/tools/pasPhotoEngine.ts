import { removeBackground } from '@imgly/background-removal';
import type { PasPhotoOptions, PasPhotoRatio, PasPhotoResult } from '../types/tools';

const PAS_PHOTO_DIMENSIONS: Record<PasPhotoRatio, { width: number; height: number }> = {
  '3x4': { width: 354, height: 472 },
  '4x6': { width: 472, height: 709 }
};

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal memuat gambar hasil pemisahan latar.'));
    };
    img.src = url;
  });
}

function mapBgRemovalStage(key: string): string {
  const lower = key.toLowerCase();
  if (lower.includes('fetch') || lower.includes('download')) {
    return 'Menyiapkan alat potong latar...';
  }
  if (lower.includes('compute') || lower.includes('inference')) {
    return 'Memisahkan subjek foto dari latar belakang...';
  }
  return 'Menyesuaikan hasil potongan foto...';
}

interface ForegroundBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  headCenterX: number;
}

function detectForegroundBounds(img: HTMLImageElement): ForegroundBounds {
  const workCanvas = document.createElement('canvas');
  // Downscale for fast, accurate bounding box detection
  const maxSample = 480;
  const sampleScale = Math.min(1, maxSample / Math.max(img.width, img.height, 1));
  const sw = Math.max(1, Math.round(img.width * sampleScale));
  const sh = Math.max(1, Math.round(img.height * sampleScale));
  workCanvas.width = sw;
  workCanvas.height = sh;

  const ctx = workCanvas.getContext('2d');
  if (!ctx) {
    return {
      minX: 0,
      minY: 0,
      maxX: img.width,
      maxY: img.height,
      headCenterX: img.width / 2
    };
  }

  ctx.drawImage(img, 0, 0, sw, sh);
  const { data } = ctx.getImageData(0, 0, sw, sh);

  let minX = sw;
  let minY = sh;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const alpha = data[(y * sw + x) * 4 + 3];
      if (alpha > 24) {
        found = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (!found) {
    return {
      minX: 0,
      minY: 0,
      maxX: img.width,
      maxY: img.height,
      headCenterX: img.width / 2
    };
  }

  // Compute horizontal center of the upper 38% of foreground (head & upper neck)
  const fgHeightSample = Math.max(1, maxY - minY);
  const upperLimitY = Math.min(maxY, Math.round(minY + fgHeightSample * 0.38));
  let sumX = 0;
  let countUpper = 0;

  for (let y = minY; y <= upperLimitY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const alpha = data[(y * sw + x) * 4 + 3];
      if (alpha > 32) {
        sumX += x;
        countUpper++;
      }
    }
  }

  const headCenterSampleX = countUpper > 0 ? sumX / countUpper : (minX + maxX) / 2;

  return {
    minX: minX / sampleScale,
    minY: minY / sampleScale,
    maxX: (maxX + 1) / sampleScale,
    maxY: (maxY + 1) / sampleScale,
    headCenterX: headCenterSampleX / sampleScale
  };
}

export async function processPasPhoto(options: PasPhotoOptions): Promise<PasPhotoResult> {
  if (typeof document === 'undefined') {
    throw new Error('Pembuatan pas foto hanya dapat dijalankan di browser.');
  }

  const { file, ratio, bgColor, onProgress } = options;
  const isImage =
    file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);
  if (!isImage) {
    throw new Error('Unggah foto potret berformat JPG, PNG, atau WebP ya.');
  }

  const dims = PAS_PHOTO_DIMENSIONS[ratio] || PAS_PHOTO_DIMENSIONS['3x4'];
  onProgress?.(5, 'Menyiapkan foto potret...');

  const cutoutBlob = await removeBackground(file, {
    model: 'isnet_quint8',
    output: {
      format: 'image/png',
      quality: 1
    },
    progress: (key, current, total) => {
      if (total > 0) {
        const pct = Math.min(88, Math.max(8, Math.round(8 + (current / total) * 80)));
        onProgress?.(pct, mapBgRemovalStage(key));
      }
    }
  });

  onProgress?.(90, 'Memotong ukuran 300 DPI dan mengganti latar...');

  const fgImg = await loadImageFromBlob(cutoutBlob);
  const bounds = detectForegroundBounds(fgImg);

  const fgW = Math.max(1, bounds.maxX - bounds.minX);
  const fgH = Math.max(1, bounds.maxY - bounds.minY);

  // Target headroom ~8.5% from top of pas photo
  const topMargin = Math.round(dims.height * 0.085);
  const availH = dims.height - topMargin;

  // For full-body shots, focus crop on head + upper chest (~52% of fgH or proportional to width)
  const targetRegionH =
    fgH / fgW > 2.0 ? Math.min(fgH, Math.max(fgW * 1.35, fgH * 0.5)) : fgH;

  let scale = Math.max(availH / targetRegionH, (dims.width * 0.86) / fgW);

  // Ensure bottom of foreground reaches bottom edge cleanly (no floating torso)
  if (bounds.maxY * scale + (topMargin - bounds.minY * scale) < dims.height) {
    scale = Math.max(scale, availH / fgH);
  }

  const drawW = fgImg.width * scale;
  const drawH = fgImg.height * scale;
  const drawX = dims.width / 2 - bounds.headCenterX * scale;
  const drawY = topMargin - bounds.minY * scale;

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal menyiapkan hasil pas foto.');
  }

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, dims.width, dims.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(fgImg, drawX, drawY, drawW, drawH);

  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan hasil pas foto.'))),
      'image/jpeg',
      0.94
    );
  });

  const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
  onProgress?.(100, 'Pas foto siap diunduh');

  const bgLabel = bgColor === '#DB1514' ? 'merah' : 'biru';
  return {
    blob: jpegBlob,
    dataUrl,
    fileName: `pas-photo-${ratio}-${bgLabel}.jpg`,
    widthPx: dims.width,
    heightPx: dims.height,
    sizeBytes: jpegBlob.size
  };
}
