import type {
  AppStatusResponse,
  ToolId,
  WordFormatConfig,
  WordPresetId
} from '../types/tools';

export interface ToolDefinition {
  id: ToolId;
  cmd: `/${ToolId}`;
  name: string;
  shortDesc: string;
  menuDesc: string;
  mumuHint: string;
  requiresAI: boolean;
  usesFileQuota: boolean;
  acceptFiles: string;
}

export const TOOLS: ToolDefinition[] = [
  {
    id: 'pdf',
    cmd: '/pdf',
    name: 'Olah & Edit PDF',
    shortDesc: 'Gabung, atur, tanda tangan & edit',
    menuDesc: 'Gabung, urutkan, putar, ambil halaman, tanda tangan, atau edit isi PDF',
    mumuHint: 'Mau gabung, putar, tanda tangan, atau edit halaman PDF? Semua bisa di sini!',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf,.docx,.pptx,.xlsx,.txt,.md'
  },
  {
    id: 'word',
    cmd: '/word',
    name: 'Rapikan Word',
    shortDesc: 'Margin 4-4-3-3 & rapi',
    menuDesc: 'Rapikan dokumen Word untuk skripsi, makalah, atau surat',
    mumuHint: 'Skripsi 4-4-3-3, makalah, atau surat resmi tinggal 1 klik.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  },
  {
    id: 'cv',
    cmd: '/cv',
    name: 'Bikin CV Kerja',
    shortDesc: 'CV Word siap edit & kirim',
    menuDesc: 'Susun CV Word 1 kolom rapi standar lamaran kerja (1x per hari)',
    mumuHint: 'Ceritakan pengalamanmu atau unggah CV lama, langsung jadi Word rapi siap edit!',
    requiresAI: true,
    usesFileQuota: false,
    acceptFiles: '.pdf,.docx,.txt,.md,.rtf,image/*'
  },
  {
    id: 'pas-photo',
    cmd: '/pas-photo',
    name: 'Pas Foto',
    shortDesc: 'Merah/biru 3x4 & 4x6',
    menuDesc: 'Ganti warna latar dan potong ukuran cetak resmi',
    mumuHint: 'Ganti latar merah atau biru, langsung pas ukuran 3x4 & 4x6!',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp'
  },
  {
    id: 'compress',
    cmd: '/compress',
    name: 'Kecilin File',
    shortDesc: 'Biar lolos batas upload',
    menuDesc: 'Perkecil ukuran foto atau PDF tanpa buram',
    mumuHint: 'File terlalu besar buat diunggah? Kita kecilin bareng yuk.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf'
  },
  {
    id: 'extract',
    cmd: '/extract',
    name: 'Salin Teks Foto',
    shortDesc: 'Ambil teks dari foto',
    menuDesc: 'Ubah foto catatan, dokumen, atau struk jadi teks',
    mumuHint: 'Malas ketik ulang foto catatan? Biar aku bantu salinkan.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf'
  },
  {
    id: 'qr',
    cmd: '/qr',
    name: 'Bikin QR Code',
    shortDesc: 'Link atau teks jadi QR',
    menuDesc: 'Buat gambar QR tajam siap tempel atau cetak',
    mumuHint: 'Tempel tautan apa aja, langsung jadi gambar QR tajam.',
    requiresAI: false,
    usesFileQuota: false,
    acceptFiles: ''
  }
];

export const WORD_PRESETS: Record<WordPresetId, WordFormatConfig> = {
  skripsi: {
    presetId: 'skripsi',
    label: 'Skripsi / Paper (4-4-3-3)',
    summary: 'Kertas A4, margin 4-4-3-3 cm, Times New Roman 12, spasi 1.5',
    paper: 'A4',
    topCm: 4,
    leftCm: 4,
    bottomCm: 3,
    rightCm: 3,
    fontFamily: 'Times New Roman',
    fontSizePt: 12,
    lineSpacing: 1.5,
    alignment: 'both'
  },
  makalah: {
    presetId: 'makalah',
    label: 'Makalah / Tugas (3-3-3-3)',
    summary: 'Kertas A4, margin 3 cm semua sisi, Calibri 11, spasi 1.15',
    paper: 'A4',
    topCm: 3,
    leftCm: 3,
    bottomCm: 3,
    rightCm: 3,
    fontFamily: 'Calibri',
    fontSizePt: 11,
    lineSpacing: 1.15,
    alignment: 'both'
  },
  surat: {
    presetId: 'surat',
    label: 'Surat Resmi / Dinas',
    summary: 'Kertas F4, margin 2.5 cm semua sisi, spasi rapat 1.0',
    paper: 'F4',
    topCm: 2.5,
    leftCm: 2.5,
    bottomCm: 2.5,
    rightCm: 2.5,
    fontFamily: 'Times New Roman',
    fontSizePt: 12,
    lineSpacing: 1.0,
    alignment: 'both'
  },
  jurnal: {
    presetId: 'jurnal',
    label: 'Jurnal APA / IEEE',
    summary: 'Kertas A4, margin 2.54 cm (1 inci), spasi 2.0',
    paper: 'A4',
    topCm: 2.54,
    leftCm: 2.54,
    bottomCm: 2.54,
    rightCm: 2.54,
    fontFamily: 'Times New Roman',
    fontSizePt: 12,
    lineSpacing: 2.0,
    alignment: 'both'
  },
  custom: {
    presetId: 'custom',
    label: 'Atur Sendiri',
    summary: 'Bebas tentukan ukuran kertas, margin, huruf, dan spasi',
    paper: 'A4',
    topCm: 3,
    leftCm: 4,
    bottomCm: 3,
    rightCm: 3,
    fontFamily: 'Arial',
    fontSizePt: 11,
    lineSpacing: 1.5,
    alignment: 'both'
  }
};

export const MUMU_TIPS: string[] = [
  'Halo! Aku Mumu. Arahkan kursor atau ketuk salah satu alat ya.',
  'Bisa juga tarik & lepas file langsung ke layar ini loh!',
  'Semua file otomatis terhapus dalam 1 menit demi keamananmu.'
];

export function getToolById(id: ToolId): ToolDefinition {
  return TOOLS.find((t) => t.id === id) || TOOLS[0];
}

export function getToolBlockReason(
  tool: ToolDefinition,
  status: AppStatusResponse
): string | null {
  if (status.vpn_blocked) return 'Matikan VPN';
  if (tool.requiresAI && status.ai_global_exhausted) return 'Sedang istirahat';
  if (tool.id === 'cv' && status.quota.cv_used >= status.quota.cv_max) {
    return 'Sudah dipakai';
  }
  if (tool.id === 'qr' && status.quota.qr_used >= status.quota.qr_max) {
    return 'Batas penuh';
  }
  if (
    tool.usesFileQuota &&
    status.quota.file_bytes_used >= status.quota.file_bytes_max
  ) {
    return 'Batas 15 MB';
  }
  return null;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMbShort(bytes: number): string {
  const mb = Math.max(0, bytes / (1024 * 1024));
  return Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1);
}
