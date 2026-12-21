import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  TextRun
} from 'docx';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { ApiError } from '../lib/api';
import type {
  ChatApiRequest,
  ChatApiResponse,
  SuratBuildResult,
  SuratData,
  SuratInputPayload
} from '../types/tools';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PDF_MARGIN = 64;
const PDF_CONTENT_WIDTH = A4_WIDTH - PDF_MARGIN * 2;

function cleanText(text: string): string {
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

function sanitizePdfText(text: string): string {
  return cleanText(text)
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function resolveClosingSalutation(
  salamPenutup?: string,
  namaPenandatangan?: string
): string {
  let salam = cleanText(salamPenutup || '');
  const nama = cleanText(namaPenandatangan || '');

  if (nama) {
    const namaRegex = new RegExp(escapeRegex(nama), 'ig');
    salam = salam.replace(namaRegex, ' ');
    salam = salam
      .replace(/^[\s,.:;\-]+/, '')
      .replace(/[\s.:;\-]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const lettersOnly = salam.replace(/[^a-zA-Z]/g, '');
  if (lettersOnly.length < 3) {
    return 'Hormat saya,';
  }
  return salam;
}

function slugifySurat(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'surat-resmi';
}

function decodeDataUrlImage(
  dataUrl?: string
): { kind: 'png' | 'jpg'; bytes: Uint8Array } | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    kind: match[1].toLowerCase() === 'image/png' ? 'png' : 'jpg',
    bytes
  };
}

function wrapPdfLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function renderSuratDocx(
  data: SuratData,
  signatureDataUrl?: string
): Promise<Blob> {
  const children: Paragraph[] = [];
  const bodyFont = 'Times New Roman';
  const bodySize = 24; // 12pt
  const lineSpacing = 276; // 1.15

  // Optional title header for formal declaration letters
  if (data.judul?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 180 },
        children: [
          new TextRun({
            text: cleanText(data.judul).toUpperCase(),
            bold: true,
            underline: {},
            font: bodyFont,
            size: 26
          })
        ]
      })
    );
  }

  if (data.kotaTanggal?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { after: 140, line: lineSpacing },
        children: [
          new TextRun({
            text: cleanText(data.kotaTanggal),
            font: bodyFont,
            size: bodySize
          })
        ]
      })
    );
  }

  const metaRows: Array<[string, string | undefined]> = [
    ['Nomor', data.nomorSurat],
    ['Lampiran', data.lampiran],
    ['Perihal', data.perihal]
  ];
  for (const [label, val] of metaRows) {
    if (!val?.trim()) continue;
    children.push(
      new Paragraph({
        spacing: { after: 40, line: lineSpacing },
        children: [
          new TextRun({
            text: `${label}: `,
            bold: true,
            font: bodyFont,
            size: bodySize
          }),
          new TextRun({
            text: cleanText(val),
            font: bodyFont,
            size: bodySize
          })
        ]
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 120, after: 40, line: lineSpacing },
      children: [
        new TextRun({
          text: `Kepada Yth. ${cleanText(data.tujuanNama)}`,
          font: bodyFont,
          size: bodySize
        })
      ]
    })
  );

  if (data.tujuanInstansi?.trim()) {
    children.push(
      new Paragraph({
        spacing: { after: 40, line: lineSpacing },
        children: [
          new TextRun({
            text: cleanText(data.tujuanInstansi),
            font: bodyFont,
            size: bodySize
          })
        ]
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { after: 140, line: lineSpacing },
      children: [
        new TextRun({
          text: 'Di Tempat',
          font: bodyFont,
          size: bodySize
        })
      ]
    })
  );

  children.push(
    new Paragraph({
      spacing: { after: 120, line: lineSpacing },
      children: [
        new TextRun({
          text: cleanText(data.salamPembuka || 'Dengan hormat,'),
          font: bodyFont,
          size: bodySize
        })
      ]
    })
  );

  const paragraphs = [
    data.paragrafPembuka,
    ...(data.paragrafIsi || []),
    data.paragrafPenutup
  ]
    .map((p) => (p ? cleanText(p) : ''))
    .filter(Boolean);

  for (const paraText of paragraphs) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { after: 120, line: lineSpacing },
        children: [
          new TextRun({
            text: paraText,
            font: bodyFont,
            size: bodySize
          })
        ]
      })
    );
  }

  const closingSalutation = resolveClosingSalutation(
    data.salamPenutup,
    data.namaPenandatangan
  );

  children.push(
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 220, after: 60, line: lineSpacing },
      children: [
        new TextRun({
          text: closingSalutation,
          font: bodyFont,
          size: bodySize
        })
      ]
    })
  );

  const decodedSig = decodeDataUrlImage(signatureDataUrl);
  if (decodedSig) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 40, after: 40 },
        children: [
          new ImageRun({
            type: decodedSig.kind,
            data: decodedSig.bytes,
            transformation: {
              width: 120,
              height: 54
            }
          })
        ]
      })
    );
  }

  if (data.butuhMeterai) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 60, after: 80 },
        border: {
          top: { style: BorderStyle.DASHED, size: 6, color: '666666', space: 4 },
          bottom: { style: BorderStyle.DASHED, size: 6, color: '666666', space: 4 },
          left: { style: BorderStyle.DASHED, size: 6, color: '666666', space: 6 },
          right: { style: BorderStyle.DASHED, size: 6, color: '666666', space: 6 }
        },
        children: [
          new TextRun({
            text: '[ Meterai / e-Meterai Rp10.000 ]',
            font: bodyFont,
            size: 18,
            color: '555555'
          })
        ]
      })
    );
  } else if (!decodedSig) {
    children.push(
      new Paragraph({
        spacing: { before: 360, after: 80 },
        children: []
      })
    );
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 30, line: lineSpacing },
      children: [
        new TextRun({
          text: cleanText(data.namaPenandatangan),
          bold: true,
          font: bodyFont,
          size: bodySize
        })
      ]
    })
  );

  if (data.jabatanPenandatangan?.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { after: 40, line: lineSpacing },
        children: [
          new TextRun({
            text: cleanText(data.jabatanPenandatangan),
            font: bodyFont,
            size: 22,
            color: '444444'
          })
        ]
      })
    );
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
              top: 1701,
              right: 1701,
              bottom: 1701,
              left: 1701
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

