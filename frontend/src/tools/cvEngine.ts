import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Tab,
  TabStopType,
  TextRun
} from 'docx';
import { requestCvPolish } from '../lib/api';
import { extractTextFromFile } from './extractEngine';
import type { CvBuildResult, CvInputPayload, CvStructuredData } from '../types/tools';

const CV_SOURCE_MAX_CHARS = 18000;
const CV_PDF_MAX_PAGES = 10;
// A4 width (11906) - left margin (936) - right margin (936) = 10034 twips
const HARVARD_MARGIN_TWIPS = 936;
const HARVARD_RIGHT_TAB_TWIPS = 10034;

let cvPdfWorkerReady = false;

function ensureCvPdfWorker(): void {
  if (!cvPdfWorkerReady && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    cvPdfWorkerReady = true;
  }
}

function sanitizeDocxText(text: string): string {
  return text
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\s+\u2013\s+/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/\u2014/g, ', ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'kandidat';
}

function makeDocxSectionHeading(title: string): Paragraph {
  return new Paragraph({
    spacing: { before: 160, after: 70 },
    border: {
      bottom: {
        color: 'B8B8B8',
        size: 6,
        style: BorderStyle.SINGLE,
        space: 2
      }
    },
    children: [
      new TextRun({
        text: sanitizeDocxText(title),
        bold: true,
        font: 'Calibri',
        size: 21,
        color: '1C1C1C'
      })
    ]
  });
}

function makeRightAlignedHeadingRow(
  leftText: string,
  rightDate?: string,
  subMeta?: string
): Paragraph {
  const runs: TextRun[] = [
    new TextRun({
      text: sanitizeDocxText(leftText),
      bold: true,
      font: 'Calibri',
      size: 21,
      color: '1C1C1C'
    })
  ];

  if (subMeta?.trim()) {
    runs.push(
      new TextRun({
        text: ` | ${sanitizeDocxText(subMeta)}`,
        font: 'Calibri',
        size: 20,
        color: '4B5563'
      })
    );
  }

  const cleanDate = rightDate?.trim() ? sanitizeDocxText(rightDate) : '';
  if (cleanDate) {
    runs.push(
      new TextRun({
        children: [new Tab(), cleanDate],
        font: 'Calibri',
        size: 19,
        color: '4B5563'
      })
    );
  }

  return new Paragraph({
    spacing: { before: 80, after: 30 },
    tabStops: cleanDate
      ? [{ type: TabStopType.RIGHT, position: HARVARD_RIGHT_TAB_TWIPS }]
      : undefined,
    children: runs
  });
}

function makeBulletParagraph(text: string): Paragraph {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 35, line: 260 },
    children: [
      new TextRun({
        text: sanitizeDocxText(text),
        font: 'Calibri',
        size: 21,
        color: '1C1C1C'
      })
    ]
  });
}

