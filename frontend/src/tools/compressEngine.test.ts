import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressFile } from './index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubBrowserImageCanvas(outputSizeBytes: number): void {
  const fakeBitmap = {
    width: 800,
    height: 600,
    close: vi.fn()
  };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => fakeBitmap));

  const fakeCtx = {
    fillStyle: '#FFFFFF',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    fillRect: vi.fn(),
    drawImage: vi.fn()
  };

  const fakeCanvas = {
    width: 800,
    height: 600,
    getContext: vi.fn(() => fakeCtx),
    toBlob: vi.fn((cb: (b: Blob | null) => void, type?: string) => {
      const payload = new Uint8Array(outputSizeBytes);
      cb(new Blob([payload], { type: type || 'image/jpeg' }));
    })
  };

  vi.stubGlobal('document', {
    createElement: vi.fn((tag: string) => {
      if (tag === 'canvas') return fakeCanvas;
      return {};
    })
  });
}

describe('compressEngine anti-bloat invariant', () => {
  it('never inflates an already-small image in preset mode and sets alreadyOptimal = true', async () => {
    // Original image is 1,200 bytes; canvas re-encode yields 4,500 bytes
    stubBrowserImageCanvas(4500);
    const tinyJpg = new File([new Uint8Array(1200)], 'foto-kecil.jpg', {
      type: 'image/jpeg'
    });

    const result = await compressFile(tinyJpg, 'seimbang');
    expect(result.alreadyOptimal).toBe(true);
    expect(result.compressedBytes).toBe(1200);
    expect(result.compressedBytes).toBeLessThanOrEqual(result.originalBytes);
    expect(result.savedPercent).toBe(0);
    expect(result.fileName).toBe('foto-kecil.jpg');
  });

  it('returns an image or PDF untouched when already under targetMaxBytes', async () => {
    stubBrowserImageCanvas(9000);
    const smallImg = new File([new Uint8Array(40 * 1024)], 'kartu.jpg', {
      type: 'image/jpeg'
    });
    const imgRes = await compressFile(smallImg, 'seimbang', undefined, 200 * 1024);
    expect(imgRes.alreadyOptimal).toBe(true);
    expect(imgRes.compressedBytes).toBe(40 * 1024);
    expect(imgRes.savedPercent).toBe(0);
    expect(imgRes.fileName).toBe('kartu.jpg');

    const smallPdf = new File([new Uint8Array(50 * 1024)], 'dokumen.pdf', {
      type: 'application/pdf'
    });
    const pdfRes = await compressFile(smallPdf, 'seimbang', undefined, 200 * 1024);
    expect(pdfRes.alreadyOptimal).toBe(true);
    expect(pdfRes.compressedBytes).toBe(50 * 1024);
    expect(pdfRes.savedPercent).toBe(0);
    expect(pdfRes.fileName).toBe('dokumen.pdf');
  });

  it('never inflates a PDF when Ghostscript output is larger than input and cleans up remote job', async () => {
    const inputBytes = new Uint8Array(2000);
    const bloatedServerBytes = new Uint8Array(3500);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/worker/compress-pdf' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            job_id: 'job-bloat',
            filename: 'raport-kompres.pdf',
            original_bytes: 2000,
            size_bytes: 3500,
            download_url: '/api/files/job-bloat?sig=xyz',
            delete_url: '/api/files/job-bloat?sig=xyz',
            expires_at: new Date(Date.now() + 60000).toISOString(),
            ttl_seconds: 60,
            quota: {
              file_bytes_used: 0,
              file_bytes_max: 0,
              cv_used: 0,
              cv_max: 0,
              qr_used: 0,
              qr_max: 0,
              ai_used: 0,
              ai_max: 0,
              reset_at_wib: '2026-12-21T15:00:00+07:00'
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/files/job-bloat?sig=xyz' && (!init?.method || init.method === 'GET')) {
        return new Response(bloatedServerBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' }
        });
      }
      if (url === '/api/files/job-bloat?sig=xyz' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const pdfFile = new File([inputBytes], 'raport.pdf', { type: 'application/pdf' });
    const res = await compressFile(pdfFile, 'seimbang');

    expect(res.alreadyOptimal).toBe(true);
    expect(res.compressedBytes).toBe(2000);
    expect(res.compressedBytes).toBeLessThanOrEqual(res.originalBytes);
    expect(res.fileName).toBe('raport.pdf');
    expect(res.remoteJob).toBeUndefined();
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) => u === '/api/files/job-bloat?sig=xyz' && init?.method === 'DELETE'
      )
    ).toBe(true);
  });
});
