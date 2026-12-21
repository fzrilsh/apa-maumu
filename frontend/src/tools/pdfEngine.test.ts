import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import {
  buildMergedPdf,
  createBlankPdfPage,
  createTextPdfPage,
  importPdfPages,
  readJpegExifOrientation
} from './index';
import type { PdfAnnotation, PdfPageItem } from '../types/tools';

// Valid 1x1 transparent PNG data URL
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function extractAllPdfText(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
  try {
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .trim();
      out.push(text);
    }
    return out;
  } finally {
    await pdf.destroy();
  }
}

describe('pdfEngine studio capabilities', () => {
  it('creates an A4 blank page and swaps dimensions when rotated 90 or 270 degrees', async () => {
    const blank0 = createBlankPdfPage();
    expect(blank0.sourceKind).toBe('blank');
    expect(blank0.name).toBe('Halaman Kosong');
    expect(blank0.rotation).toBe(0);

    const blank90: PdfPageItem = { ...createBlankPdfPage(), rotation: 90 };
    const blank180: PdfPageItem = { ...createBlankPdfPage(), rotation: 180 };
    const blank270: PdfPageItem = { ...createBlankPdfPage(), rotation: 270 };

    const built = await buildMergedPdf([blank0, blank90, blank180, blank270], 'uji-rotasi');
    expect(built.pageCount).toBe(4);

    const loaded = await PDFDocument.load(new Uint8Array(await built.blob.arrayBuffer()));
    // 0 & 180 stay portrait A4 (595 x 842); 90 & 270 swap to landscape A4 (842 x 595)
    expect(Math.round(loaded.getPage(0).getWidth())).toBe(595);
    expect(Math.round(loaded.getPage(0).getHeight())).toBe(842);
    expect(Math.round(loaded.getPage(1).getWidth())).toBe(842);
    expect(Math.round(loaded.getPage(1).getHeight())).toBe(595);
    expect(Math.round(loaded.getPage(2).getWidth())).toBe(595);
    expect(Math.round(loaded.getPage(2).getHeight())).toBe(842);
    expect(Math.round(loaded.getPage(3).getWidth())).toBe(842);
    expect(Math.round(loaded.getPage(3).getHeight())).toBe(595);
  });

  it('rotates imported PDF pages cleanly at 90, 180, and 270 degrees', async () => {
    const src = await PDFDocument.create();
    const p1 = src.addPage([400, 600]);
    p1.drawText('Hal 1');
    const p2 = src.addPage([400, 600]);
    p2.drawText('Hal 2');
    src.addPage([400, 600]); // Intentionally blank page without Contents stream
    const srcBytes = new Uint8Array(await src.save());
    const file = new File([srcBytes], 'potret.pdf', { type: 'application/pdf' });

    const pages = await importPdfPages([file]);
    pages[0].rotation = 90;
    pages[1].rotation = 180;
    pages[2].rotation = 270;

    const built = await buildMergedPdf(pages, { outputName: 'rotasi-pdf' });
    const out = await PDFDocument.load(new Uint8Array(await built.blob.arrayBuffer()));

    expect(Math.round(out.getPage(0).getWidth())).toBe(600);
    expect(Math.round(out.getPage(0).getHeight())).toBe(400);
    expect(Math.round(out.getPage(1).getWidth())).toBe(400);
    expect(Math.round(out.getPage(1).getHeight())).toBe(600);
    expect(Math.round(out.getPage(2).getWidth())).toBe(600);
    expect(Math.round(out.getPage(2).getHeight())).toBe(400);
  });

  it('renders all 10 annotation types (including signature/image PNG data URLs) and page numbers cleanly', async () => {
    const annotations: PdfAnnotation[] = [
      {
        id: 'a-whiteout',
        type: 'whiteout',
        x: 0.1,
        y: 0.1,
        width: 0.25,
        height: 0.05
      },
      {
        id: 'a-redact',
        type: 'redact',
        x: 0.1,
        y: 0.18,
        width: 0.25,
        height: 0.05
      },
      {
        id: 'a-highlight',
        type: 'highlight',
        x: 0.1,
        y: 0.26,
        width: 0.35,
        height: 0.04,
        color: '#FDE047',
        opacity: 0.4
      },
      {
        id: 'a-rect',
        type: 'rect',
        x: 0.5,
        y: 0.1,
        width: 0.3,
        height: 0.12,
        color: '#0F6B5B',
        strokeWidth: 2
      },
      {
        id: 'a-line',
        type: 'line',
        x: 0.1,
        y: 0.35,
        width: 0.3,
        height: 0.02,
        color: '#DC2626',
        strokeWidth: 2,
        points: [
          { x: 0.1, y: 0.35 },
          { x: 0.4, y: 0.37 }
        ]
      },
      {
        id: 'a-arrow',
        type: 'arrow',
        x: 0.5,
        y: 0.3,
        width: 0.3,
        height: 0.1,
        color: '#0F6B5B',
        strokeWidth: 2,
        points: [
          { x: 0.5, y: 0.4 },
          { x: 0.8, y: 0.3 }
        ]
      },
      {
        id: 'a-draw',
        type: 'draw',
        x: 0.1,
        y: 0.42,
        width: 0.2,
        height: 0.08,
        color: '#1C1B18',
        strokeWidth: 2.5,
        points: [
          { x: 0.1, y: 0.45 },
          { x: 0.15, y: 0.42 },
          { x: 0.25, y: 0.48 }
        ]
      },
      {
        id: 'a-text',
        type: 'text',
        x: 0.1,
        y: 0.55,
        width: 0.5,
        height: 0.08,
        text: 'Disetujui oleh Mumu Studio',
        fontSizePt: 14,
        fontWeight: 'bold',
        fontStyle: 'italic',
        color: '#0F6B5B'
      },
      {
        id: 'a-signature',
        type: 'signature',
        x: 0.1,
        y: 0.7,
        width: 0.25,
        height: 0.1,
        imageDataUrl: TINY_PNG_DATA_URL
      },
      {
        id: 'a-image',
        type: 'image',
        x: 0.55,
        y: 0.7,
        width: 0.2,
        height: 0.1,
        imageDataUrl: TINY_PNG_DATA_URL
      }
    ];

    const annotatedBlank: PdfPageItem = {
      ...createBlankPdfPage(),
      annotations
    };
    const textPage = await createTextPdfPage('Halaman kedua berisi catatan.', 'Catatan');

    const built = await buildMergedPdf([annotatedBlank, textPage], {
      outputName: 'dokumen-edit',
      pageNumbers: 'bottom-right',
      pageNumberFormat: 'of-total'
    });

    expect(built.fileName).toBe('dokumen-edit.pdf');
    expect(built.pageCount).toBe(2);

    const outBytes = new Uint8Array(await built.blob.arrayBuffer());
    const texts = await extractAllPdfText(outBytes);
    expect(texts[0]).toContain('Disetujui oleh Mumu Studio');
    expect(texts[0]).toContain('1 / 2');
    expect(texts[1]).toContain('Halaman kedua berisi catatan.');
    expect(texts[1]).toContain('2 / 2');
  });

  it('supports subset page extraction and simple bottom-center page numbering', async () => {
    const src = await PDFDocument.create();
    for (let i = 0; i < 4; i++) {
      src.addPage([595, 842]);
    }
    const srcBytes = new Uint8Array(await src.save());
    const file = new File([srcBytes], 'empat-halaman.pdf', { type: 'application/pdf' });

    const imported = await importPdfPages([file]);
    expect(imported).toHaveLength(4);

    // Extract only pages 2 and 4 (0-indexed: 1 and 3)
    const subset = [imported[1], imported[3]];
    const built = await buildMergedPdf(subset, {
      outputName: 'halaman-pilihan',
      pageNumbers: 'bottom-center',
      pageNumberFormat: 'simple'
    });

    expect(built.pageCount).toBe(2);
    const texts = await extractAllPdfText(new Uint8Array(await built.blob.arrayBuffer()));
    expect(texts[0]).toContain('1');
    expect(texts[1]).toContain('2');
  });

  it('parses JPEG EXIF orientation (II little-endian & MM big-endian) and exports portrait PDF pages for EXIF 6 and 8', async () => {
    const buildExifJpeg = (
      orientation: number,
      littleEndian: boolean,
      rawWidth = 32,
      rawHeight = 16
    ): Uint8Array => {
      // TIFF header (8 bytes) + IFD0 count (2) + 1 entry (12) + next IFD (4) = 26 bytes
      const tiff = new Uint8Array(26);
      const tv = new DataView(tiff.buffer);
      tiff[0] = littleEndian ? 0x49 : 0x4d;
      tiff[1] = littleEndian ? 0x49 : 0x4d;
      tv.setUint16(2, 0x002a, littleEndian);
      tv.setUint32(4, 8, littleEndian); // IFD0 starts at offset 8
      tv.setUint16(8, 1, littleEndian); // 1 tag entry
      tv.setUint16(10, 0x0112, littleEndian); // Orientation tag
      tv.setUint16(12, 3, littleEndian); // SHORT
      tv.setUint32(14, 1, littleEndian); // count = 1
      tv.setUint16(18, orientation, littleEndian); // value

      // APP1 segment: FF E1 [lenHi lenLo] "Exif\0\0" + tiff
      const app1Len = 2 + 6 + tiff.length;
      const app1 = new Uint8Array(2 + app1Len);
      app1[0] = 0xff;
      app1[1] = 0xe1;
      app1[2] = (app1Len >> 8) & 0xff;
      app1[3] = app1Len & 0xff;
      app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
      app1.set(tiff, 10);

      // Minimal SOF0 frame declaring rawWidth x rawHeight (1 component)
      const sof0 = new Uint8Array([
        0xff, 0xc0, 0x00, 0x0b, 0x08,
        (rawHeight >> 8) & 0xff, rawHeight & 0xff,
        (rawWidth >> 8) & 0xff, rawWidth & 0xff,
        0x01, 0x01, 0x11, 0x00
      ]);

      // EOI
      const soi = new Uint8Array([0xff, 0xd8]);
      const eoi = new Uint8Array([0xff, 0xd9]);

      const out = new Uint8Array(soi.length + app1.length + sof0.length + eoi.length);
      let pos = 0;
      out.set(soi, pos); pos += soi.length;
      out.set(app1, pos); pos += app1.length;
      out.set(sof0, pos); pos += sof0.length;
      out.set(eoi, pos);
      return out;
    };

    const jpgExif6LE = buildExifJpeg(6, true, 32, 16);
    const jpgExif8BE = buildExifJpeg(8, false, 32, 16);
    const jpgNormal = buildExifJpeg(1, true, 32, 16);

    expect(readJpegExifOrientation(jpgExif6LE)).toBe(6);
    expect(readJpegExifOrientation(jpgExif8BE)).toBe(8);
    expect(readJpegExifOrientation(jpgNormal)).toBe(1);

    const file6 = new File([new Uint8Array(jpgExif6LE)], 'foto-exif6.jpg', { type: 'image/jpeg' });
    const file8 = new File([new Uint8Array(jpgExif8BE)], 'foto-exif8.jpg', { type: 'image/jpeg' });
    const file1 = new File([new Uint8Array(jpgNormal)], 'foto-normal.jpg', { type: 'image/jpeg' });

    const imported = await importPdfPages([file6, file8, file1]);
    expect(imported).toHaveLength(3);

    const built = await buildMergedPdf(imported, 'uji-exif');
    const outDoc = await PDFDocument.load(new Uint8Array(await built.blob.arrayBuffer()));
    expect(outDoc.getPageCount()).toBe(3);

    // Raw 32x16 landscape JPEG with EXIF 6 or 8 must export as portrait (width < height)
    expect(outDoc.getPage(0).getWidth()).toBeLessThan(outDoc.getPage(0).getHeight());
    expect(outDoc.getPage(1).getWidth()).toBeLessThan(outDoc.getPage(1).getHeight());
    // Raw 32x16 landscape JPEG with EXIF 1 stays landscape (width > height)
    expect(outDoc.getPage(2).getWidth()).toBeGreaterThan(outDoc.getPage(2).getHeight());
  });

  it('renders 1 pt minimum text annotations cleanly in buildMergedPdf', async () => {
    const page: PdfPageItem = {
      ...createBlankPdfPage(),
      annotations: [
        {
          id: 'tiny-1pt',
          type: 'text',
          x: 0.1,
          y: 0.2,
          width: 0.4,
          height: 0.05,
          text: 'Catatan mikro 1pt',
          fontSizePt: 1,
          color: '#1C1B18'
        }
      ]
    };

    const built = await buildMergedPdf([page], 'uji-1pt');
    expect(built.pageCount).toBe(1);

    const outBytes = new Uint8Array(await built.blob.arrayBuffer());
    expect(new TextDecoder().decode(outBytes.slice(0, 5))).toBe('%PDF-');
    const texts = await extractAllPdfText(outBytes);
    expect(texts[0]).toContain('Catatan mikro 1pt');
  });

  it('normalizes non-A4 portrait and landscape PDF pages uniformly to A4 when normalizeToA4 is true', async () => {
    const src = await PDFDocument.create();
    const smallPortrait = src.addPage([300, 500]);
    smallPortrait.drawText('Non-A4 Potret');
    const wideLandscape = src.addPage([900, 450]);
    wideLandscape.drawText('Non-A4 Lanskap');
    const srcBytes = new Uint8Array(await src.save());
    const file = new File([srcBytes], 'campuran.pdf', { type: 'application/pdf' });

    const imported = await importPdfPages([file]);
    const built = await buildMergedPdf(imported, {
      outputName: 'berkas-seragam-a4',
      normalizeToA4: true
    });

    expect(built.pageCount).toBe(2);
    const outDoc = await PDFDocument.load(new Uint8Array(await built.blob.arrayBuffer()));
    // Page 0: A4 portrait (595.28 x 841.89)
    expect(Math.round(outDoc.getPage(0).getWidth())).toBe(595);
    expect(Math.round(outDoc.getPage(0).getHeight())).toBe(842);
    // Page 1: A4 landscape (841.89 x 595.28)
    expect(Math.round(outDoc.getPage(1).getWidth())).toBe(842);
    expect(Math.round(outDoc.getPage(1).getHeight())).toBe(595);
  });
});
