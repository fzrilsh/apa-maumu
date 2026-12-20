import JSZip from 'jszip';
import {
  AlignmentType,
  Document,
  Packer,
  Paragraph,
  TextRun
} from 'docx';
import type {
  WordAlignment,
  WordFormatConfig,
  WordFormatInput,
  WordFormatResult,
  WordPaperSize
} from '../types/tools';

export const TWIPS_PER_CM = 567;

export const PAPER_DIMENSIONS_TWIPS: Record<WordPaperSize, { w: number; h: number }> = {
  A4: { w: 11906, h: 16838 },
  F4: { w: 12240, h: 18720 },
  Letter: { w: 12240, h: 15840 }
};

export function cmToTwips(cm: number): number {
  return Math.round(cm * TWIPS_PER_CM);
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toDocxAlignment(alignment: WordAlignment): (typeof AlignmentType)[keyof typeof AlignmentType] {
  switch (alignment) {
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
      return AlignmentType.RIGHT;
    case 'both':
      return AlignmentType.JUSTIFIED;
    case 'left':
    default:
      return AlignmentType.LEFT;
  }
}

function upsertTagInContainer(
  innerXml: string,
  tagName: string,
  replacementTag: string,
  insertBeforeTags: string[] = []
): string {
  const escapedTag = tagName.replace(':', '\\:');
  const selfOrPairedRegex = new RegExp(
    `<${escapedTag}(?:\\s[^>]*)?(?:\\/>|>[\\s\\S]*?<\\/${escapedTag}>)`,
    'g'
  );
  if (selfOrPairedRegex.test(innerXml)) {
    return innerXml.replace(selfOrPairedRegex, replacementTag);
  }

  for (const anchor of insertBeforeTags) {
    const escapedAnchor = anchor.replace(':', '\\:');
    const anchorRegex = new RegExp(`<${escapedAnchor}(?:\\s|>|\\/)`);
    const match = anchorRegex.exec(innerXml);
    if (match) {
      return `${innerXml.slice(0, match.index)}${replacementTag}${innerXml.slice(match.index)}`;
    }
  }

  return `${innerXml}${replacementTag}`;
}

function updateSectionPropertiesXml(
  documentXml: string,
  pgW: number,
  pgH: number,
  margins: { top: number; left: number; bottom: number; right: number }
): string {
  const pgSzTag = `<w:pgSz w:w="${pgW}" w:h="${pgH}"/>`;

  const buildPgMarTag = (existing?: string): string => {
    const headerMatch = existing?.match(/w:header="(\d+)"/);
    const footerMatch = existing?.match(/w:footer="(\d+)"/);
    const gutterMatch = existing?.match(/w:gutter="(\d+)"/);
    const header = headerMatch ? headerMatch[1] : '708';
    const footer = footerMatch ? footerMatch[1] : '708';
    const gutter = gutterMatch ? gutterMatch[1] : '0';
    return `<w:pgMar w:top="${margins.top}" w:right="${margins.right}" w:bottom="${margins.bottom}" w:left="${margins.left}" w:header="${header}" w:footer="${footer}" w:gutter="${gutter}"/>`;
  };

  let replaced = false;
  const sectPrRegex = /<w:sectPr(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/w:sectPr>)/g;

  const updated = documentXml.replace(sectPrRegex, (_full, attrs = '', inner = '') => {
    replaced = true;
    const existingMar = inner.match(/<w:pgMar\s[^>]*\/?>/)?.[0];
    const pgMarTag = buildPgMarTag(existingMar);

    let nextInner = upsertTagInContainer(inner, 'w:pgSz', pgSzTag, [
      'w:pgMar',
      'w:paperSrc',
      'w:cols',
      'w:docGrid'
    ]);
    nextInner = upsertTagInContainer(nextInner, 'w:pgMar', pgMarTag, [
      'w:paperSrc',
      'w:pgBorders',
      'w:lnNumType',
      'w:pgNumType',
      'w:cols',
      'w:docGrid'
    ]);
    return `<w:sectPr${attrs}>${nextInner}</w:sectPr>`;
  });

  if (replaced) {
    return updated;
  }

  const fallbackSectPr = `<w:sectPr>${pgSzTag}${buildPgMarTag()}</w:sectPr>`;
  return updated.replace(/<\/w:body>/, `${fallbackSectPr}</w:body>`);
}

function updateRunPropertiesXml(
  rPrInner: string,
  fontEscaped: string,
  halfPt: number
): string {
  const rFontsTag = `<w:rFonts w:ascii="${fontEscaped}" w:hAnsi="${fontEscaped}" w:cs="${fontEscaped}" w:eastAsia="${fontEscaped}"/>`;
  const szTag = `<w:sz w:val="${halfPt}"/>`;
  const szCsTag = `<w:szCs w:val="${halfPt}"/>`;

  let next = upsertTagInContainer(rPrInner, 'w:rFonts', rFontsTag, [
    'w:b',
    'w:bCs',
    'w:i',
    'w:iCs',
    'w:caps',
    'w:smallCaps',
    'w:strike',
    'w:color',
    'w:sz',
    'w:szCs',
    'w:u'
  ]);
  next = upsertTagInContainer(next, 'w:sz', szTag, ['w:szCs', 'w:highlight', 'w:u']);
  next = upsertTagInContainer(next, 'w:szCs', szCsTag, ['w:highlight', 'w:u']);
  return next;
}

function updateParagraphPropertiesXml(
  pPrInner: string,
  lineVal: number,
  alignment: WordAlignment
): string {
  const existingSpacing = pPrInner.match(/<w:spacing\s([^>]*?)\/?>/)?.[1] || '';
  const beforeMatch = existingSpacing.match(/w:before="(\d+)"/);
  const afterMatch = existingSpacing.match(/w:after="(\d+)"/);
  const beforeAttr = beforeMatch ? ` w:before="${beforeMatch[1]}"` : '';
  const afterAttr = afterMatch ? ` w:after="${afterMatch[1]}"` : ' w:after="120"';
  const spacingTag = `<w:spacing${beforeAttr}${afterAttr} w:line="${lineVal}" w:lineRule="auto"/>`;
  const jcTag = `<w:jc w:val="${alignment}"/>`;

  let next = upsertTagInContainer(pPrInner, 'w:spacing', spacingTag, [
    'w:ind',
    'w:contextualSpacing',
    'w:jc',
    'w:textDirection',
    'w:rPr',
    'w:sectPr'
  ]);
  next = upsertTagInContainer(next, 'w:jc', jcTag, [
    'w:textDirection',
    'w:textAlignment',
    'w:rPr',
    'w:sectPr'
  ]);
  return next;
}

function replaceBalancedTag(
  xml: string,
  tagName: string,
  replacer: (fullMatch: string, attrs: string, inner: string) => string
): string {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let cursor = 0;
  let result = '';

  while (cursor < xml.length) {
    const startIdx = xml.indexOf(openToken, cursor);
    if (startIdx < 0) {
      result += xml.slice(cursor);
      break;
    }

    const nextChar = xml[startIdx + openToken.length];
    if (nextChar && !/[\s>/]/.test(nextChar)) {
      result += xml.slice(cursor, startIdx + openToken.length);
      cursor = startIdx + openToken.length;
      continue;
    }

    const openEnd = xml.indexOf('>', startIdx);
    if (openEnd < 0) {
      result += xml.slice(cursor);
      break;
    }

    // Self-closing tag: leave untouched
    if (xml[openEnd - 1] === '/') {
      result += xml.slice(cursor, openEnd + 1);
      cursor = openEnd + 1;
      continue;
    }

    // Find matching closing tag accounting for nesting
    let depth = 1;
    let scan = openEnd + 1;
    let matchEnd = -1;

    while (depth > 0 && scan < xml.length) {
      const nextOpen = xml.indexOf(openToken, scan);
      const nextClose = xml.indexOf(closeToken, scan);
      if (nextClose < 0) break;

      if (nextOpen >= 0 && nextOpen < nextClose) {
        const nc = xml[nextOpen + openToken.length];
        const nextGt = xml.indexOf('>', nextOpen);
        if (nc && /[\s>/]/.test(nc) && nextGt >= 0) {
          if (xml[nextGt - 1] !== '/') {
            depth++;
          }
          scan = nextGt + 1;
        } else {
          scan = nextOpen + openToken.length;
        }
      } else {
        depth--;
        if (depth === 0) {
          matchEnd = nextClose + closeToken.length;
        }
        scan = nextClose + closeToken.length;
      }
    }

    if (matchEnd < 0) {
      result += xml.slice(cursor, openEnd + 1);
      cursor = openEnd + 1;
      continue;
    }

    result += xml.slice(cursor, startIdx);
    const fullMatch = xml.slice(startIdx, matchEnd);
    const attrs = xml.slice(startIdx + openToken.length, openEnd);
    const inner = xml.slice(openEnd + 1, matchEnd - closeToken.length);
    result += replacer(fullMatch, attrs, inner);
    cursor = matchEnd;
  }

  return result;
}

function formatDocumentXml(documentXml: string, config: WordFormatConfig): string {
  const paper = PAPER_DIMENSIONS_TWIPS[config.paper] || PAPER_DIMENSIONS_TWIPS.A4;
  const margins = {
    top: cmToTwips(config.topCm),
    left: cmToTwips(config.leftCm),
    bottom: cmToTwips(config.bottomCm),
    right: cmToTwips(config.rightCm)
  };
  const halfPt = Math.round(config.fontSizePt * 2);
  const lineVal = Math.round(config.lineSpacing * 240);
  const fontEscaped = escapeXmlAttr(config.fontFamily);

  let xml = updateSectionPropertiesXml(documentXml, paper.w, paper.h, margins);

  // Update every paragraph's direct <w:pPr>
  xml = replaceBalancedTag(xml, 'w:p', (full, pAttrs, pInner) => {
    const hasText = /<w:t(?:\s[^>]*)?>/.test(pInner);
    const hasDrawing = /<w:drawing>|<w:pict>/.test(pInner);
    if (hasDrawing && !hasText) {
      return full;
    }

    const pPrMatch = pInner.match(/^(\s*)<w:pPr(?:\/>|>([\s\S]*?)<\/w:pPr>)/);
    if (pPrMatch) {
      const leadingSpace = pPrMatch[1] || '';
      const pPrInner = pPrMatch[2] || '';
      const isHeading = /w:pStyle\s+w:val="(?:Heading|Title|Subtitle)/i.test(pPrInner);
      const keepAlignMatch = pPrInner.match(/<w:jc\s+w:val="([^"]+)"/);
      const targetAlignment =
        isHeading && keepAlignMatch ? (keepAlignMatch[1] as WordAlignment) : config.alignment;
      const nextPPrInner = updateParagraphPropertiesXml(pPrInner, lineVal, targetAlignment);
      const rest = pInner.slice(pPrMatch[0].length);
      return `<w:p${pAttrs}>${leadingSpace}<w:pPr>${nextPPrInner}</w:pPr>${rest}</w:p>`;
    }

    const nextPPrInner = updateParagraphPropertiesXml('', lineVal, config.alignment);
    return `<w:p${pAttrs}><w:pPr>${nextPPrInner}</w:pPr>${pInner}</w:p>`;
  });

  // Update every run's direct <w:rPr> while preserving bold/italic/underline/color and drawings
  xml = replaceBalancedTag(xml, 'w:r', (full, rAttrs, rInner) => {
    if (!/<w:t(?:\s[^>]*)?>/.test(rInner)) {
      return full;
    }
    const rPrMatch = rInner.match(/^(\s*)<w:rPr(?:\/>|>([\s\S]*?)<\/w:rPr>)/);
    if (rPrMatch) {
      const leadingSpace = rPrMatch[1] || '';
      const rPrInner = rPrMatch[2] || '';
      const nextRPrInner = updateRunPropertiesXml(rPrInner, fontEscaped, halfPt);
      const rest = rInner.slice(rPrMatch[0].length);
      return `<w:r${rAttrs}>${leadingSpace}<w:rPr>${nextRPrInner}</w:rPr>${rest}</w:r>`;
    }

    const nextRPrInner = updateRunPropertiesXml('', fontEscaped, halfPt);
    return `<w:r${rAttrs}><w:rPr>${nextRPrInner}</w:rPr>${rInner}</w:r>`;
  });

  return xml;
}

