import JSZip from 'jszip';
import { ApiError } from '../lib/api';
import type {
  ChatApiRequest,
  ChatApiResponse,
  TableBuildResult,
  TableData
} from '../types/tools';

function escapeCsvCell(value: string): string {
  const clean = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n;]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export function tableDataToCsvBlob(data: TableData): Blob {
  const lines: string[] = [];
  if (data.headers.length > 0) {
    lines.push(data.headers.map((h) => escapeCsvCell(h)).join(','));
  }
  for (const row of data.rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell ?? '')).join(','));
  }
  const content = `\uFEFF${lines.join('\r\n')}`;
  return new Blob([content], { type: 'text/csv;charset=utf-8' });
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(index: number): string {
  let col = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

function isStrictNumericCell(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return /^-?\d+(?:\.\d+)?$/.test(trimmed);
}

function buildWorksheetXml(data: TableData): string {
  const colCount = Math.max(
    data.headers.length,
    ...data.rows.map((r) => r.length),
    1
  );

  const widths = new Array<number>(colCount).fill(12);
  for (let c = 0; c < data.headers.length; c++) {
    widths[c] = Math.max(widths[c], Math.min(48, (data.headers[c] || '').length + 4));
  }
  for (const row of data.rows) {
    for (let c = 0; c < row.length; c++) {
      widths[c] = Math.max(widths[c], Math.min(48, (row[c] || '').length + 3));
    }
  }

  const colsXml = widths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join('');

  const rowsXml: string[] = [];
  let rowNum = 1;

  if (data.headers.length > 0) {
    const headerCells = data.headers
      .map((val, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
        return `<c r="${ref}" s="1" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val || '')}</t></is></c>`;
      })
      .join('');
    rowsXml.push(`<row r="${rowNum}">${headerCells}</row>`);
    rowNum++;
  }

  for (const row of data.rows) {
    const cells = row
      .map((val, cIdx) => {
        const cellText = val ?? '';
        const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
        if (isStrictNumericCell(cellText)) {
          return `<c r="${ref}"><v>${cellText.trim()}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cellText)}</t></is></c>`;
      })
      .join('');
    rowsXml.push(`<row r="${rowNum}">${cells}</row>`);
    rowNum++;
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    `</worksheet>`
  );
}

export async function tableDataToXlsxBlob(data: TableData): Promise<Blob> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`
  );

  const safeSheetName = (data.title || 'Tabel').replace(/[\\/*?:\[\]]/g, '').trim().slice(0, 31) || 'Tabel';

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="${escapeXml(safeSheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
      `</workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="2">` +
      `<font><sz val="11"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><color rgb="FF1C1B18"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="3">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFE3F0EC"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="2">` +
      `<border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border><left/><right/><top/><bottom style="thin"><color rgb="FF0F6B5B"/></bottom><diagonal/></border>` +
      `</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="2">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
      `</cellXfs>` +
      `</styleSheet>`
  );

  zip.file('xl/worksheets/sheet1.xml', buildWorksheetXml(data));

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });
  return new Blob([new Uint8Array(bytes)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

function slugifyTable(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'tabel-ekstrak';
}

async function postChatTable(req: ChatApiRequest): Promise<ChatApiResponse> {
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
      body.message || 'Gagal merapikan teks menjadi tabel. Coba ulangi sebentar ya.',
      {
        retryAfter: body.retry_after,
        turnstileRequired: body.turnstile_required
      }
    );
  }

  return (await res.json()) as ChatApiResponse;
}

export async function buildTableFromOcrText(
  rawText: string,
  hint?: string,
  turnstileToken?: string
): Promise<TableBuildResult> {
  const clean = rawText.trim();
  if (!clean) {
    throw new Error('Tidak ada teks untuk dijadikan tabel. Baca teks gambar dulu ya.');
  }

  const response = await postChatTable({
    mode: 'table',
    message: hint?.trim() || 'Rapikan teks berikut menjadi tabel terstruktur',
    locked_tool: 'extract',
    table_input: {
      rawText: clean.slice(0, 14000),
      hint: hint?.trim() || undefined
    },
    turnstile_token: turnstileToken
  });

  if (!response.table_data || !response.table_data.headers?.length) {
    throw new ApiError(
      502,
      'INVALID_TABLE_RESPONSE',
      'Teks ini belum bisa disusun menjadi tabel rapi.'
    );
  }

  const data = response.table_data;
  const csvBlob = tableDataToCsvBlob(data);
  const xlsxBlob = await tableDataToXlsxBlob(data);
  const stem = slugifyTable(data.title);

  return {
    data,
    csvBlob,
    csvFileName: `${stem}.csv`,
    xlsxBlob,
    xlsxFileName: `${stem}.xlsx`,
    reply: response.reply
  };
}