async function renderAtsDocx(data: CvStructuredData): Promise<Blob> {
  const children: Paragraph[] = [];

  // Single-column Harvard ATS header (zero tables, zero columns)
  children.push(
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { after: 30 },
      children: [
        new TextRun({
          text: sanitizeDocxText(data.fullName),
          bold: true,
          font: 'Calibri',
          size: 36,
          color: '1C1C1C'
        })
      ]
    })
  );

  if (data.roleTitle?.trim()) {
    children.push(
      new Paragraph({
        spacing: { after: 35 },
        children: [
          new TextRun({
            text: sanitizeDocxText(data.roleTitle),
            font: 'Calibri',
            size: 22,
            color: '4B5563'
          })
        ]
      })
    );
  }

  const contactItems = [
    data.email,
    data.phone,
    data.location,
    data.linkedinOrPortfolio
  ]
    .map((v) => (v ? sanitizeDocxText(v) : ''))
    .filter(Boolean);

  if (contactItems.length > 0) {
    children.push(
      new Paragraph({
        spacing: { after: 110 },
        border: {
          bottom: {
            color: '1C1C1C',
            size: 8,
            style: BorderStyle.SINGLE,
            space: 4
          }
        },
        children: [
          new TextRun({
            text: contactItems.join(' | '),
            font: 'Calibri',
            size: 19,
            color: '4B5563'
          })
        ]
      })
    );
  } else {
    children.push(
      new Paragraph({
        spacing: { after: 90 },
        border: {
          bottom: {
            color: '1C1C1C',
            size: 8,
            style: BorderStyle.SINGLE,
            space: 4
          }
        },
        children: []
      })
    );
  }

  if (data.summary?.trim()) {
    children.push(makeDocxSectionHeading('RINGKASAN PROFIL'));
    children.push(
      new Paragraph({
        spacing: { after: 80, line: 264 },
        children: [
          new TextRun({
            text: sanitizeDocxText(data.summary),
            font: 'Calibri',
            size: 21,
            color: '1C1C1C'
          })
        ]
      })
    );
  }

  const appendExperienceSection = () => {
    if (!data.experiences || data.experiences.length === 0) return;
    children.push(makeDocxSectionHeading('PENGALAMAN KERJA'));
    for (const exp of data.experiences) {
      const roleCompany = [exp.role, exp.company].filter(Boolean).join(' | ');
      children.push(makeRightAlignedHeadingRow(roleCompany, exp.period));
      for (const bullet of exp.bullets || []) {
        if (!bullet.trim()) continue;
        children.push(makeBulletParagraph(bullet));
      }
    }
  };

  const appendProjectsSection = () => {
    if (!data.projects || data.projects.length === 0) return;
    children.push(makeDocxSectionHeading('PROYEK UNGGULAN'));
    for (const proj of data.projects) {
      const metaParts = [proj.techOrRole?.trim(), proj.link?.trim()]
        .filter((v): v is string => Boolean(v))
        .join(' | ');
      children.push(
        makeRightAlignedHeadingRow(proj.name, proj.period, metaParts || undefined)
      );
      for (const bullet of proj.bullets || []) {
        if (!bullet.trim()) continue;
        children.push(makeBulletParagraph(bullet));
      }
    }
  };

  const appendEducationSection = () => {
    if (!data.education || data.education.length === 0) return;
    children.push(makeDocxSectionHeading('PENDIDIKAN'));
    for (const edu of data.education) {
      const eduTitle = [edu.degree, edu.institution].filter(Boolean).join(' | ');
      children.push(makeRightAlignedHeadingRow(eduTitle, edu.period));
      if (edu.details?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 45, line: 256 },
            children: [
              new TextRun({
                text: sanitizeDocxText(edu.details),
                font: 'Calibri',
                size: 21,
                color: '1C1C1C'
              })
            ]
          })
        );
      }
    }
  };

  if (data.educationFirst) {
    appendEducationSection();
    appendExperienceSection();
    appendProjectsSection();
  } else {
    appendExperienceSection();
    appendProjectsSection();
    appendEducationSection();
  }

  const validGroups = (data.skillGroups || []).filter(
    (g) => g.category?.trim() && Array.isArray(g.items) && g.items.some((i) => i.trim())
  );
  if (validGroups.length > 0) {
    children.push(makeDocxSectionHeading('KEAHLIAN'));
    for (const group of validGroups) {
      const categoryLabel = `${sanitizeDocxText(group.category)}: `;
      const itemsLine = group.items
        .map((i) => sanitizeDocxText(i))
        .filter(Boolean)
        .join(', ');
      children.push(
        new Paragraph({
          spacing: { after: 45, line: 260 },
          children: [
            new TextRun({
              text: categoryLabel,
              bold: true,
              font: 'Calibri',
              size: 21,
              color: '1C1C1C'
            }),
            new TextRun({
              text: itemsLine,
              font: 'Calibri',
              size: 21,
              color: '1C1C1C'
            })
          ]
        })
      );
    }
  } else if (data.skills && data.skills.length > 0) {
    children.push(makeDocxSectionHeading('KEAHLIAN'));
    children.push(
      new Paragraph({
        spacing: { after: 80, line: 260 },
        children: [
          new TextRun({
            text: data.skills.map((s) => sanitizeDocxText(s)).filter(Boolean).join(', '),
            font: 'Calibri',
            size: 21,
            color: '1C1C1C'
          })
        ]
      })
    );
  }

  if (data.achievements && data.achievements.length > 0) {
    children.push(makeDocxSectionHeading('PRESTASI & PENGHARGAAN'));
    for (const ach of data.achievements) {
      if (!ach.trim()) continue;
      children.push(makeBulletParagraph(ach));
    }
  }

  if (data.certifications && data.certifications.length > 0) {
    children.push(makeDocxSectionHeading('SERTIFIKASI'));
    for (const cert of data.certifications) {
      if (!cert.trim()) continue;
      children.push(makeBulletParagraph(cert));
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838
            },
            margin: {
              top: HARVARD_MARGIN_TWIPS,
              right: HARVARD_MARGIN_TWIPS,
              bottom: HARVARD_MARGIN_TWIPS,
              left: HARVARD_MARGIN_TWIPS
            }
          }
        },
        children
      }
    ]
  });

  const buffer = await Packer.toArrayBuffer(doc);
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
}