export async function renderSuratPdf(
  data: SuratData,
  signatureDataUrl?: string
): Promise<Blob> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const ink = rgb(0.11, 0.11, 0.11);
  const muted = rgb(0.35, 0.35, 0.35);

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
    opts?: {
      font?: PDFFont;
      size?: number;
      lineHeight?: number;
      align?: 'left' | 'right' | 'center';
      color?: ReturnType<typeof rgb>;
    }
  ) => {
    const font = opts?.font ?? regular;
    const size = opts?.size ?? 12;
    const lineHeight = opts?.lineHeight ?? 17;
    const align = opts?.align ?? 'left';
    const color = opts?.color ?? ink;
    const lines = wrapPdfLines(text, font, size, PDF_CONTENT_WIDTH);

    for (const line of lines) {
      ensureSpace(lineHeight);
      const lineW = font.widthOfTextAtSize(line, size);
      let x = PDF_MARGIN;
      if (align === 'right') {
        x = A4_WIDTH - PDF_MARGIN - lineW;
      } else if (align === 'center') {
        x = (A4_WIDTH - lineW) / 2;
      }
      page.drawText(line, { x, y: y - size, size, font, color });
      y -= lineHeight;
    }
  };

  if (data.judul?.trim()) {
    drawWrapped(data.judul.toUpperCase(), {
      font: bold,
      size: 13.5,
      lineHeight: 20,
      align: 'center'
    });
    y -= 10;
  }

  if (data.kotaTanggal?.trim()) {
    drawWrapped(data.kotaTanggal, { align: 'right' });
    y -= 8;
  }

  const metaRows: Array<[string, string | undefined]> = [
    ['Nomor', data.nomorSurat],
    ['Lampiran', data.lampiran],
    ['Perihal', data.perihal]
  ];
  for (const [label, val] of metaRows) {
    if (!val?.trim()) continue;
    drawWrapped(`${label}: ${val}`);
  }

  y -= 8;
  drawWrapped(`Kepada Yth. ${data.tujuanNama}`);
  if (data.tujuanInstansi?.trim()) {
    drawWrapped(data.tujuanInstansi);
  }
  drawWrapped('Di Tempat');

  y -= 10;
  drawWrapped(data.salamPembuka || 'Dengan hormat,');
  y -= 6;

  const paragraphs = [
    data.paragrafPembuka,
    ...(data.paragrafIsi || []),
    data.paragrafPenutup
  ]
    .map((p) => (p ? cleanText(p) : ''))
    .filter(Boolean);

  for (const paraText of paragraphs) {
    drawWrapped(paraText);
    y -= 8;
  }

  const closingSalutation = resolveClosingSalutation(
    data.salamPenutup,
    data.namaPenandatangan
  );

  y -= 14;
  ensureSpace(140);
  drawWrapped(closingSalutation, { align: 'right' });
  y -= 6;

  const decodedSig = decodeDataUrlImage(signatureDataUrl);
  if (decodedSig) {
    const img =
      decodedSig.kind === 'png'
        ? await doc.embedPng(decodedSig.bytes)
        : await doc.embedJpg(decodedSig.bytes);
    const sigW = 112;
    const sigH = 50;
    ensureSpace(sigH + 10);
    page.drawImage(img, {
      x: A4_WIDTH - PDF_MARGIN - sigW,
      y: y - sigH,
      width: sigW,
      height: sigH
    });
    y -= sigH + 8;
  }

  if (data.butuhMeterai) {
    const boxW = 148;
    const boxH = 34;
    ensureSpace(boxH + 12);
    const boxX = A4_WIDTH - PDF_MARGIN - boxW;
    const boxY = y - boxH;
    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      borderColor: muted,
      borderWidth: 1,
      borderDashArray: [4, 3]
    });
    const label = 'Meterai / e-Meterai Rp10.000';
    const lw = regular.widthOfTextAtSize(label, 8.5);
    page.drawText(label, {
      x: boxX + (boxW - lw) / 2,
      y: boxY + 13,
      size: 8.5,
      font: regular,
      color: muted
    });
    y -= boxH + 10;
  } else if (!decodedSig) {
    y -= 42;
  }

  drawWrapped(data.namaPenandatangan, { font: bold, align: 'right' });
  if (data.jabatanPenandatangan?.trim()) {
    drawWrapped(data.jabatanPenandatangan, {
      size: 11,
      lineHeight: 15,
      align: 'right',
      color: muted
    });
  }

  const bytes = await doc.save();
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