function formatStylesXml(stylesXml: string, config: WordFormatConfig): string {
  const halfPt = Math.round(config.fontSizePt * 2);
  const lineVal = Math.round(config.lineSpacing * 240);
  const fontEscaped = escapeXmlAttr(config.fontFamily);

  let xml = stylesXml;

  // Update w:docDefaults -> w:rPrDefault & w:pPrDefault
  xml = xml.replace(
    /<w:rPrDefault>([\s\S]*?)<\/w:rPrDefault>/g,
    (_full, inner: string) => {
      const rPrMatch = inner.match(/<w:rPr(?:\/>|>([\s\S]*?)<\/w:rPr>)/);
      const rPrInner = rPrMatch ? rPrMatch[1] || '' : '';
      const nextRPr = `<w:rPr>${updateRunPropertiesXml(rPrInner, fontEscaped, halfPt)}</w:rPr>`;
      return `<w:rPrDefault>${nextRPr}</w:rPrDefault>`;
    }
  );

  xml = xml.replace(
    /<w:pPrDefault>([\s\S]*?)<\/w:pPrDefault>/g,
    (_full, inner: string) => {
      const pPrMatch = inner.match(/<w:pPr(?:\/>|>([\s\S]*?)<\/w:pPr>)/);
      const pPrInner = pPrMatch ? pPrMatch[1] || '' : '';
      const nextPPr = `<w:pPr>${updateParagraphPropertiesXml(pPrInner, lineVal, config.alignment)}</w:pPr>`;
      return `<w:pPrDefault>${nextPPr}</w:pPrDefault>`;
    }
  );

  // Update Normal style if present
  xml = xml.replace(
    /<w:style\b[^>]*w:styleId="Normal"[^>]*>([\s\S]*?)<\/w:style>/g,
    (full) => {
      let next = full.replace(/<w:rPr(?:\/>|>([\s\S]*?)<\/w:rPr>)/, (_m, rPrInner = '') => {
        return `<w:rPr>${updateRunPropertiesXml(rPrInner, fontEscaped, halfPt)}</w:rPr>`;
      });
      if (!/<w:rPr/.test(next)) {
        next = next.replace(
          /<\/w:style>/,
          `<w:rPr>${updateRunPropertiesXml('', fontEscaped, halfPt)}</w:rPr></w:style>`
        );
      }
      next = next.replace(/<w:pPr(?:\/>|>([\s\S]*?)<\/w:pPr>)/, (_m, pPrInner = '') => {
        return `<w:pPr>${updateParagraphPropertiesXml(pPrInner, lineVal, config.alignment)}</w:pPr>`;
      });
      return next;
    }
  );

  return xml;
}