export interface CvSourceExtractResult {
  text: string;
  sourceType: 'pdf' | 'docx' | 'text' | 'image';
  pageCount?: number;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10))
    );
}

function normalizeExtractedCvText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, CV_SOURCE_MAX_CHARS)
    .trim();
}

function stripBasicRtf(raw: string): string {
  return raw
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\par[d]?\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '');
}

function extractTextFromDocxXml(documentXml: string): string {
  const paragraphMatches = documentXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g);
  if (!paragraphMatches) {
    return '';
  }

  const lines: string[] = [];
  for (const paraXml of paragraphMatches) {
    const withBreaks = paraXml
      .replace(/<w:tab\s*\/>/g, '\t')
      .replace(/<w:(?:br|cr)(?:\s[^>]*)?\/>/g, '\n');

    const textParts: string[] = [];
    const textRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let match: RegExpExecArray | null;
    while ((match = textRegex.exec(withBreaks)) !== null) {
      textParts.push(decodeXmlEntities(match[1]));
    }

    const line = textParts.join('').trim();
    if (line) {
      lines.push(line);
    }
  }

  return lines.join('\n');
}

export async function extractCvSourceText(
  file: File,
  onProgress?: (label: string) => void
): Promise<CvSourceExtractResult> {
  const name = file.name || '';
  const lower = name.toLowerCase();

  const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
  const isDocx =
    lower.endsWith('.docx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isLegacyDoc = lower.endsWith('.doc') || file.type === 'application/msword';
  const isImage =
    file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(lower);
  const isRtf = lower.endsWith('.rtf') || file.type === 'application/rtf';
  const isPlainText =
    isRtf ||
    file.type.startsWith('text/') ||
    /\.(txt|md|markdown|csv)$/i.test(lower);

  if (isLegacyDoc) {
    throw new Error(
      'Format .doc lama belum didukung. Simpan ulang CV sebagai .docx atau PDF lalu unggah lagi ya.'
    );
  }

  if (isPdf) {
    onProgress?.('Lagi membaca isi file PDF...');
    ensureCvPdfWorker();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;
    try {
      pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    } catch {
      throw new Error('File PDF ini terkunci kata sandi atau rusak. Periksa dulu ya.');
    }

    let pageCount = 0;
    const pageTexts: string[] = [];
    try {
      pageCount = pdf.numPages;
      const limit = Math.min(pageCount, CV_PDF_MAX_PAGES);
      for (let i = 1; i <= limit; i++) {
        onProgress?.(`Membaca halaman ${i} dari ${limit}...`);
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const parts: string[] = [];
        for (const item of content.items) {
          if ('str' in item && typeof item.str === 'string') {
            parts.push(item.str);
            parts.push('hasEOL' in item && item.hasEOL ? '\n' : ' ');
          }
        }
        const pageStr = parts.join('').trim();
        if (pageStr) {
          pageTexts.push(pageStr);
        }
      }
    } finally {
      await pdf.destroy();
    }

    const selectableText = normalizeExtractedCvText(pageTexts.join('\n\n'));
    if (selectableText.replace(/\s+/g, '').length >= 40) {
      return {
        text: selectableText,
        sourceType: 'pdf',
        pageCount
      };
    }

    onProgress?.('PDF ini berupa gambar pindaian, lagi membaca teksnya...');
    const ocrResult = await extractTextFromFile(file, (_pct, statusLabel) => {
      onProgress?.(statusLabel);
    });
    const ocrText = normalizeExtractedCvText(ocrResult.text);
    if (!ocrText) {
      throw new Error('Teks CV tidak terbaca dari file PDF ini. Coba unggah file lain ya.');
    }
    return {
      text: ocrText,
      sourceType: 'pdf',
      pageCount
    };
  }

  if (isDocx) {
    onProgress?.('Lagi membaca isi file Word...');
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(await file.arrayBuffer());
    } catch {
      throw new Error('File .docx ini rusak atau bukan dokumen Word yang valid.');
    }

    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      throw new Error('Isi dokumen Word (.docx) tidak ditemukan.');
    }

    const docXml = await docFile.async('string');
    const text = normalizeExtractedCvText(extractTextFromDocxXml(docXml));
    if (!text) {
      throw new Error('Dokumen Word ini kosong atau tidak berisi teks yang bisa dibaca.');
    }
    return {
      text,
      sourceType: 'docx'
    };
  }

  if (isPlainText) {
    onProgress?.('Lagi membaca isi teks CV...');
    const raw = await file.text();
    const text = normalizeExtractedCvText(isRtf ? stripBasicRtf(raw) : raw);
    if (!text) {
      throw new Error('File teks ini kosong. Isi datanya atau unggah file lain ya.');
    }
    return {
      text,
      sourceType: 'text'
    };
  }

  if (isImage) {
    onProgress?.('Lagi membaca teks dari foto CV...');
    const ocrResult = await extractTextFromFile(file, (_pct, statusLabel) => {
      onProgress?.(statusLabel);
    });
    const text = normalizeExtractedCvText(ocrResult.text);
    if (!text) {
      throw new Error('Teks tidak terbaca jelas dari foto CV ini. Gunakan foto yang lebih terang ya.');
    }
    return {
      text,
      sourceType: 'image'
    };
  }

  throw new Error(
    'Format file CV belum didukung. Gunakan PDF, Word (.docx), teks (.txt/.md/.rtf), atau foto CV ya.'
  );
}

