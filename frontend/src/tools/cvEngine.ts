import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun
} from 'docx';
import { requestCvPolish } from '../lib/api';
import { extractTextFromFile } from './extractEngine';
import type { CvBuildResult, CvInputPayload, CvStructuredData } from '../types/tools';

const CV_SOURCE_MAX_CHARS = 18000;
const CV_PDF_MAX_PAGES = 10;
let cvPdfWorkerReady = false;

function ensureCvPdfWorker(): void {
  if (!cvPdfWorkerReady && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    cvPdfWorkerReady = true;
  }
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PDF_MARGIN = 46;
const PDF_CONTENT_WIDTH = A4_WIDTH - PDF_MARGIN * 2;

function sanitizePdfText(text: string): string {
  return text
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let part = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(part + ch, fontSize) > maxWidth && part) {
            lines.push(part);
            part = ch;
          } else {
            part += ch;
          }
        }
        line = part;
      } else {
        line = word;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'kandidat';
}

async function renderAtsPdf(data: CvStructuredData): Promise<Blob> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const inkDark = rgb(0.11, 0.11, 0.11);
  const inkMuted = rgb(0.32, 0.34, 0.36);
  const ruleColor = rgb(0.78, 0.78, 0.78);

  let page: PDFPage = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  let y = A4_HEIGHT - PDF_MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < PDF_MARGIN) {
      page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
      y = A4_HEIGHT - PDF_MARGIN;
    }
  };

  const drawWrapped = (
    text: string,
    opts: {
      font: PDFFont;
      size: number;
      lineHeight: number;
      x?: number;
      maxWidth?: number;
      color?: ReturnType<typeof rgb>;
    }
  ) => {
    const x = opts.x ?? PDF_MARGIN;
    const maxW = opts.maxWidth ?? PDF_CONTENT_WIDTH;
    const lines = wrapText(text, opts.font, opts.size, maxW);
    for (const line of lines) {
      ensureSpace(opts.lineHeight);
      page.drawText(line, {
        x,
        y: y - opts.size,
        size: opts.size,
        font: opts.font,
        color: opts.color ?? inkDark
      });
      y -= opts.lineHeight;
    }
  };

  const drawSectionHeader = (title: string) => {
    y -= 8;
    ensureSpace(24);
    page.drawText(sanitizePdfText(title), {
      x: PDF_MARGIN,
      y: y - 10.5,
      size: 10.5,
      font: bold,
      color: inkDark
    });
    y -= 15;
    page.drawLine({
      start: { x: PDF_MARGIN, y },
      end: { x: A4_WIDTH - PDF_MARGIN, y },
      thickness: 0.75,
      color: ruleColor
    });
    y -= 8;
  };

  // Header: 1-column ATS-safe top block
  drawWrapped(data.fullName, {
    font: bold,
    size: 18,
    lineHeight: 22
  });

  if (data.roleTitle) {
    drawWrapped(data.roleTitle, {
      font: regular,
      size: 11.5,
      lineHeight: 16,
      color: inkMuted
    });
  }

  const contactItems = [
    data.email,
    data.phone,
    data.location,
    data.linkedinOrPortfolio
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));

  if (contactItems.length > 0) {
    y -= 2;
    drawWrapped(contactItems.join(' | '), {
      font: regular,
      size: 9.5,
      lineHeight: 13.5,
      color: inkMuted
    });
  }

  y -= 6;
  page.drawLine({
    start: { x: PDF_MARGIN, y },
    end: { x: A4_WIDTH - PDF_MARGIN, y },
    thickness: 1.1,
    color: inkDark
  });
  y -= 6;

  // Ringkasan Profil
  if (data.summary?.trim()) {
    drawSectionHeader('RINGKASAN PROFIL');
    drawWrapped(data.summary, {
      font: regular,
      size: 10,
      lineHeight: 14.5
    });
  }

  const drawLabelAndValue = (
    label: string,
    value: string,
    fontSize = 10,
    lineHeight = 14
  ) => {
    const cleanLabel = sanitizePdfText(`${label}: `);
    const cleanValue = sanitizePdfText(value);
    if (!cleanLabel || !cleanValue) return;

    const labelWidth = bold.widthOfTextAtSize(cleanLabel, fontSize);
    const firstLineMaxW = PDF_CONTENT_WIDTH - labelWidth;
    if (firstLineMaxW < 80) {
      drawWrapped(cleanLabel, { font: bold, size: fontSize, lineHeight });
      drawWrapped(cleanValue, { font: regular, size: fontSize, lineHeight });
      return;
    }

    // Split value words for first line vs continuation lines
    const words = cleanValue.split(' ');
    let firstLine = '';
    let idx = 0;
    while (idx < words.length) {
      const candidate = firstLine ? `${firstLine} ${words[idx]}` : words[idx];
      if (regular.widthOfTextAtSize(candidate, fontSize) <= firstLineMaxW) {
        firstLine = candidate;
        idx++;
      } else {
        break;
      }
    }

    if (!firstLine) {
      drawWrapped(cleanLabel, { font: bold, size: fontSize, lineHeight });
      drawWrapped(cleanValue, { font: regular, size: fontSize, lineHeight });
      return;
    }

    ensureSpace(lineHeight);
    page.drawText(cleanLabel, {
      x: PDF_MARGIN,
      y: y - fontSize,
      size: fontSize,
      font: bold,
      color: inkDark
    });
    page.drawText(firstLine, {
      x: PDF_MARGIN + labelWidth,
      y: y - fontSize,
      size: fontSize,
      font: regular,
      color: inkDark
    });
    y -= lineHeight;

    if (idx < words.length) {
      const remainder = words.slice(idx).join(' ');
      drawWrapped(remainder, {
        font: regular,
        size: fontSize,
        lineHeight
      });
    }
  };

  // Pengalaman Kerja
  if (data.experiences && data.experiences.length > 0) {
    drawSectionHeader('PENGALAMAN KERJA');
    for (const exp of data.experiences) {
      ensureSpace(32);
      const titleLine = [exp.role, exp.company].filter(Boolean).join(' - ');
      drawWrapped(titleLine, {
        font: bold,
        size: 10.5,
        lineHeight: 14
      });
      if (exp.period?.trim()) {
        drawWrapped(exp.period, {
          font: regular,
          size: 9.5,
          lineHeight: 12.5,
          color: inkMuted
        });
      }
      for (const bullet of exp.bullets || []) {
        if (!bullet.trim()) continue;
        drawWrapped(`- ${bullet.trim()}`, {
          font: regular,
          size: 10,
          lineHeight: 13.5,
          x: PDF_MARGIN + 10,
          maxWidth: PDF_CONTENT_WIDTH - 10
        });
      }
      y -= 4;
    }
  }

  // Proyek Unggulan
  if (data.projects && data.projects.length > 0) {
    drawSectionHeader('PROYEK UNGGULAN');
    for (const proj of data.projects) {
      ensureSpace(30);
      const heading = [proj.name, proj.techOrRole].filter(Boolean).join(' - ');
      drawWrapped(heading, {
        font: bold,
        size: 10.5,
        lineHeight: 14
      });
      const meta = [proj.period?.trim(), proj.link?.trim()].filter(Boolean).join(' | ');
      if (meta) {
        drawWrapped(meta, {
          font: regular,
          size: 9.5,
          lineHeight: 12.5,
          color: inkMuted
        });
      }
      for (const bullet of proj.bullets || []) {
        if (!bullet.trim()) continue;
        drawWrapped(`- ${bullet.trim()}`, {
          font: regular,
          size: 10,
          lineHeight: 13.5,
          x: PDF_MARGIN + 10,
          maxWidth: PDF_CONTENT_WIDTH - 10
        });
      }
      y -= 4;
    }
  }

  // Pendidikan
  if (data.education && data.education.length > 0) {
    drawSectionHeader('PENDIDIKAN');
    for (const edu of data.education) {
      ensureSpace(26);
      const eduTitle = [edu.degree, edu.institution].filter(Boolean).join(' - ');
      drawWrapped(eduTitle, {
        font: bold,
        size: 10.5,
        lineHeight: 14
      });
      if (edu.period?.trim()) {
        drawWrapped(edu.period, {
          font: regular,
          size: 9.5,
          lineHeight: 12.5,
          color: inkMuted
        });
      }
      if (edu.details?.trim()) {
        drawWrapped(edu.details, {
          font: regular,
          size: 10,
          lineHeight: 13.5
        });
      }
      y -= 4;
    }
  }

  // Keahlian (prioritaskan skillGroups yang terklasifikasi, fallback ke skills)
  const validGroups = (data.skillGroups || []).filter(
    (g) => g.category?.trim() && Array.isArray(g.items) && g.items.some((i) => i.trim())
  );
  if (validGroups.length > 0) {
    drawSectionHeader('KEAHLIAN');
    for (const group of validGroups) {
      const itemsLine = group.items.map((i) => i.trim()).filter(Boolean).join(', ');
      drawLabelAndValue(group.category.trim(), itemsLine, 10, 14);
    }
  } else if (data.skills && data.skills.length > 0) {
    drawSectionHeader('KEAHLIAN');
    drawWrapped(data.skills.filter(Boolean).join(', '), {
      font: regular,
      size: 10,
      lineHeight: 14
    });
  }

  // Sertifikasi
  if (data.certifications && data.certifications.length > 0) {
    drawSectionHeader('SERTIFIKASI');
    for (const cert of data.certifications) {
      if (!cert.trim()) continue;
      drawWrapped(`- ${cert.trim()}`, {
        font: regular,
        size: 10,
        lineHeight: 13.5,
        x: PDF_MARGIN + 10,
        maxWidth: PDF_CONTENT_WIDTH - 10
      });
    }
  }

  // Prestasi & Organisasi
  if (data.achievements && data.achievements.length > 0) {
    drawSectionHeader('PRESTASI & ORGANISASI');
    for (const ach of data.achievements) {
      if (!ach.trim()) continue;
      drawWrapped(`- ${ach.trim()}`, {
        font: regular,
        size: 10,
        lineHeight: 13.5,
        x: PDF_MARGIN + 10,
        maxWidth: PDF_CONTENT_WIDTH - 10
      });
    }
  }

  const pdfBytes = await doc.save();
  return new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
}

