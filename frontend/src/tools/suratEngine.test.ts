import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import {
  renderSuratDocx,
  renderSuratPdf,
  resolveClosingSalutation
} from './index';
import type { SuratData } from '../types/tools';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('suratEngine', () => {
  const sampleSurat: SuratData = {
    judul: 'SURAT PERNYATAAN',
    kotaTanggal: 'Jakarta, 21 Desember 2026',
    nomorSurat: '01/SP/XII/2026',
    perihal: 'Pernyataan Kesanggupan Kerja',
    tujuanNama: 'Ibu Dina Larasati',
    tujuanInstansi: 'PT Maju Bersama',
    salamPembuka: 'Dengan hormat,',
    paragrafPembuka: 'Saya yang bertanda tangan di bawah ini menyatakan kesanggupan bekerja sesuai jadwal.',
    paragrafIsi: [
      'Surat pernyataan ini dibuat secara sadar tanpa paksaan dari pihak mana pun.'
    ],
    paragrafPenutup: 'Demikian surat pernyataan ini saya buat untuk dipergunakan sebagaimana mestinya.',
    salamPenutup: 'Hormat saya,',
    namaPenandatangan: 'Budi Santoso',
    jabatanPenandatangan: 'Pelamar Kerja',
    butuhMeterai: true
  };

  it('renders formal A4 .docx and .pdf letters with optional Meterai box and signature PNG', async () => {
    const [docxBlob, pdfBlob] = await Promise.all([
      renderSuratDocx(sampleSurat, TINY_PNG_DATA_URL),
      renderSuratPdf(sampleSurat, TINY_PNG_DATA_URL)
    ]);

    const zip = await JSZip.loadAsync(await docxBlob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('SURAT PERNYATAAN');
    expect(docXml).toContain('Times New Roman');
    expect(docXml).toContain('w:top="1701"');
    expect(docXml).toContain('[ Meterai / e-Meterai Rp10.000 ]');
    expect(docXml).toContain('Budi Santoso');
    expect(Object.keys(zip.files).some((k) => k.startsWith('word/media/'))).toBe(true);

    const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(1);

    const parsed = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
    try {
      const p1 = await parsed.getPage(1);
      const tc = await p1.getTextContent();
      const text = tc.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      expect(text).toContain('SURAT PERNYATAAN');
      expect(text).toContain('Meterai / e-Meterai Rp10.000');
      expect(text).toContain('Budi Santoso');
    } finally {
      await parsed.destroy();
    }
  });

  it('prevents duplicate sender name in closing salutation across resolveClosingSalutation, DOCX, and PDF', async () => {
    expect(
      resolveClosingSalutation('Fazril Syaveral Hillaby', 'Fazril Syaveral Hillaby')
    ).toBe('Hormat saya,');
    expect(
      resolveClosingSalutation(
        'Hormat saya, Fazril Syaveral Hillaby',
        'Fazril Syaveral Hillaby'
      )
    ).toBe('Hormat saya,');
    expect(
      resolveClosingSalutation(
        'Yang membuat pernyataan,',
        'Fazril Syaveral Hillaby'
      )
    ).toBe('Yang membuat pernyataan,');

    const duplicatedSurat: SuratData = {
      ...sampleSurat,
      salamPenutup: 'Hormat saya, Fazril Syaveral Hillaby',
      namaPenandatangan: 'Fazril Syaveral Hillaby'
    };

    const [docxBlob, pdfBlob] = await Promise.all([
      renderSuratDocx(duplicatedSurat),
      renderSuratPdf(duplicatedSurat)
    ]);

    const zip = await JSZip.loadAsync(await docxBlob.arrayBuffer());
    const docXml = await zip.file('word/document.xml')!.async('string');
    const docxMatches = docXml.match(/Fazril Syaveral Hillaby/g) || [];
    expect(docxMatches).toHaveLength(1);
    expect(docXml).toContain('Hormat saya,');

    const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());
    const parsed = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
    try {
      const p1 = await parsed.getPage(1);
      const tc = await p1.getTextContent();
      const text = tc.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      const pdfMatches = text.match(/Fazril Syaveral Hillaby/g) || [];
      expect(pdfMatches).toHaveLength(1);
      expect(text).toContain('Hormat saya,');
    } finally {
      await parsed.destroy();
    }
  });
});