async function postChatSurat(
  req: ChatApiRequest
): Promise<ChatApiResponse> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(req)
  });

  if (!res.ok) {
    let body: { code?: string; error?: string; message?: string; retry_after?: string; turnstile_required?: boolean } = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    throw new ApiError(
      res.status,
      body.code || body.error || `HTTP_${res.status}`,
      body.message || 'Terjadi kendala saat menyusun surat. Coba lagi sebentar ya.',
      {
        retryAfter: body.retry_after,
        turnstileRequired: body.turnstile_required
      }
    );
  }

  return (await res.json()) as ChatApiResponse;
}

export async function buildSuratDocuments(
  input: SuratInputPayload,
  signatureDataUrl?: string,
  turnstileToken?: string
): Promise<SuratBuildResult> {
  if (!input.namaPengirim?.trim() || !input.tujuanNama?.trim() || !input.intiKeperluan?.trim()) {
    throw new Error('Isi nama pengirim, tujuan surat, dan inti keperluannya dulu ya.');
  }

  const response = await postChatSurat({
    mode: 'surat',
    message: `Buatkan surat ${input.suratType} untuk ${input.tujuanNama.trim()}`,
    locked_tool: 'surat',
    surat_input: input,
    turnstile_token: turnstileToken
  });

  if (!response.surat_data) {
    throw new ApiError(
      502,
      'INVALID_SURAT_RESPONSE',
      'Isi surat belum lengkap dari server. Coba ulangi sebentar ya.'
    );
  }

  const normalizedNama =
    cleanText(response.surat_data.namaPenandatangan || '') || cleanText(input.namaPengirim);
  const data: SuratData = {
    ...response.surat_data,
    namaPenandatangan: normalizedNama,
    salamPenutup: resolveClosingSalutation(
      response.surat_data.salamPenutup,
      normalizedNama
    ),
    butuhMeterai:
      typeof input.butuhMeterai === 'boolean'
        ? input.butuhMeterai
        : Boolean(response.surat_data.butuhMeterai)
  };

  const [pdfBlob, docxBlob] = await Promise.all([
    renderSuratPdf(data, signatureDataUrl),
    renderSuratDocx(data, signatureDataUrl)
  ]);

  const stem = slugifySurat(data.perihal || data.judul || input.suratType);
  return {
    pdfBlob,
    pdfFileName: `surat-${stem}.pdf`,
    docxBlob,
    docxFileName: `surat-${stem}.docx`,
    data,
    reply: response.reply
  };
}
