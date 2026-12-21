import type {
  PdfSubMode,
  RouteSuggestedParams,
  ToolId
} from '../types/tools';

/**
 * Normalizes and fills obvious parameters from the user's natural-language message
 * so deterministic details (like URLs, KB targets, ratios, colors, presets) never get lost.
 */
export function mergePromptParamsFallback(
  toolId: ToolId,
  message: string,
  serverParams?: RouteSuggestedParams
): RouteSuggestedParams | undefined {
  const out: RouteSuggestedParams = { ...(serverParams || {}) };
  const msg = message.trim();
  const lower = msg.toLowerCase();

  if (toolId === 'qr') {
    const urlMatch = msg.match(/https?:\/\/[^\s"'<>]+/i);
    if (!out.qr_content && urlMatch) {
      out.qr_mode = 'url';
      out.qr_content = urlMatch[0].replace(/[.,!?;:)]+$/, '');
    } else if (!out.qr_mode && out.qr_content) {
      out.qr_mode = /^https?:\/\//i.test(out.qr_content) ? 'url' : 'text';
    }
    if (!out.qr_phone && (lower.includes('whatsapp') || /\bwa\b/.test(lower))) {
      const phoneMatch = msg.match(/(?:\+?62|0)\d[\d\s-]{6,16}/);
      if (phoneMatch) {
        out.qr_mode = 'whatsapp';
        out.qr_phone = phoneMatch[0].replace(/[\s-]+/g, '');
      }
      const msgMatch = msg.match(/(?:pesan|isi|teks)\s*[:=]?\s*(.+)$/i);
      if (!out.qr_message && msgMatch) {
        out.qr_message = msgMatch[1].trim();
      }
    }
    if (!out.qr_color) {
      if (lower.includes('hijau') || lower.includes('pandan')) {
        out.qr_color = 'hijau';
      } else if (lower.includes('hitam')) {
        out.qr_color = 'hitam';
      }
    }
    if (!out.qr_mode && out.qr_phone) out.qr_mode = 'whatsapp';
    if (!out.qr_mode && out.qr_ssid) out.qr_mode = 'wifi';
  }

  if (toolId === 'compress') {
    if (!out.compress_target_kb) {
      const sizeMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(kb|mb)\b/);
      if (sizeMatch) {
        const num = parseFloat(sizeMatch[1].replace(',', '.'));
        if (Number.isFinite(num) && num > 0) {
          const kb =
            sizeMatch[2] === 'mb' ? Math.round(num * 1024) : Math.round(num);
          if (kb >= 20 && kb <= 25000) {
            out.compress_target_kb = kb;
          }
        }
      }
    }
    if (!out.compress_level) {
      if (lower.includes('ringan') || lower.includes('tajam')) {
        out.compress_level = 'ringan';
      } else if (
        lower.includes('maksimal') ||
        lower.includes('kecil pol') ||
        lower.includes('paling kecil')
      ) {
        out.compress_level = 'maksimal';
      } else if (lower.includes('seimbang')) {
        out.compress_level = 'seimbang';
      }
    }
  }

  if (toolId === 'pas-photo') {
    if (!out.photo_ratio) {
      if (/4\s*[x×*]\s*6/i.test(lower)) out.photo_ratio = '4x6';
      else if (/3\s*[x×*]\s*4/i.test(lower)) out.photo_ratio = '3x4';
    }
    if (!out.photo_bg) {
      if (lower.includes('biru')) out.photo_bg = 'biru';
      else if (lower.includes('merah')) out.photo_bg = 'merah';
    }
  }

  if (toolId === 'word' && !out.word_preset) {
    if (lower.includes('skripsi') || lower.includes('4-4-3-3')) {
      out.word_preset = 'skripsi';
    } else if (lower.includes('makalah')) {
      out.word_preset = 'makalah';
    } else if (lower.includes('jurnal')) {
      out.word_preset = 'jurnal';
    } else if (lower.includes('surat')) {
      out.word_preset = 'surat';
    }
  }

  if (toolId === 'extract' && !out.extract_mode) {
    if (
      lower.includes('tabel') ||
      lower.includes('excel') ||
      lower.includes('xlsx') ||
      lower.includes('csv')
    ) {
      out.extract_mode = 'table';
    }
  }

  if (toolId === 'scan' && !out.scan_filter) {
    if (lower.includes('hitam putih') || lower.includes('bw')) {
      out.scan_filter = 'bw';
    } else if (lower.includes('warna')) {
      out.scan_filter = 'color';
    } else if (lower.includes('asli')) {
      out.scan_filter = 'original';
    }
  }

  if (toolId === 'berkas') {
    if (!out.berkas_preset) {
      if (lower.includes('beasiswa') || lower.includes('daftar ulang')) {
        out.berkas_preset = 'beasiswa';
      } else if (lower.includes('lamaran') || lower.includes('kerja')) {
        out.berkas_preset = 'lamaran';
      }
    }
    if (!out.berkas_target_kb) {
      const mbMatch = lower.match(/\b(1|2|5)\s*mb\b/);
      if (mbMatch) {
        out.berkas_target_kb = parseInt(mbMatch[1], 10) * 1024;
      }
    }
  }

  if (toolId === 'surat' && !out.surat_type) {
    if (lower.includes('kuasa')) out.surat_type = 'kuasa';
    else if (lower.includes('resign') || lower.includes('pengunduran diri')) {
      out.surat_type = 'resign';
    } else if (lower.includes('pernyataan')) out.surat_type = 'pernyataan';
    else if (lower.includes('lamaran')) out.surat_type = 'lamaran';
    else if (lower.includes('izin')) out.surat_type = 'izin';
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Determines whether Mumu has every mandatory input needed to execute a tool immediately.
 */
export function canAutoExecuteTool(
  toolId: ToolId,
  subMode: PdfSubMode | undefined,
  params: RouteSuggestedParams | undefined,
  hasAttachedFile: boolean,
  options?: {
    hasExistingPdfPages?: boolean;
    hasExistingWordFile?: boolean;
    hasExistingPhotoFile?: boolean;
    hasExistingCompressFile?: boolean;
    hasExistingExtractFile?: boolean;
    hasExistingCvText?: boolean;
  }
): boolean {
  switch (toolId) {
    case 'qr': {
      const mode = params?.qr_mode;
      if (mode === 'whatsapp') return Boolean(params?.qr_phone?.trim());
      if (mode === 'wifi') return Boolean(params?.qr_ssid?.trim());
      return Boolean(params?.qr_content?.trim());
    }
    case 'compress':
      return hasAttachedFile || Boolean(options?.hasExistingCompressFile);
    case 'pas-photo':
      return hasAttachedFile || Boolean(options?.hasExistingPhotoFile);
    case 'pdf':
      return (
        (subMode || 'gabung') === 'gabung' &&
        (hasAttachedFile || Boolean(options?.hasExistingPdfPages))
      );
    case 'word':
      return (
        hasAttachedFile ||
        Boolean(options?.hasExistingWordFile) ||
        Boolean(params?.word_raw_text?.trim())
      );
    case 'extract':
      return hasAttachedFile || Boolean(options?.hasExistingExtractFile);
    case 'surat':
      return Boolean(
        params?.surat_sender?.trim() &&
          params?.surat_recipient?.trim() &&
          params?.surat_purpose?.trim()
      );
    case 'cv':
      return Boolean(
        hasAttachedFile ||
          options?.hasExistingCvText ||
          (params?.cv_full_name?.trim() && params?.cv_experience?.trim())
      );
    case 'scan':
    case 'berkas':
    default:
      return false;
  }
}
