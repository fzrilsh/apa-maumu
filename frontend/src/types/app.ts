import type {
  CvBuildResult,
  PdfPageItem,
  PdfSubMode,
  RouteSuggestedParams,
  ToolId,
  WordFormatConfig
} from './tools';

export interface AttachedFileItem {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  mimeType: string;
  previewUrl?: string;
  textSnippet?: string;
}

export interface ChainAction {
  label: string;
  targetTool: ToolId;
  pdfSubMode?: PdfSubMode;
  presetTargetKb?: number;
}

export interface ResultFileArtifact {
  fileName: string;
  meta: string;
  primaryBlob: Blob;
  primaryLabel: string;
  secondaryBlob?: Blob;
  secondaryFileName?: string;
  secondaryLabel?: string;
  previewImageUrl?: string;
  svgPreview?: string;
  canCopyImage?: boolean;
  extractedText?: string;
  chainActions?: ChainAction[];
  ttlSeconds: number;
  remoteJob?: {
    jobId: string;
    deleteUrl: string;
  };
}

export interface ToolCardMessage {
  id: string;
  role: 'tool';
  toolId: ToolId;
  pdfSubMode?: PdfSubMode;
  initialFile?: File;
  toolParams?: RouteSuggestedParams;
  autoRunSeq?: number;
  status: 'ready' | 'loading' | 'done' | 'error' | 'expired';
  loadingLabel: string;
  loadingPct?: number;
  errorMessage?: string;
  result?: ResultFileArtifact | null;
  cvResult?: CvBuildResult | null;
}

export interface UserChatMessage {
  id: string;
  role: 'user';
  text: string;
  files: Array<{
    name: string;
    mimeType: string;
    previewUrl?: string;
  }>;
}

export interface NoticeChatMessage {
  id: string;
  role: 'notice';
  text: string;
  tone: 'info' | 'warn' | 'danger';
}

export type ChatMessage = UserChatMessage | NoticeChatMessage | ToolCardMessage;

export interface PreviewFilePayload {
  pageId?: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  previewUrl?: string;
  thumbnailDataUrl?: string;
  textSnippet?: string;
  sampleKind?: 'cover' | 'idcard' | 'doc' | 'note' | 'signature';
}

export type WorkbenchPayload =
  | {
      type: 'file-preview';
      msgId: string;
      file: PreviewFilePayload;
      backToPdf?: boolean;
    }
  | {
      type: 'pdf';
      msgId: string;
    }
  | {
      type: 'word';
      msgId: string;
      config: WordFormatConfig;
    }
  | {
      type: 'cv';
      msgId: string;
    }
  | {
      type: 'pas-photo';
      msgId: string;
    };

export interface PdfCardState {
  pages: PdfPageItem[];
}
