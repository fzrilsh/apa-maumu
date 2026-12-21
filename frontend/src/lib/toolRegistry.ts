import type {
  AppStatusResponse,
  PdfSubMode,
  ToolId,
  WordFormatConfig,
  WordPresetId
} from '../types/tools';

export type ToolGroupId = 'dokumen' | 'tulis' | 'utilitas';

export interface ToolGroupMeta {
  id: ToolGroupId;
  label: string;
}

export const TOOL_GROUPS: ToolGroupMeta[] = [
  { id: 'dokumen', label: 'Dokumen & PDF' },
  { id: 'tulis', label: 'Tulis & Lamaran' },
  { id: 'utilitas', label: 'Foto & Utilitas' }
];

export interface PdfSubCommandMeta {
  subMode: PdfSubMode;
  cmd: `/pdf ${PdfSubMode}`;
  name: string;
  shortDesc: string;
  menuDesc: string;
}

export const PDF_SUB_COMMANDS: PdfSubCommandMeta[] = [
  {
    subMode: 'gabung',
    cmd: '/pdf gabung',
    name: 'Gabung & Susun PDF',
    shortDesc: 'Gabung foto, PDF, Office & rata A4',
    menuDesc: 'Gabung halaman, atur urutan, atau samakan ke A4'
  },
  {
    subMode: 'edit',
    cmd: '/pdf edit',
    name: 'Edit & Tanda Tangan PDF',
    shortDesc: 'Tulis teks, tanda tangan & coret',
    menuDesc: 'Tambahkan tanda tangan, teks, stabilo, atau coret isi PDF'
  },
  {
    subMode: 'kunci',
    cmd: '/pdf kunci',
    name: 'Buka / Kunci Password PDF',
    shortDesc: 'Pasang atau buka sandi PDF',
    menuDesc: 'Lindungi PDF dengan kata sandi atau buka PDF terkunci'
  }
];

export interface ToolDefinition {
  id: ToolId;
  cmd: `/${ToolId}`;
  group: ToolGroupId;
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
    group: 'dokumen',
    name: 'Olah & Edit PDF',
    shortDesc: 'Gabung, edit, tanda tangan & kunci',
    menuDesc: 'Gabung halaman, tanda tangan, edit isi, atau kunci password PDF',
    mumuHint: 'Mau gabung, edit, tanda tangan, atau kunci PDF? Semua ada di sini!',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf,.docx,.pptx,.xlsx,.txt,.md'
  },
  {
    id: 'scan',
    cmd: '/scan',
    group: 'dokumen',
    name: 'Rapikan Foto Dokumen',
    shortDesc: 'Luruskan foto miring jadi bersih',
    menuDesc: 'Luruskan sudut foto dokumen miring dan bersihkan bayangannya',
    mumuHint: 'Foto KTP atau dokumen agak miring dan gelap? Yuk rapikan sudutnya.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp'
  },
  {
    id: 'word',
    cmd: '/word',
    group: 'dokumen',
    name: 'Rapikan Word',
    shortDesc: 'Margin 4-4-3-3 & rapi',
    menuDesc: 'Rapikan dokumen Word untuk skripsi, makalah, atau surat',
    mumuHint: 'Skripsi 4-4-3-3, makalah, atau surat resmi tinggal 1 klik.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  },
  {
    id: 'berkas',
    cmd: '/berkas',
    group: 'dokumen',
    name: 'Paket Berkas Lamaran',
    shortDesc: 'Susun slot & rata A4 siap kirim',
    menuDesc: 'Gabung beberapa file berurutan rata A4 dan batasi ukuran file',
    mumuHint: 'Siapkan berkas lamaran atau beasiswa jadi 1 PDF rapi siap kirim!',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf,.docx,.pptx,.xlsx'
  },
  {
    id: 'cv',
    cmd: '/cv',
    group: 'tulis',
    name: 'Bikin CV Kerja',
    shortDesc: 'CV Word siap edit & kirim',
    menuDesc: 'Susun CV Word 1 kolom rapi standar lamaran kerja',
    mumuHint: 'Ceritakan pengalamanmu atau unggah CV lama, langsung jadi Word rapi siap edit!',
    requiresAI: true,
    usesFileQuota: false,
    acceptFiles: '.pdf,.docx,.txt,.md,.rtf,image/*'
  },
  {
    id: 'surat',
    cmd: '/surat',
    group: 'tulis',
    name: 'Bikin Surat Resmi',
    shortDesc: 'Surat izin, kuasa, resign & lamaran',
    menuDesc: 'Tulis surat resmi rapi format PDF & Word dengan tanda tangan',
    mumuHint: 'Butuh surat izin, surat kuasa, resign, atau lamaran? Tinggal isi poinnya.',
    requiresAI: true,
    usesFileQuota: false,
    acceptFiles: ''
  },
  {
    id: 'pas-photo',
    cmd: '/pas-photo',
    group: 'utilitas',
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
    group: 'utilitas',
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
    group: 'utilitas',
    name: 'Salin Teks Foto',
    shortDesc: 'Ambil teks atau tabel dari foto',
    menuDesc: 'Ubah foto catatan, dokumen, atau struk jadi teks atau Excel',
    mumuHint: 'Malas ketik ulang foto catatan atau tabel? Biar aku bantu salinkan.',
    requiresAI: false,
    usesFileQuota: true,
    acceptFiles: 'image/jpeg,image/png,image/webp,application/pdf'
  },
  {
    id: 'qr',
    cmd: '/qr',
    group: 'utilitas',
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