async function buildDocxFromRawText(rawText: string, config: WordFormatConfig): Promise<Uint8Array> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Unggah file .docx atau tempel teks dokumennya dulu ya.');
  }

  const lines = trimmed.split(/\r?\n/);
  const paper = PAPER_DIMENSIONS_TWIPS[config.paper] || PAPER_DIMENSIONS_TWIPS.A4;
  const lineVal = Math.round(config.lineSpacing * 240);
  const halfPt = Math.round(config.fontSizePt * 2);

  const paragraphs = lines.map(
    (line) =>
      new Paragraph({
        alignment: toDocxAlignment(config.alignment),
        spacing: {
          line: lineVal,
          after: 120
        },
        children: [
          new TextRun({
            text: line,
            font: config.fontFamily,
            size: halfPt
          })
        ]
      })
  );

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: config.fontFamily,
            size: halfPt
          },
          paragraph: {
            alignment: toDocxAlignment(config.alignment),
            spacing: {
              line: lineVal,
              after: 120
            }
          }
        }
      }
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: paper.w,
              height: paper.h
            },
            margin: {
              top: cmToTwips(config.topCm),
              right: cmToTwips(config.rightCm),
              bottom: cmToTwips(config.bottomCm),
              left: cmToTwips(config.leftCm),
              header: 708,
              footer: 708,
              gutter: 0
            }
          }
        },
        children: paragraphs
      }
    ]
  });

  const buffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(buffer);
}

