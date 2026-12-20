import { describe, expect, it, vi, afterEach } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun
} from 'docx';
import {
  buildCvDocuments,
  buildMergedPdf,
  createTextPdfPage,
  extractCvSourceText,
  formatWordDocument,
  generateQrCode,
  importPdfPages,
  renderCvDocx
} from '../index';
import type { CvStructuredData, WordFormatConfig } from '../../types/tools';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('qrEngine', () => {
  it('generates real SVG and PNG bytes for URL, WhatsApp, and WiFi payloads', async () => {
    const urlQr = await generateQrCode({
      mode: 'url',
      content: 'apamaumu.id'
    });
    expect(urlQr.encodedPayload).toBe('https://apamaumu.id');
    expect(urlQr.svgString).toContain('<svg');
    expect(urlQr.svgString).toContain('</svg>');
    expect(urlQr.pngDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const pngBytes = new Uint8Array(await urlQr.pngBlob.arrayBuffer());
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes[1]).toBe(0x50);
    expect(pngBytes[2]).toBe(0x4e);
    expect(pngBytes[3]).toBe(0x47);

    const waQr = await generateQrCode({
      mode: 'whatsapp',
      content: '',
      phone: '0812-3456-7890',
      message: 'Halo Mumu'
    });
    expect(waQr.encodedPayload).toBe('https://wa.me/6281234567890?text=Halo%20Mumu');

    const wifiQr = await generateQrCode({
      mode: 'wifi',
      content: '',
      ssid: 'KopiPagi',
      encryption: 'WPA',
      password: 'rahasia;123'
    });
    expect(wifiQr.encodedPayload).toBe('WIFI:T:WPA;S:KopiPagi;P:rahasia\\;123;;');
  });

  it('rejects empty QR input with a clear Indonesian message', async () => {
    await expect(
      generateQrCode({ mode: 'text', content: '   ' })
    ).rejects.toThrow(/Masukkan teks/);
  });
});

