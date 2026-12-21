import type { ScanCorner, ScanFilterMode, ScanResult } from '../types/tools';

export function detectDefaultCorners(): [
  ScanCorner,
  ScanCorner,
  ScanCorner,
  ScanCorner
] {
  return [
    { x: 0.06, y: 0.06 },
    { x: 0.94, y: 0.06 },
    { x: 0.94, y: 0.94 },
    { x: 0.06, y: 0.94 }
  ];
}

/**
 * Solves 8x8 linear system for planar homography mapping srcPts[i] -> dstPts[i].
 * Returns 9-element matrix [h0..h7, 1].
 */
export function solveHomography(
  srcPts: readonly [ScanCorner, ScanCorner, ScanCorner, ScanCorner],
  dstPts: readonly [ScanCorner, ScanCorner, ScanCorner, ScanCorner]
): number[] {
  const matrix: number[][] = [];

  for (let i = 0; i < 4; i++) {
    const sx = srcPts[i].x;
    const sy = srcPts[i].y;
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;

    matrix.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy, dx]);
    matrix.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy, dy]);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(matrix[col][col]);
    for (let row = col + 1; row < n; row++) {
      const candidate = Math.abs(matrix[row][col]);
      if (candidate > maxVal) {
        maxVal = candidate;
        pivotRow = row;
      }
    }

    if (maxVal < 1e-10) {
      throw new Error('Titik sudut dokumen tidak valid atau saling bertumpuk.');
    }

    if (pivotRow !== col) {
      const tmp = matrix[col];
      matrix[col] = matrix[pivotRow];
      matrix[pivotRow] = tmp;
    }

    const pivot = matrix[col][col];
    for (let j = col; j <= n; j++) {
      matrix[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = matrix[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        matrix[row][j] -= factor * matrix[col][j];
      }
    }
  }

  return [
    matrix[0][n],
    matrix[1][n],
    matrix[2][n],
    matrix[3][n],
    matrix[4][n],
    matrix[5][n],
    matrix[6][n],
    matrix[7][n],
    1
  ];
}

export function applyHomography(
  h: readonly number[],
  x: number,
  y: number
): ScanCorner {
  const denom = h[6] * x + h[7] * y + h[8];
  if (Math.abs(denom) < 1e-10) {
    return { x: 0, y: 0 };
  }
  return {
    x: (h[0] * x + h[1] * y + h[2]) / denom,
    y: (h[3] * x + h[4] * y + h[5]) / denom
  };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal membaca foto dokumen yang diunggah.'));
    img.src = src;
  });
}

async function decodeUprightCanvas(
  file: File
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const canvas = document.createElement('canvas');

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const w = Math.max(1, bitmap.width);
        const h = Math.max(1, bitmap.height);
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Gagal menyiapkan kanvas gambar.');
        ctx.drawImage(bitmap, 0, 0, w, h);
        return { canvas, width: w, height: h };
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const w = Math.max(1, img.naturalWidth || img.width);
    const h = Math.max(1, img.naturalHeight || img.height);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Gagal menyiapkan kanvas gambar.');
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas, width: w, height: h };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function buildGrayIntegral(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): { gray: Uint8Array; integral: Float64Array } {
  const gray = new Uint8Array(w * h);
  const stride = w + 1;
  const integral = new Float64Array(stride * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOff = y * w;
    const intRow = (y + 1) * stride;
    const prevIntRow = y * stride;
    for (let x = 0; x < w; x++) {
      const idx = (rowOff + x) * 4;
      const lum = Math.round(
        0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
      );
      gray[rowOff + x] = lum;
      rowSum += lum;
      integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  return { gray, integral };
}

function getBoxMean(
  integral: Float64Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number
): number {
  const x0 = Math.max(0, cx - radius);
  const y0 = Math.max(0, cy - radius);
  const x1 = Math.min(w - 1, cx + radius);
  const y1 = Math.min(h - 1, cy + radius);
  const stride = w + 1;
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  const sum =
    integral[(y1 + 1) * stride + (x1 + 1)] -
    integral[y0 * stride + (x1 + 1)] -
    integral[(y1 + 1) * stride + x0] +
    integral[y0 * stride + x0];
  return sum / Math.max(1, area);
}

function applyScanFilter(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  filter: ScanFilterMode
): void {
  if (filter === 'original') return;

  const { gray, integral } = buildGrayIntegral(rgba, w, h);
  const radius = Math.max(14, Math.min(36, Math.round(Math.min(w, h) / 28)));

  if (filter === 'bw') {
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const idx = (rowOff + x) * 4;
        const lum = gray[rowOff + x];
        const localMean = getBoxMean(integral, w, h, x, y, radius);
        // Adaptive threshold removes shadows while keeping crisp dark text
        const threshold = localMean * 0.9 - 6;
        const val = lum < threshold && lum < 210 ? 18 : 255;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }
    return;
  }

  // 'color': normalize uneven paper shadow + contrast boost while keeping color vivid
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const idx = (rowOff + x) * 4;
      const localMean = Math.max(60, getBoxMean(integral, w, h, x, y, radius * 2));
      const shadowGain = Math.min(1.65, 228 / localMean);

      for (let c = 0; c < 3; c++) {
        const lifted = rgba[idx + c] * shadowGain;
        // Gentle contrast push around midtone
        const contrasted = ((lifted / 255 - 0.5) * 1.18 + 0.52) * 255;
        rgba[idx + c] = Math.max(0, Math.min(255, Math.round(contrasted)));
      }
      rgba[idx + 3] = 255;
    }
  }
}

