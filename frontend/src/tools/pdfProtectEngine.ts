import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ApiError, downloadRemoteBlob } from '../lib/api';
import type {
  PdfProtectAction,
  PdfProtectResult,
  WorkerResultResponse
} from '../types/tools';

let pdfWorkerReady = false;

function ensurePdfWorker(): void {
  if (!pdfWorkerReady && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    pdfWorkerReady = true;
  }
}

async function unlockPdfClientFallback(
  file: File,
  password: string
): Promise<PdfProtectResult> {
  if (typeof document === 'undefined') {
    throw new Error('Membuka kunci PDF cadangan hanya bisa dijalankan di browser.');
  }

  ensurePdfWorker();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;

  try {
    pdf = await pdfjsLib.getDocument({ data: bytes, password }).promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException' || msg.includes('password')) {
      throw new ApiError(400, 'WRONG_PASSWORD', 'Kata sandi PDF salah atau tidak cocok.');
    }
    throw new Error('Gagal membuka file PDF ini.');
  }

  try {
    const outDoc = await PDFDocument.create();
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2.0 });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const jpgBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal menyimpan halaman PDF.'))),
          'image/jpeg',
          0.92
        );
      });
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const img = await outDoc.embedJpg(jpgBytes);
      const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
      outPage.drawImage(img, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height
      });
    }

    const outBytes = await outDoc.save();
    const blob = new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
    const stem = file.name.replace(/\.pdf$/i, '').trim() || 'dokumen';
    return {
      blob,
      fileName: `${stem}-terbuka.pdf`,
      sizeBytes: blob.size,
      usedFallback: true
    };
  } finally {
    await pdf.destroy();
  }
}

export async function protectOrUnlockPdf(
  file: File,
  action: PdfProtectAction,
  password: string,
  turnstileToken?: string
): Promise<PdfProtectResult> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) {
    throw new Error('Unggah file berformat PDF terlebih dahulu ya.');
  }
  if (!password) {
    throw new Error('Masukkan kata sandi PDF terlebih dahulu ya.');
  }

  const form = new FormData();
  form.append('file', file);
  form.append('action', action);
  form.append('password', password);
  if (turnstileToken) form.append('turnstile_token', turnstileToken);

  const res = await fetch('/api/worker/pdf-protect', {
    method: 'POST',
    credentials: 'include',
    body: form
  });

  if (!res.ok) {
    let body: { code?: string; error?: string; message?: string; turnstile_required?: boolean } = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }

    if (res.status === 503 && action === 'unlock') {
      return unlockPdfClientFallback(file, password);
    }

    throw new ApiError(
      res.status,
      body.code || body.error || `HTTP_${res.status}`,
      body.message || 'Gagal memproses kata sandi PDF. Coba lagi sebentar ya.',
      { turnstileRequired: body.turnstile_required }
    );
  }

  const workerRes = (await res.json()) as WorkerResultResponse;
  const blob = await downloadRemoteBlob(workerRes.download_url);
  const stem = file.name.replace(/\.pdf$/i, '').trim() || 'dokumen';
  const defaultName =
    action === 'lock' ? `${stem}-terkunci.pdf` : `${stem}-terbuka.pdf`;

  return {
    blob,
    fileName: workerRes.filename || defaultName,
    sizeBytes: blob.size,
    remoteJob: {
      jobId: workerRes.job_id,
      downloadUrl: workerRes.download_url,
      deleteUrl: workerRes.delete_url,
      expiresAt: workerRes.expires_at,
      ttlSeconds: workerRes.ttl_seconds
    }
  };
}