export async function renderCvDocx(
  data: CvStructuredData
): Promise<{ docxBlob: Blob; docxFileName: string }> {
  if (!data.fullName?.trim()) {
    throw new Error('Nama lengkap pada data CV wajib diisi ya.');
  }

  const slug = slugifyName(data.fullName);
  const docxBlob = await renderAtsDocx(data);

  return {
    docxBlob,
    docxFileName: `cv-ats-${slug}.docx`
  };
}

function mergeContactFallbacks(
  input: CvInputPayload,
  data: CvStructuredData
): CvStructuredData {
  return {
    ...data,
    fullName: data.fullName?.trim() || input.fullName?.trim() || 'Kandidat',
    roleTitle: data.roleTitle?.trim() || input.roleTitle?.trim() || '',
    email: data.email?.trim() || input.email?.trim() || undefined,
    phone: data.phone?.trim() || input.phone?.trim() || undefined,
    location: data.location?.trim() || input.location?.trim() || undefined,
    linkedinOrPortfolio:
      data.linkedinOrPortfolio?.trim() || input.linkedinOrPortfolio?.trim() || undefined
  };
}

export async function buildCvDocuments(
  input: CvInputPayload,
  turnstileToken?: string
): Promise<CvBuildResult> {
  const hasFormCore = Boolean(input.fullName?.trim() && input.roleTitle?.trim());
  const hasExistingOrFreeText = Boolean(
    input.existingCvText?.trim() || input.rawExperienceText?.trim()
  );
  if (!hasFormCore && !hasExistingOrFreeText) {
    throw new Error(
      'Isi nama lengkap dan posisi kerja, atau unggah file CV lama dulu ya.'
    );
  }

  const { cvData, reviewNotes, reply, quota } = await requestCvPolish(input, turnstileToken);
  const mergedData = mergeContactFallbacks(input, cvData);
  const rendered = await renderCvDocx(mergedData);

  return {
    ...rendered,
    structuredData: mergedData,
    reviewNotes,
    reply,
    updatedQuota: quota
  };
}