describe('wordEngine', () => {
  const skripsiConfig: WordFormatConfig = {
    presetId: 'skripsi',
    label: 'Skripsi / Paper Indonesia',
    summary: 'A4, Margin 4-4-3-3 cm, Times New Roman 12pt, Spasi 1.5, Rata Kanan-Kiri',
    paper: 'A4',
    topCm: 4,
    leftCm: 4,
    bottomCm: 3,
    rightCm: 3,
    fontFamily: 'Times New Roman',
    fontSizePt: 12,
    lineSpacing: 1.5,
    alignment: 'both'
  };

  it('formats an existing .docx to A4 4-4-3-3 twips while preserving text, tables, and embedded images', async () => {
    const sampleDoc = new Document({
      sections: [
        {
          children: [
            new Paragraph({
              children: [new TextRun({ text: 'Bab I Pendahuluan Skripsi', bold: true })]
            }),
            new Table({
              rows: [
                new TableRow({
                  children: [
                    new TableCell({ children: [new Paragraph('Kolom Satu')] }),
                    new TableCell({ children: [new Paragraph('Kolom Dua')] })
                  ]
                })
              ]
            })
          ]
        }
      ]
    });

    const baseBytes = new Uint8Array(await Packer.toArrayBuffer(sampleDoc));
    // Inject a drawing paragraph and media asset into the source .docx to verify preservation
    const srcZip = await JSZip.loadAsync(baseBytes);
    const origXml = await srcZip.file('word/document.xml')!.async('string');
    const xmlWithDrawing = origXml.replace(
      '</w:body>',
      '<w:p><w:r><w:drawing><wp:inline><a:graphic/></wp:inline></w:drawing></w:r></w:p></w:body>'
    );
    srcZip.file('word/document.xml', xmlWithDrawing);
    srcZip.file('word/media/sample.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    const enrichedBytes = await srcZip.generateAsync({ type: 'uint8array' });

    const inputFile = new File([new Uint8Array(enrichedBytes)], 'draft-skripsi.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });

    const result = await formatWordDocument({
      file: inputFile,
      config: skripsiConfig
    });

    expect(result.fileName).toBe('draft-skripsi-rapi.docx');
    const outZip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const outDocXml = await outZip.file('word/document.xml')!.async('string');
    const outStylesXml = await outZip.file('word/styles.xml')!.async('string');

    // Verify exact A4 dimensions & 4-4-3-3 cm twips (1 cm = 567 twips)
    expect(outDocXml).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(outDocXml).toContain('w:top="2268"');
    expect(outDocXml).toContain('w:left="2268"');
    expect(outDocXml).toContain('w:bottom="1701"');
    expect(outDocXml).toContain('w:right="1701"');

    // Verify font, size, line spacing 1.5 (360), and justify alignment
    expect(outDocXml).toContain('w:ascii="Times New Roman"');
    expect(outDocXml).toContain('<w:sz w:val="24"/>');
    expect(outDocXml).toContain('w:line="360"');
    expect(outDocXml).toContain('<w:jc w:val="both"/>');

    // Verify styles.xml defaults updated
    expect(outStylesXml).toContain('w:ascii="Times New Roman"');
    expect(outStylesXml).toContain('<w:sz w:val="24"/>');

    // Verify existing text, bold formatting, table, drawing, and media preserved
    expect(outDocXml).toContain('Bab I Pendahuluan Skripsi');
    expect(outDocXml).toContain('<w:b/>');
    expect(outDocXml).toContain('<w:tbl>');
    expect(outDocXml).toContain('Kolom Satu');
    expect(outDocXml).toContain('<w:drawing>');
    expect(outZip.file('word/media/sample.png')).not.toBeNull();
  });

  it('creates a valid formatted .docx from plain pasted text and supports F4/Letter presets', async () => {
    const suratConfig: WordFormatConfig = {
      presetId: 'surat',
      label: 'Surat Resmi / Dinas',
      summary: 'F4, Margin 2.5 cm',
      paper: 'F4',
      topCm: 2.5,
      leftCm: 2.5,
      bottomCm: 2.5,
      rightCm: 2.5,
      fontFamily: 'Times New Roman',
      fontSizePt: 12,
      lineSpacing: 1.0,
      alignment: 'left'
    };

    const result = await formatWordDocument({
      rawText: 'Kepada Yth. Bapak/Ibu Pimpinan\n\nDengan hormat, bersama surat ini kami sampaikan.',
      fileName: 'surat-permohonan',
      config: suratConfig
    });

    expect(result.fileName).toBe('surat-permohonan-rapi.docx');
    const outZip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const outDocXml = await outZip.file('word/document.xml')!.async('string');

    expect(outDocXml).toContain('<w:pgSz w:w="12240" w:h="18720"/>');
    expect(outDocXml).toContain('w:top="1418"');
    expect(outDocXml).toContain('w:line="240"');
    expect(outDocXml).toContain('Kepada Yth. Bapak/Ibu Pimpinan');
  });
});

describe('pdfEngine', () => {
  it('imports multi-page PDFs, adds text pages, reorders pages, and builds a valid merged PDF', async () => {
    const pdfA = await PDFDocument.create();
    pdfA.addPage([400, 600]);
    pdfA.addPage([500, 700]);
    const pdfABytes = new Uint8Array(await pdfA.save());

    const pdfB = await PDFDocument.create();
    pdfB.addPage([600, 800]);
    const pdfBBytes = new Uint8Array(await pdfB.save());

    const fileA = new File([pdfABytes], 'lampiran-a.pdf', { type: 'application/pdf' });
    const fileB = new File([pdfBBytes], 'lampiran-b.pdf', { type: 'application/pdf' });

    const imported = await importPdfPages([fileA, fileB]);
    expect(imported).toHaveLength(3);
    expect(imported[0].pageIndex).toBe(0);
    expect(imported[1].pageIndex).toBe(1);
    expect(imported[2].pageIndex).toBe(0);

    const textPage = await createTextPdfPage('# Ringkasan Lampiran\nIni catatan tambahan.', 'Catatan');

    // Reorder: pdfB page 0, textPage, pdfA page 1 (omit pdfA page 0)
    const reordered = [imported[2], textPage, imported[1]];
    const merged = await buildMergedPdf(reordered, 'berkas-ujian');

    expect(merged.fileName).toBe('berkas-ujian.pdf');
    expect(merged.pageCount).toBe(3);

    const outBytes = new Uint8Array(await merged.blob.arrayBuffer());
    const header = new TextDecoder().decode(outBytes.slice(0, 5));
    expect(header).toBe('%PDF-');

    const loaded = await PDFDocument.load(outBytes);
    expect(loaded.getPageCount()).toBe(3);
    // Verify reordered page sizes match [pdfB(600x800), A4 text(595.28x841.89), pdfA p2(500x700)]
    expect(Math.round(loaded.getPage(0).getWidth())).toBe(600);
    expect(Math.round(loaded.getPage(1).getWidth())).toBe(595);
    expect(Math.round(loaded.getPage(2).getWidth())).toBe(500);
  });

  it('imports Office documents via worker API and cleans up remote temporary file', async () => {
    const convertedPdf = await PDFDocument.create();
    convertedPdf.addPage([595, 842]);
    const convertedBytes = new Uint8Array(await convertedPdf.save());

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/worker/office-to-pdf' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            job_id: 'job-123',
            filename: 'laporan.pdf',
            size_bytes: convertedBytes.byteLength,
            download_url: '/api/files/job-123?sig=abc',
            delete_url: '/api/files/job-123?sig=abc',
            expires_at: new Date(Date.now() + 60000).toISOString(),
            ttl_seconds: 60,
            quota: {
              file_bytes_used: 1024,
              file_bytes_max: 15728640,
              cv_used: 0,
              cv_max: 1,
              qr_used: 0,
              qr_max: 10,
              ai_used: 0,
              ai_max: 20,
              reset_at_wib: '2026-12-21T00:00:00+07:00'
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/files/job-123?sig=abc' && (!init?.method || init.method === 'GET')) {
        return new Response(convertedBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' }
        });
      }
      if (url === '/api/files/job-123?sig=abc' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response('Not Found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const docxFile = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'laporan.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });

    const pages = await importPdfPages([docxFile]);
    expect(pages).toHaveLength(1);
    expect(pages[0].sourceKind).toBe('office');
    expect(pages[0].typeLabel).toBe('Dokumen Office Hal. 1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('cvEngine', () => {
  it('deterministically renders Harvard ATS table-free editable DOCX with right-aligned dates, contacts, and all sections', async () => {
    const sampleCv: CvStructuredData = {
      fullName: 'Budi Santoso',
      roleTitle: 'Frontend Developer',
      email: 'budi@example.com',
      phone: '08123456789',
      location: 'Jakarta, Indonesia',
      linkedinOrPortfolio: 'github.com/budisantoso',
      summary: 'Pengembang antarmuka web dengan pengalaman 3 tahun membangun aplikasi responsif.',
      experiences: [
        {
          role: 'Frontend Engineer',
          company: 'PT Karya Digital',
          period: 'Jan 2023 - Sekarang',
          bullets: [
            'Meningkatkan kecepatan muat halaman sebesar 35% melalui optimasi aset.',
            'Membangun komponen formulir aksesibel yang dipakai 50.000 pengguna bulanan.'
          ]
        }
      ],
      education: [
        {
          degree: 'S1 Teknik Informatika',
          institution: 'Universitas Indonesia',
          period: '2018 - 2022',
          details: 'IPK 3.72 / 4.00'
        }
      ],
      skills: ['TypeScript', 'React', 'Tailwind CSS', 'Pengujian Otomatis'],
      projects: [
        {
          name: 'Platform E-Commerce Lokal',
          techOrRole: 'React, TypeScript, Go',
          period: '2024',
          link: 'github.com/budi/shop',
          bullets: [
            'Membangun alur checkout satu halaman dengan validasi keranjang secara waktu nyata.'
          ]
        }
      ],
      skillGroups: [
        {
          category: 'Programming Languages',
          items: ['TypeScript', 'JavaScript', 'Go']
        },
        {
          category: 'Alat & Pengujian',
          items: ['Vitest', 'Docker', 'Git']
        }
      ],
      certifications: ['Google Mobile Web Specialist'],
      achievements: ['Juara 2 Hackathon Inovasi Digital 2023']
    };

    const output = await renderCvDocx(sampleCv);
    expect(output.docxFileName).toBe('cv-ats-budi-santoso.docx');

    // Verify DOCX validity, Harvard layout, right-aligned tab stops, 0.65in margins, and zero table/em-dash traps
    const docxZip = await JSZip.loadAsync(await output.docxBlob.arrayBuffer());
    const docXml = await docxZip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('Budi Santoso');
    expect(docXml).toContain('budi@example.com');
    expect(docXml).toContain('08123456789');
    expect(docXml).toContain('github.com/budisantoso');
    expect(docXml).toContain('PENGALAMAN KERJA');
    expect(docXml).toContain('PT Karya Digital');
    expect(docXml).toContain('PROYEK UNGGULAN');
    expect(docXml).toContain('Platform E-Commerce Lokal');
    expect(docXml).toContain('KEAHLIAN');
    expect(docXml).toContain('Programming Languages: ');
    expect(docXml).toContain('TypeScript, JavaScript, Go');
    expect(docXml).toContain('PRESTASI &amp; PENGHARGAAN');
    expect(docXml).toContain('Juara 2 Hackathon Inovasi Digital 2023');
    expect(docXml).toContain('SERTIFIKASI');
    expect(docXml).toContain('Google Mobile Web Specialist');
    // Right-aligned date tab stops, real <w:tab/> element, and 0.65in (936 twips) margins
    expect(docXml).toContain('w:val="right"');
    expect(docXml).toContain('w:pos="10034"');
    expect(docXml).toContain('<w:tab/>');
    expect(docXml).toContain('w:top="936"');
    expect(docXml).not.toContain('<w:tbl>');
    expect(docXml).not.toContain('<w:cols w:num="2"');
    expect(docXml).not.toContain('\u2014');

    // Default ordering (educationFirst omitted/false): PENGALAMAN KERJA before PENDIDIKAN
    expect(docXml.indexOf('PENGALAMAN KERJA')).toBeLessThan(docXml.indexOf('PENDIDIKAN'));

    // Fresh graduate ordering (educationFirst: true): PENDIDIKAN before PENGALAMAN KERJA
    const gradOutput = await renderCvDocx({ ...sampleCv, educationFirst: true });
    const gradZip = await JSZip.loadAsync(await gradOutput.docxBlob.arrayBuffer());
    const gradXml = await gradZip.file('word/document.xml')!.async('string');
    expect(gradXml.indexOf('PENDIDIKAN')).toBeLessThan(gradXml.indexOf('PENGALAMAN KERJA'));
  });

  it('extracts CV text cleanly from .txt, .rtf, real .docx, and real 10-page .pdf files (capped at 18000 chars)', async () => {
    // 1. Plain text & 18000 char cap
    const longText = `Raka Pratama\nAdmin Gudang\n${'Pengalaman input stok Excel. '.repeat(800)}`;
    const txtFile = new File([longText], 'cv-lama.txt', { type: 'text/plain' });
    const txtRes = await extractCvSourceText(txtFile);
    expect(txtRes.sourceType).toBe('text');
    expect(txtRes.text).toContain('Raka Pratama');
    expect(txtRes.text.length).toBeGreaterThan(8500);
    expect(txtRes.text.length).toBeLessThanOrEqual(18000);

    // 2. RTF stripping
    const rtfBody = '{\\rtf1\\ansi{\\fonttbl\\f0 Calibri;} Sinta Dewi\\par Staff Administrasi Jakarta\\par }';
    const rtfFile = new File([rtfBody], 'cv-lama.rtf', { type: 'application/rtf' });
    const rtfRes = await extractCvSourceText(rtfFile);
    expect(rtfRes.sourceType).toBe('text');
    expect(rtfRes.text).toContain('Sinta Dewi');
    expect(rtfRes.text).toContain('Staff Administrasi Jakarta');
    expect(rtfRes.text).not.toContain('\\rtf1');

    // 3. Real .docx extraction (with XML entity decoding)
    const docxDoc = new Document({
      sections: [
        {
          children: [
            new Paragraph('Dewi Lestari & Partner'),
            new Paragraph('Admin Operasional (2022 - 2025)'),
            new Paragraph('Mengelola arsip faktur & rekap stok bulanan.')
          ]
        }
      ]
    });
    const docxBytes = new Uint8Array(await Packer.toArrayBuffer(docxDoc));
    const docxFile = new File([docxBytes], 'cv-dewi.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
    const docxRes = await extractCvSourceText(docxFile);
    expect(docxRes.sourceType).toBe('docx');
    expect(docxRes.text).toContain('Dewi Lestari & Partner');
    expect(docxRes.text).toContain('Admin Operasional (2022 - 2025)');
    expect(docxRes.text).toContain('Mengelola arsip faktur & rekap stok bulanan.');

    // 4. Real selectable multi-page .pdf extraction (reads up to 10 pages)
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 10; i++) {
      const page = pdfDoc.addPage([595, 842]);
      page.drawText(
        i === 1
          ? 'Budi Santoso - Frontend Developer Jakarta Selatan'
          : `Halaman ${i}: Pengalaman proyek perangkat lunak dengan TypeScript.`,
        { x: 50, y: 780, size: 12, font }
      );
    }
    const pdfBytes = new Uint8Array(await pdfDoc.save());
    const pdfFile = new File([pdfBytes], 'cv-budi.pdf', { type: 'application/pdf' });
    const pdfRes = await extractCvSourceText(pdfFile);
    expect(pdfRes.sourceType).toBe('pdf');
    expect(pdfRes.pageCount).toBe(10);
    expect(pdfRes.text).toContain('Budi Santoso');
    expect(pdfRes.text).toContain('Halaman 10');
  });

  it('allows buildCvDocuments when existingCvText is provided even if form fields are blank', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          reply: 'CV selesai dirapikan.',
          cv_data: {
            fullName: 'Raka Pratama',
            roleTitle: 'Admin Gudang',
            summary: 'Berpengalaman mengelola stok barang.',
            experiences: [
              {
                role: 'Staf Gudang',
                company: 'Toko Bangunan Jaya',
                period: '2024 - 2025',
                bullets: ['Menginput data stok masuk dan keluar memakai Excel.']
              }
            ],
            education: [
              {
                degree: 'SMK Akuntansi',
                institution: 'SMK Negeri 1',
                period: '2020 - 2023'
              }
            ],
            skills: ['Microsoft Excel', 'Pencatatan Stok']
          },
          review_notes: {
            filteredOut: ['Menghapus status nikah dan hobi umum'],
            improvements: ['Mengubah kalimat pasif menjadi poin kerja aktif'],
            suggestions: ['Tambahkan rata-rata jumlah SKU yang dicatat per minggu']
          },
          quota: {
            file_bytes_used: 0,
            file_bytes_max: 15728640,
            cv_used: 1,
            cv_max: 1,
            qr_used: 0,
            qr_max: 10,
            ai_used: 0,
            ai_max: 20,
            reset_at_wib: '2026-12-21T00:00:00+07:00'
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await buildCvDocuments({
      fullName: '',
      roleTitle: '',
      email: 'raka@example.com',
      phone: '081999888777',
      location: 'Bandung',
      linkedinOrPortfolio: 'linkedin.com/in/rakapratama',
      rawExperienceText: '',
      rawSkillsText: '',
      existingCvText: 'Raka Pratama, Admin Gudang, pernah input stok di toko bangunan.'
    });
    expect(res.docxFileName).toBe('cv-ats-raka-pratama.docx');
    expect(res.structuredData.email).toBe('raka@example.com');
    expect(res.structuredData.phone).toBe('081999888777');
    expect(res.structuredData.location).toBe('Bandung');
    expect(res.structuredData.linkedinOrPortfolio).toBe('linkedin.com/in/rakapratama');
    expect(res.reviewNotes?.filteredOut).toEqual(['Menghapus status nikah dan hobi umum']);
    expect(res.reviewNotes?.improvements).toEqual(['Mengubah kalimat pasif menjadi poin kerja aktif']);
    expect(res.reviewNotes?.suggestions).toEqual([
      'Tambahkan rata-rata jumlah SKU yang dicatat per minggu'
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const outZip = await JSZip.loadAsync(await res.docxBlob.arrayBuffer());
    const docXml = await outZip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('raka@example.com');
    expect(docXml).toContain('081999888777');
  });
});
