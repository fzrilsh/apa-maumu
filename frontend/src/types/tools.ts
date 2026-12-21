export type ToolId =
  | 'pdf'
  | 'scan'
  | 'word'
  | 'berkas'
  | 'cv'
  | 'surat'
  | 'pas-photo'
  | 'compress'
  | 'extract'
  | 'qr';

export type PdfSubMode = 'gabung' | 'edit' | 'kunci';

export interface QuotaSnapshot {
  file_bytes_used: number;
  file_bytes_max: number;
  cv_used: number;
  cv_max: number;
  qr_used: number;
  qr_max: number;
  ai_used: number;
  ai_max: number;
  reset_at_wib: string;
}

export interface AppStatusResponse {
  quota: QuotaSnapshot;
  vpn_blocked: boolean;
  vpn_reason?: string;
  ai_global_exhausted: boolean;
  ai_retry_after?: string;
  ai_message?: string;
  turnstile_required: boolean;
  turnstile_site_key?: string;
  github_repo_url?: string;
}

export interface QuotaAuthorizeRequest {
  tool: ToolId;
  size_bytes: number;
  turnstile_token?: string;
}

export interface QuotaAuthorizeResponse {
  authorized?: boolean;
  quota: QuotaSnapshot;
}

export interface WorkerResultResponse {
  job_id: string;
  filename: string;
  original_bytes?: number;
  size_bytes: number;
  download_url: string;
  delete_url: string;
  expires_at: string;
  ttl_seconds: number;
  quota: QuotaSnapshot;
}

// ---------------------------------------------------------------------------
// 1. /qr
// ---------------------------------------------------------------------------
export type QrMode = 'url' | 'text' | 'whatsapp' | 'wifi';

export interface QrOptions {
  mode: QrMode;
  content: string;
  phone?: string;
  message?: string;
  ssid?: string;
  password?: string;
  encryption?: 'WPA' | 'WEP' | 'nopass';
  hidden?: boolean;
  darkColor?: string;
  lightColor?: string;
  size?: number;
}

export interface QrResult {
  svgString: string;
  pngBlob: Blob;
  pngDataUrl: string;
  encodedPayload: string;
  fileNameSvg: string;
  fileNamePng: string;
}

// ---------------------------------------------------------------------------
// 2. /word
// ---------------------------------------------------------------------------
export type WordPresetId = 'skripsi' | 'makalah' | 'surat' | 'jurnal' | 'custom';
export type WordPaperSize = 'A4' | 'F4' | 'Letter';
export type WordAlignment = 'left' | 'center' | 'right' | 'both';

export interface WordFormatConfig {
  presetId: WordPresetId;
  label: string;
  summary: string;
  paper: WordPaperSize;
  topCm: number;
  leftCm: number;
  bottomCm: number;
  rightCm: number;
  fontFamily: string;
  fontSizePt: number;
  lineSpacing: number;
  alignment: WordAlignment;
}

export interface WordFormatInput {
  file?: File;
  rawText?: string;
  fileName?: string;
  config: WordFormatConfig;
}

export interface WordFormatResult {
  blob: Blob;
  fileName: string;
  sizeBytes: number;
  summaryText: string;
}

// ---------------------------------------------------------------------------
// 3. /pdf
// ---------------------------------------------------------------------------
export type PdfPageSourceKind = 'image' | 'pdf' | 'text' | 'office' | 'blank';
export type PdfRotation = 0 | 90 | 180 | 270;
export type PdfPageNumberPosition = 'none' | 'bottom-center' | 'bottom-right';
export type PdfAnnotationType =
  | 'text'
  | 'signature'
  | 'highlight'
  | 'draw'
  | 'rect'
  | 'line'
  | 'arrow'
  | 'whiteout'
  | 'redact'
  | 'image';

export interface PdfAnnotation {
  id: string;
  type: PdfAnnotationType;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  fontSizePt?: number;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  points?: Array<{ x: number; y: number }>;
  imageDataUrl?: string;
}

export interface PdfBuildOptions {
  outputName?: string;
  pageNumbers?: PdfPageNumberPosition;
  pageNumberFormat?: 'simple' | 'of-total';
  normalizeToA4?: boolean;
}