function buildOutputFileName(input: WordFormatInput): string {
  const rawName = input.file?.name || input.fileName || 'dokumen';
  const baseName = rawName.replace(/\.docx$/i, '').trim() || 'dokumen';
  return `${baseName}-rapi.docx`;
}

export async function formatWordDocument(input: WordFormatInput): Promise<WordFormatResult> {
  const { config } = input;
  let sourceBytes: Uint8Array;

  if (input.file) {
    if (/\.doc$/i.test(input.file.name)) {
      throw new Error(
        'Format .doc lama belum didukung. Simpan ulang dokumen sebagai .docx lalu unggah lagi ya.'
      );
    }
    const buf = await input.file.arrayBuffer();
    sourceBytes = new Uint8Array(buf);
  } else if (input.rawText && input.rawText.trim()) {
    sourceBytes = await buildDocxFromRawText(input.rawText, config);
  } else {
    throw new Error('Unggah file Word (.docx) atau tempel teks terlebih dahulu ya.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(sourceBytes);
  } catch {
    throw new Error('File ini bukan dokumen Word (.docx) yang valid.');
  }

  const documentFile = zip.file('word/document.xml');
  if (!documentFile) {
    throw new Error('Isi dokumen Word (.docx) tidak ditemukan. Pastikan file tidak rusak.');
  }

  const originalDocXml = await documentFile.async('string');
  const updatedDocXml = formatDocumentXml(originalDocXml, config);
  zip.file('word/document.xml', updatedDocXml);

  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const originalStylesXml = await stylesFile.async('string');
    zip.file('word/styles.xml', formatStylesXml(originalStylesXml, config));
  }

  const outBytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  const blob = new Blob([outBytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });

  const fileName = buildOutputFileName(input);
  const summaryText = `${config.paper}, margin ${config.topCm}-${config.leftCm}-${config.bottomCm}-${config.rightCm} cm, ${config.fontFamily} ${config.fontSizePt}pt, spasi ${config.lineSpacing}`;

  return {
    blob,
    fileName,
    sizeBytes: blob.size,
    summaryText
  };
}