function makeDocxSectionHeading(title: string): Paragraph {
  return new Paragraph({
    spacing: { before: 200, after: 80 },
    border: {
      bottom: {
        color: 'BFBFBF',
        size: 6,
        style: BorderStyle.SINGLE,
        space: 2
      }
    },
    children: [
      new TextRun({
        text: title,
        bold: true,
        font: 'Calibri',
        size: 22,
        color: '1C1C1C'
      })
    ]
  });
}

async function renderAtsDocx(data: CvStructuredData): Promise<Blob> {
  const children: Paragraph[] = [];

  // Single-column ATS header (zero tables, zero columns)
  children.push(
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: data.fullName,
          bold: true,
          font: 'Calibri',
          size: 36,
          color: '1C1C1C'
        })
      ]
    })
  );

  if (data.roleTitle) {
    children.push(
      new Paragraph({
        spacing: { after: 40 },
        children: [
          new TextRun({
            text: data.roleTitle,
            font: 'Calibri',
            size: 24,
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
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));

  if (contactItems.length > 0) {
    children.push(
      new Paragraph({
        spacing: { after: 120 },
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
  }

  if (data.summary?.trim()) {
    children.push(makeDocxSectionHeading('RINGKASAN PROFIL'));
    children.push(
      new Paragraph({
        spacing: { after: 100, line: 276 },
        children: [
          new TextRun({
            text: data.summary.trim(),
            font: 'Calibri',
            size: 21,
            color: '1C1C1C'
          })
        ]
      })
    );
  }

  if (data.experiences && data.experiences.length > 0) {
    children.push(makeDocxSectionHeading('PENGALAMAN KERJA'));
    for (const exp of data.experiences) {
      const titleLine = [exp.role, exp.company].filter(Boolean).join(' - ');
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          children: [
            new TextRun({
              text: titleLine,
              bold: true,
              font: 'Calibri',
              size: 21,
              color: '1C1C1C'
            })
          ]
        })
      );
      if (exp.period?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 30 },
            children: [
              new TextRun({
                text: exp.period.trim(),
                font: 'Calibri',
                size: 19,
                color: '4B5563'
              })
            ]
          })
        );
      }
      for (const bullet of exp.bullets || []) {
        if (!bullet.trim()) continue;
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 35, line: 260 },
            children: [
              new TextRun({
                text: bullet.trim(),
                font: 'Calibri',
                size: 20,
                color: '1C1C1C'
              })
            ]
          })
        );
      }
    }
  }

  if (data.projects && data.projects.length > 0) {
    children.push(makeDocxSectionHeading('PROYEK UNGGULAN'));
    for (const proj of data.projects) {
      const heading = [proj.name, proj.techOrRole].filter(Boolean).join(' - ');
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          children: [
            new TextRun({
              text: heading,
              bold: true,
              font: 'Calibri',
              size: 21,
              color: '1C1C1C'
            })
          ]
        })
      );
      const meta = [proj.period?.trim(), proj.link?.trim()].filter(Boolean).join(' | ');
      if (meta) {
        children.push(
          new Paragraph({
            spacing: { after: 30 },
            children: [
              new TextRun({
                text: meta,
                font: 'Calibri',
                size: 19,
                color: '4B5563'
              })
            ]
          })
        );
      }
      for (const bullet of proj.bullets || []) {
        if (!bullet.trim()) continue;
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 35, line: 260 },
            children: [
              new TextRun({
                text: bullet.trim(),
                font: 'Calibri',
                size: 20,
                color: '1C1C1C'
              })
            ]
          })
        );
      }
    }
  }

  if (data.education && data.education.length > 0) {
    children.push(makeDocxSectionHeading('PENDIDIKAN'));
    for (const edu of data.education) {
      const eduTitle = [edu.degree, edu.institution].filter(Boolean).join(' - ');
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          children: [
            new TextRun({
              text: eduTitle,
              bold: true,
              font: 'Calibri',
              size: 21,
              color: '1C1C1C'
            })
          ]
        })
      );
      if (edu.period?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 30 },
            children: [
              new TextRun({
                text: edu.period.trim(),
                font: 'Calibri',
                size: 19,
                color: '4B5563'
              })
            ]
          })
        );
      }
      if (edu.details?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: edu.details.trim(),
                font: 'Calibri',
                size: 20,
                color: '1C1C1C'
              })
            ]
          })
        );
      }
    }
  }

  const validDocxGroups = (data.skillGroups || []).filter(
    (g) => g.category?.trim() && Array.isArray(g.items) && g.items.some((i) => i.trim())
  );
  if (validDocxGroups.length > 0) {
    children.push(makeDocxSectionHeading('KEAHLIAN'));
    for (const group of validDocxGroups) {
      const itemsLine = group.items.map((i) => i.trim()).filter(Boolean).join(', ');
      children.push(
        new Paragraph({
          spacing: { after: 50, line: 260 },
          children: [
            new TextRun({
              text: `${group.category.trim()}: `,
              bold: true,
              font: 'Calibri',
              size: 20,
              color: '1C1C1C'
            }),
            new TextRun({
              text: itemsLine,
              font: 'Calibri',
              size: 20,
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
        spacing: { after: 90, line: 264 },
        children: [
          new TextRun({
            text: data.skills.filter(Boolean).join(', '),
            font: 'Calibri',
            size: 20,
            color: '1C1C1C'
          })
        ]
      })
    );
  }

  if (data.certifications && data.certifications.length > 0) {
    children.push(makeDocxSectionHeading('SERTIFIKASI'));
    for (const cert of data.certifications) {
      if (!cert.trim()) continue;
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 35 },
          children: [
            new TextRun({
              text: cert.trim(),
              font: 'Calibri',
              size: 20,
              color: '1C1C1C'
            })
          ]
        })
      );
    }
  }

  if (data.achievements && data.achievements.length > 0) {
    children.push(makeDocxSectionHeading('PRESTASI & ORGANISASI'));
    for (const ach of data.achievements) {
      if (!ach.trim()) continue;
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 35 },
          children: [
            new TextRun({
              text: ach.trim(),
              font: 'Calibri',
              size: 20,
              color: '1C1C1C'
            })
          ]
        })
      );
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
              top: 1008,
              right: 1008,
              bottom: 1008,
              left: 1008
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

export async function renderCvPdfAndDocx(
  data: CvStructuredData
): Promise<{ pdfBlob: Blob; docxBlob: Blob; pdfFileName: string; docxFileName: string }> {
  if (!data.fullName?.trim()) {
    throw new Error('Nama lengkap pada data CV wajib diisi ya.');
  }

  const slug = slugifyName(data.fullName);
  const [pdfBlob, docxBlob] = await Promise.all([
    renderAtsPdf(data),
    renderAtsDocx(data)
  ]);

  return {
    pdfBlob,
    docxBlob,
    pdfFileName: `cv-ats-${slug}.pdf`,
    docxFileName: `cv-ats-${slug}.docx`
  };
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
  let cleaned = raw
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\par[d]?\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '');
  return cleaned;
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

    // Scanned PDF fallback via on-device OCR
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

  const { cvData, quota } = await requestCvPolish(input, turnstileToken);
  const rendered = await renderCvPdfAndDocx(cvData);

  return {
    ...rendered,
    structuredData: cvData,
    updatedQuota: quota
  };
}