export async function warpAndEnhanceDocument(
  file: File,
  corners: readonly [ScanCorner, ScanCorner, ScanCorner, ScanCorner],
  filter: ScanFilterMode
): Promise<ScanResult> {
  if (typeof document === 'undefined') {
    throw new Error('Pemindaian foto dokumen hanya bisa dijalankan di browser.');
  }

  const isImage =
    file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);
  if (!isImage) {
    throw new Error('Unggah foto dokumen berformat JPG, PNG, atau WebP ya.');
  }

  const { canvas: srcCanvas, width: srcW, height: srcH } = await decodeUprightCanvas(file);
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) {
    throw new Error('Gagal membaca piksel foto dokumen.');
  }
  const srcImageData = srcCtx.getImageData(0, 0, srcW, srcH);
  const srcBytes = srcImageData.data;

  const srcPx: [ScanCorner, ScanCorner, ScanCorner, ScanCorner] = [
    { x: corners[0].x * srcW, y: corners[0].y * srcH },
    { x: corners[1].x * srcW, y: corners[1].y * srcH },
    { x: corners[2].x * srcW, y: corners[2].y * srcH },
    { x: corners[3].x * srcW, y: corners[3].y * srcH }
  ];

  const dist = (a: ScanCorner, b: ScanCorner) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const rawOutW = Math.max(dist(srcPx[0], srcPx[1]), dist(srcPx[3], srcPx[2]), 1);
  const rawOutH = Math.max(dist(srcPx[0], srcPx[3]), dist(srcPx[1], srcPx[2]), 1);

  const maxSide = Math.max(rawOutW, rawOutH, 1);
  const maxAllowed = 1650;
  const scale = maxSide > maxAllowed ? maxAllowed / maxSide : 1;
  const outW = Math.max(120, Math.round(rawOutW * scale));
  const outH = Math.max(120, Math.round(rawOutH * scale));

  const dstPx: [ScanCorner, ScanCorner, ScanCorner, ScanCorner] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ];

  // Inverse homography: maps output pixel (dx, dy) -> source pixel (sx, sy)
  const invH = solveHomography(dstPx, srcPx);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Gagal menyiapkan hasil dokumen rapi.');
  }

  const outImageData = outCtx.createImageData(outW, outH);
  const outBytes = outImageData.data;

  const h0 = invH[0], h1 = invH[1], h2 = invH[2];
  const h3 = invH[3], h4 = invH[4], h5 = invH[5];
  const h6 = invH[6], h7 = invH[7], h8 = invH[8];

  for (let dy = 0; dy < outH; dy++) {
    const rowOff = dy * outW;
    for (let dx = 0; dx < outW; dx++) {
      const denom = h6 * dx + h7 * dy + h8;
      const sx = (h0 * dx + h1 * dy + h2) / denom;
      const sy = (h3 * dx + h4 * dy + h5) / denom;

      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const wx = Math.max(0, Math.min(1, sx - x0));
      const wy = Math.max(0, Math.min(1, sy - y0));

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      const outIdx = (rowOff + dx) * 4;
      outBytes[outIdx] = Math.round(
        srcBytes[i00] * w00 + srcBytes[i10] * w10 + srcBytes[i01] * w01 + srcBytes[i11] * w11
      );
      outBytes[outIdx + 1] = Math.round(
        srcBytes[i00 + 1] * w00 + srcBytes[i10 + 1] * w10 + srcBytes[i01 + 1] * w01 + srcBytes[i11 + 1] * w11
      );
      outBytes[outIdx + 2] = Math.round(
        srcBytes[i00 + 2] * w00 + srcBytes[i10 + 2] * w10 + srcBytes[i01 + 2] * w01 + srcBytes[i11 + 2] * w11
      );
      outBytes[outIdx + 3] = 255;
    }
  }

  applyScanFilter(outBytes, outW, outH, filter);
  outCtx.putImageData(outImageData, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan gambar dokumen.'))),
      'image/png'
    );
  });
  const dataUrl = outCanvas.toDataURL('image/png');
  const stem = file.name.replace(/\.[^.]+$/, '').trim() || 'dokumen';

  return {
    blob,
    dataUrl,
    fileName: `${stem}-scan.png`,
    widthPx: outW,
    heightPx: outH,
    sizeBytes: blob.size
  };
}