export interface PdfPageItem {
  id: string;
  name: string;
  typeLabel: string;
  sourceKind: PdfPageSourceKind;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl?: string;
  previewUrl?: string;
  textContent?: string;
  pdfBytes?: Uint8Array;
  pageIndex?: number;
  imageFile?: File;
  rotation?: PdfRotation;
  annotations?: PdfAnnotation[];
  remoteJob?: {
    jobId: string;
    deleteUrl: string;
  };
}

export interface PdfImportProgress {
  stage: string;
  current: number;
  total: number;
}

export interface PdfBuildResult {
  blob: Blob;
  fileName: string;
  pageCount: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// 4. /compress
// ---------------------------------------------------------------------------
export type CompressLevel = 'ringan' | 'seimbang' | 'maksimal';

export interface CompressResult {
  blob: Blob;
  fileName: string;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
  alreadyOptimal?: boolean;
  remoteJob?: {
    jobId: string;
    downloadUrl: string;
    deleteUrl: string;
    expiresAt: string;
    ttlSeconds: number;
  };
  updatedQuota?: QuotaSnapshot;
}

// ---------------------------------------------------------------------------
// 5. /extract (OCR)
// ---------------------------------------------------------------------------
export type ExtractProgressCallback = (pct: number, statusLabel: string) => void;

export interface ExtractResult {
  text: string;
  fileName: string;
  txtBlob: Blob;
  confidence?: number;
}

// ---------------------------------------------------------------------------
// 6. /pas-photo
// ---------------------------------------------------------------------------
export type PasPhotoRatio = '3x4' | '4x6';
export type PasPhotoBgColor = '#DB1514' | '#0090FF';

export interface PasPhotoOptions {
  file: File;
  ratio: PasPhotoRatio;
  bgColor: PasPhotoBgColor;
  onProgress?: (pct: number, statusLabel: string) => void;
}

export interface PasPhotoResult {
  blob: Blob;
  dataUrl: string;
  fileName: string;
  widthPx: number;
  heightPx: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// 7. /cv
// ---------------------------------------------------------------------------
export interface CvExperienceItem {
  role: string;
  company: string;
  period: string;
  bullets: string[];
}

export interface CvEducationItem {
  degree: string;
  institution: string;
  period: string;
  details?: string;
}

export interface CvProjectItem {
  name: string;
  techOrRole?: string;
  period?: string;
  link?: string;
  bullets: string[];
}

export interface CvSkillGroup {
  category: string;
  items: string[];
}

export interface CvReviewNotes {
  filteredOut?: string[];
  improvements?: string[];
  suggestions?: string[];
}

export interface CvStructuredData {
  fullName: string;
  roleTitle: string;
  email?: string;
  phone?: string;
  location?: string;
  linkedinOrPortfolio?: string;
  summary: string;
  educationFirst?: boolean;
  experiences: CvExperienceItem[];
  projects?: CvProjectItem[];
  education: CvEducationItem[];
  skills: string[];
  skillGroups?: CvSkillGroup[];
  certifications?: string[];
  achievements?: string[];
}

export interface CvInputPayload {
  fullName: string;
  roleTitle: string;
  email?: string;
  phone?: string;
  location?: string;
  linkedinOrPortfolio?: string;
  rawExperienceText: string;
  rawSkillsText: string;
  targetJobDesc?: string;
  existingCvText?: string;
}

export interface CvBuildResult {
  docxBlob: Blob;
  docxFileName: string;
  structuredData: CvStructuredData;
  reviewNotes?: CvReviewNotes;
  reply?: string;
  updatedQuota?: QuotaSnapshot;
}

// ---------------------------------------------------------------------------
// 8. /scan
// ---------------------------------------------------------------------------
export interface ScanCorner {
  x: number;
  y: number;
}

export type ScanFilterMode = 'bw' | 'color' | 'original';

export interface ScanResult {
  blob: Blob;
  dataUrl: string;
  fileName: string;
  widthPx: number;
  heightPx: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// 9. /surat
// ---------------------------------------------------------------------------
export type SuratType = 'izin' | 'kuasa' | 'resign' | 'pernyataan' | 'lamaran';

export interface SuratInputPayload {
  suratType: SuratType;
  namaPengirim: string;
  jabatanPengirim?: string;
  tujuanNama: string;
  tujuanInstansi?: string;
  kotaTanggal: string;
  intiKeperluan: string;
  butuhMeterai: boolean;
}

export interface SuratData {
  judul: string;
  kotaTanggal: string;
  nomorSurat?: string;
  lampiran?: string;
  perihal: string;
  tujuanNama: string;
  tujuanInstansi?: string;
  salamPembuka: string;
  paragrafPembuka: string;
  paragrafIsi: string[];
  paragrafPenutup: string;
  salamPenutup: string;
  namaPenandatangan: string;
  jabatanPenandatangan?: string;
  butuhMeterai: boolean;
}

export interface SuratBuildResult {
  pdfBlob: Blob;
  pdfFileName: string;
  docxBlob: Blob;
  docxFileName: string;
  data: SuratData;
  reply?: string;
}

// ---------------------------------------------------------------------------
// 10. /extract table
// ---------------------------------------------------------------------------
export interface TableData {
  title: string;
  headers: string[];
  rows: string[][];
  notes?: string;
}

export interface TableBuildResult {
  data: TableData;
  csvBlob: Blob;
  csvFileName: string;
  xlsxBlob: Blob;
  xlsxFileName: string;
  reply?: string;
}

// ---------------------------------------------------------------------------
// 11. /pdf-kunci
// ---------------------------------------------------------------------------
export type PdfProtectAction = 'lock' | 'unlock';

export interface PdfProtectResult {
  blob: Blob;
  fileName: string;
  sizeBytes: number;
  usedFallback?: boolean;
  remoteJob?: {
    jobId: string;
    downloadUrl: string;
    deleteUrl: string;
    expiresAt: string;
    ttlSeconds: number;
  };
}

// ---------------------------------------------------------------------------
// Chat API & Agent Auto-Params
// ---------------------------------------------------------------------------
export interface RouteSuggestedParams {
  qr_mode?: QrMode;
  qr_content?: string;
  qr_phone?: string;
  qr_message?: string;
  qr_ssid?: string;
  qr_password?: string;
  qr_encryption?: 'WPA' | 'WEP' | 'nopass';
  qr_color?: 'hitam' | 'hijau';
  compress_level?: CompressLevel;
  compress_target_kb?: number;
  word_preset?: WordPresetId;
  word_raw_text?: string;
  photo_ratio?: PasPhotoRatio;
  photo_bg?: 'merah' | 'biru';
  surat_type?: SuratType;
  surat_sender?: string;
  surat_sender_role?: string;
  surat_recipient?: string;
  surat_recipient_inst?: string;
  surat_date?: string;
  surat_purpose?: string;
  surat_meterai?: 'ya' | 'tidak';
  extract_mode?: 'text' | 'table';
  scan_filter?: ScanFilterMode;
  berkas_preset?: 'lamaran' | 'beasiswa';
  berkas_target_kb?: number;
  pdf_output_name?: string;
  cv_full_name?: string;
  cv_role_title?: string;
  cv_experience?: string;
  cv_skills?: string;
}

export interface ChatApiRequest {
  mode: 'route' | 'cv' | 'surat' | 'table';
  message: string;
  locked_tool?: ToolId;
  has_attachment?: boolean;
  attachment_names?: string[];
  attachment_mimes?: string[];
  cv_input?: CvInputPayload;
  surat_input?: SuratInputPayload;
  table_input?: { rawText: string; hint?: string };
  turnstile_token?: string;
}

export interface ChatApiResponse {
  reply: string;
  suggested_tool?: ToolId;
  suggested_sub_mode?: PdfSubMode;
  suggested_params?: RouteSuggestedParams;
  cv_data?: CvStructuredData;
  review_notes?: CvReviewNotes;
  surat_data?: SuratData;
  table_data?: TableData;
  quota: QuotaSnapshot;
}
