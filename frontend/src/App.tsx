import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type {
  AppStatusResponse,
  CvInputPayload,
  PdfAnnotation,
  PdfPageItem,
  PdfRotation,
  PdfSubMode,
  QuotaSnapshot,
  RouteSuggestedParams,
  ToolId
} from './types/tools';
import type {
  AttachedFileItem,
  ChainAction,
  ChatMessage,
  ToolCardMessage,
  WorkbenchPayload
} from './types/app';
import {
  ApiError,
  deleteRemoteFile,
  fetchStatus,
  sendChat
} from './lib/api';
import {
  PDF_SUB_COMMANDS,
  TOOLS,
  getToolBlockReason,
  getToolById
} from './lib/toolRegistry';
import {
  canAutoExecuteTool,
  mergePromptParamsFallback
} from './lib/promptParams';
import {
  createTrackedObjectUrl,
  revokeAllTrackedObjectUrls,
  revokeTrackedObjectUrl
} from './lib/objectUrls';
import { consumeSharedTargetPayload } from './lib/shareTarget';
import { extractCvSourceText, importPdfPages } from './tools';
import { Header } from './components/Header';
import { GlobalGuardBanner } from './components/GlobalGuardBanner';
import { EmptyState, type MumuReactionOverride } from './components/EmptyState';
import { Composer } from './components/Composer';
import { MumuMascot } from './components/MumuMascot';
import { QuotaDialog } from './components/QuotaDialog';
import { TurnstileDialog } from './components/TurnstileDialog';
import { WorkbenchPanel } from './components/WorkbenchPanel';
import { PdfToolCard } from './components/tools/PdfToolCard';
import { ScanToolCard } from './components/tools/ScanToolCard';
import { WordToolCard } from './components/tools/WordToolCard';
import { BerkasToolCard } from './components/tools/BerkasToolCard';
import { SuratToolCard } from './components/tools/SuratToolCard';
import {
  CvToolCard,
  type CvUploadState
} from './components/tools/CvToolCard';
import {
  PasPhotoToolCard,
  type PasPhotoState
} from './components/tools/PasPhotoToolCard';
import {
  CompressToolCard,
  type CompressState
} from './components/tools/CompressToolCard';
import {
  ExtractToolCard,
  type ExtractState
} from './components/tools/ExtractToolCard';
import { QrToolCard } from './components/tools/QrToolCard';

const DEFAULT_STATUS: AppStatusResponse = {
  quota: {
    file_bytes_used: 0,
    file_bytes_max: 0,
    cv_used: 0,
    cv_max: 0,
    qr_used: 0,
    qr_max: 0,
    ai_used: 0,
    ai_max: 0,
    reset_at_wib: '15:00 WIB'
  },
  vpn_blocked: false,
  ai_global_exhausted: false,
  turnstile_required: false,
  github_repo_url: 'https://github.com/fzrilsh/apa-maumu'
};

let seqCounter = 1;
function nextId(prefix: string): string {
  seqCounter += 1;
  return `${prefix}-${Date.now()}-${seqCounter}`;
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('am_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [status, setStatus] = useState<AppStatusResponse>(DEFAULT_STATUS);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lockedToolId, setLockedToolId] = useState<ToolId | null>(null);
  const [lockedPdfSubMode, setLockedPdfSubMode] = useState<PdfSubMode>('gabung');
  const [attachedFiles, setAttachedFiles] = useState<AttachedFileItem[]>([]);
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [quotaDialogOpen, setQuotaDialogOpen] = useState(false);

  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false
  );

  // Tool states
  const [pdfPages, setPdfPages] = useState<PdfPageItem[]>([]);
  const [wordInitialFile, setWordInitialFile] = useState<File | undefined>(
    undefined
  );
  const [cvInput, setCvInput] = useState<CvInputPayload>({
    fullName: '',
    roleTitle: '',
    email: '',
    phone: '',
    location: '',
    linkedinOrPortfolio: '',
    rawExperienceText: '',
    rawSkillsText: '',
    targetJobDesc: ''
  });
  const [cvUploadState, setCvUploadState] = useState<CvUploadState>({
    extracting: false,
    extractLabel: ''
  });
  const [photoState, setPhotoState] = useState<PasPhotoState>({
    ratio: '3x4',
    bgColor: '#DB1514'
  });
  const [compressState, setCompressState] = useState<CompressState>({
    level: 'seimbang',
    mode: 'preset',
    targetKb: 200
  });
  const [extractState, setExtractState] = useState<ExtractState>({});
  const [qrInitialText, setQrInitialText] = useState<string | undefined>(
    undefined
  );

  // Live announcements, drag overlay, Mumu reactions, Turnstile modal
  const [politeLive, setPoliteLive] = useState('');
  const [assertiveLive, setAssertiveLive] = useState('');
  const [isDraggingGlobal, setIsDraggingGlobal] = useState(false);
  const [composerReaction, setComposerReaction] =
    useState<MumuReactionOverride | null>(null);
  const [turnstileOpen, setTurnstileOpen] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);

  const turnstileResolverRef = useRef<((token?: string) => void) | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatRequestSeqRef = useRef(0);
  const autoRunSeqRef = useRef(1);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  const announce = useCallback((text: string, assertive = false) => {
    if (assertive) {
      setAssertiveLive('');
      setTimeout(() => setAssertiveLive(text), 40);
    } else {
      setPoliteLive('');
      setTimeout(() => setPoliteLive(text), 40);
    }
  }, []);

  const syncStatus = useCallback(async () => {
    try {
      const fresh = await fetchStatus();
      setStatus(fresh);
    } catch {
      // Keep current status if offline or backend not running yet
    }
  }, []);

  useEffect(() => {
    void syncStatus();
  }, [syncStatus]);

  // Theme sync
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('am_theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#181715' : '#F6F4EE');
    }
  }, [theme]);

  // Dynamic document title synced to active locked tool
  useEffect(() => {
    if (lockedToolId) {
      const tool = getToolById(lockedToolId);
      document.title = `${tool.name} | Apa Mau-mu`;
    } else {
      document.title = 'Apa Mau-mu | Satu Layar untuk Pekerjaan Harian';
    }
  }, [lockedToolId]);

  // Breakpoint listener
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Scroll to top on empty home or when a tool form opens; align chained tool cards to top; scroll to bottom for chat
  const lastMessage = messages[messages.length - 1];
  const lastMessageId = lastMessage?.id;
  const lastMessageRole = lastMessage?.role;
  const toolCardCount = messages.reduce(
    (count, msg) => count + (msg.role === 'tool' ? 1 : 0),
    0
  );

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;

    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;

    const scrollToTop = (el: HTMLDivElement) => {
      el.scrollTop = 0;
      window.scrollTo(0, 0);
    };

    const alignCardToTop = (el: HTMLDivElement, msgId: string) => {
      const cardEl = el.querySelector<HTMLElement>(`[data-msg-card="${msgId}"]`);
      if (cardEl) {
        const offsetTop =
          cardEl.getBoundingClientRect().top -
          el.getBoundingClientRect().top +
          el.scrollTop -
          16;
        el.scrollTop = Math.max(0, offsetTop);
      }
    };

    if (messages.length === 0) {
      scrollToTop(container);
      raf1 = requestAnimationFrame(() => {
        if (chatScrollRef.current) scrollToTop(chatScrollRef.current);
      });
      return () => {
        cancelAnimationFrame(raf1);
      };
    }

    if (lastMessageRole === 'tool' && lastMessageId) {
      if (toolCardCount <= 1) {
        scrollToTop(container);
        raf1 = requestAnimationFrame(() => {
          if (chatScrollRef.current) scrollToTop(chatScrollRef.current);
          raf2 = requestAnimationFrame(() => {
            if (chatScrollRef.current) scrollToTop(chatScrollRef.current);
          });
        });
        timer = window.setTimeout(() => {
          if (chatScrollRef.current) scrollToTop(chatScrollRef.current);
        }, 120);
        return () => {
          cancelAnimationFrame(raf1);
          cancelAnimationFrame(raf2);
          window.clearTimeout(timer);
        };
      }

      raf1 = requestAnimationFrame(() => {
        if (chatScrollRef.current) alignCardToTop(chatScrollRef.current, lastMessageId);
        raf2 = requestAnimationFrame(() => {
          if (chatScrollRef.current) alignCardToTop(chatScrollRef.current, lastMessageId);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    raf1 = requestAnimationFrame(() => {
      if (chatScrollRef.current) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
    };
  }, [messages.length, lastMessageId, lastMessageRole, toolCardCount, isSendingChat]);

  // Cleanup all tracked ObjectURLs and remote files on unload
  useEffect(() => {
    const onBeforeUnload = () => {
      revokeAllTrackedObjectUrls();
      messagesRef.current.forEach((m) => {
        if (m.role === 'tool' && m.result?.remoteJob) {
          void fetch(m.result.remoteJob.deleteUrl, {
            method: 'DELETE',
            keepalive: true,
            credentials: 'include'
          }).catch(() => {});
        }
      });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // 1-minute TTL countdown ticker
  useEffect(() => {
    const hasActiveResults = messages.some(
      (m) => m.role === 'tool' && m.status === 'done' && m.result
    );
    if (!hasActiveResults) return;

    const timer = window.setInterval(() => {
      const expiredJobs: string[] = [];
      let anyExpired = false;

      setMessages((prev) =>
        prev.map((m) => {
          if (m.role !== 'tool' || m.status !== 'done' || !m.result) return m;
          const nextTtl = m.result.ttlSeconds - 1;
          if (nextTtl <= 0) {
            anyExpired = true;
            if (m.result.previewImageUrl) {
              revokeTrackedObjectUrl(m.result.previewImageUrl);
            }
            if (m.result.remoteJob) {
              expiredJobs.push(m.result.remoteJob.deleteUrl);
            }
            return {
              ...m,
              status: 'expired',
              result: null
            };
          }
          return {
            ...m,
            result: {
              ...m.result,
              ttlSeconds: nextTtl
            }
          };
        })
      );

      if (expiredJobs.length > 0) {
        expiredJobs.forEach((url) => {
          void deleteRemoteFile(url).catch(() => {});
        });
      }
      if (anyExpired) {
        announce('File otomatis terhapus setelah 1 menit.', true);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [messages, announce]);

  const updateQuota = useCallback((quota: QuotaSnapshot) => {
    setStatus((prev) => ({ ...prev, quota }));
  }, []);

  const markAiExhausted = useCallback((message: string, retryAfter?: string) => {
    setStatus((prev) => ({
      ...prev,
      ai_global_exhausted: true,
      ai_message: message,
      ai_retry_after: retryAfter || prev.ai_retry_after
    }));
  }, []);

  const markVpnBlocked = useCallback((reason?: string) => {
    setStatus((prev) => ({
      ...prev,
      vpn_blocked: true,
      vpn_reason: reason
    }));
  }, []);

  const requestTurnstileToken = useCallback((): Promise<string | undefined> => {
    if (!status.turnstile_site_key) {
      return Promise.resolve(undefined);
    }
    setTurnstileOpen(true);
    return new Promise((resolve) => {
      turnstileResolverRef.current = resolve;
    });
  }, [status.turnstile_site_key]);

  const updateToolMessage = useCallback(
    (msgId: string, updater: (prev: ToolCardMessage) => ToolCardMessage) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId && m.role === 'tool' ? updater(m) : m))
      );
    },
    []
  );

  const handleDeleteResult = useCallback(
    (msgId: string) => {
      const target = messagesRef.current.find(
        (m): m is ToolCardMessage => m.id === msgId && m.role === 'tool'
      );
      if (target?.result?.previewImageUrl) {
        revokeTrackedObjectUrl(target.result.previewImageUrl);
      }
      if (target?.result?.remoteJob) {
        void deleteRemoteFile(target.result.remoteJob.deleteUrl).catch(() => {});
      }
      updateToolMessage(msgId, (prev) => ({
        ...prev,
        status: 'expired',
        result: null
      }));
      announce('File sementara sudah dihapus.');
    },
    [updateToolMessage, announce]
  );

  const appendUserMessage = useCallback(
    (text: string, files: AttachedFileItem[] = []) => {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId('user'),
          role: 'user',
          text,
          files: files.map((f) => ({
            name: f.name,
            mimeType: f.mimeType,
            previewUrl: f.previewUrl
          }))
        }
      ]);
    },
    []
  );

  const appendNotice = useCallback(
    (text: string, tone: 'info' | 'warn' | 'danger' = 'info') => {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId('notice'),
          role: 'notice',
          text,
          tone
        }
      ]);
    },
    []
  );

  const spawnToolCard = useCallback(
    (
      toolId: ToolId,
      pdfSubMode?: PdfSubMode,
      initialFile?: File,
      toolParams?: RouteSuggestedParams,
      autoRunSeq?: number
    ) => {
      const id = nextId('tool');
      setMessages((prev) => [
        ...prev,
        {
          id,
          role: 'tool',
          toolId,
          pdfSubMode,
          initialFile,
          toolParams,
          autoRunSeq,
          status: 'ready',
          loadingLabel: '',
          result: null
        }
      ]);
      const def = getToolById(toolId);
      announce(`Alat ${def.name} siap dipakai.`);
    },
    [announce]
  );

  const lockAndOpenTool = useCallback(
    (
      toolId: ToolId,
      spawnUserLine = true,
      pdfSubMode?: PdfSubMode,
      initialFile?: File,
      toolParams?: RouteSuggestedParams,
      autoRunSeq?: number
    ) => {
      const tool = getToolById(toolId);
      const reason = getToolBlockReason(tool, status);
      if (reason) {
        if (tool.requiresAI && status.ai_global_exhausted) {
          appendNotice(
            status.ai_message ||
              `Kuota pemakaian global sudah habis, kembali lagi ${status.ai_retry_after || 'nanti'}. Alat lain seperti PDF, Word, atau Pas Foto tetap siap dipakai.`,
            'warn'
          );
        } else {
          appendNotice(
            `Alat ${tool.name} belum bisa dipakai sekarang (${reason}).`,
            'danger'
          );
        }
        return;
      }

      const resolvedSubMode: PdfSubMode | undefined =
        tool.id === 'pdf' ? pdfSubMode || 'gabung' : undefined;
      if (resolvedSubMode) {
        setLockedPdfSubMode(resolvedSubMode);
      }
      setLockedToolId(tool.id);
      if (spawnUserLine) {
        if (resolvedSubMode) {
          const subMeta = PDF_SUB_COMMANDS.find(
            (s) => s.subMode === resolvedSubMode
          );
          appendUserMessage(
            subMeta ? `${subMeta.cmd} ${subMeta.name}` : `${tool.cmd} ${tool.name}`
          );
        } else {
          appendUserMessage(`${tool.cmd} ${tool.name}`);
        }
      }
      spawnToolCard(
        tool.id,
        resolvedSubMode,
        initialFile,
        toolParams,
        autoRunSeq
      );
    },
    [status, appendNotice, appendUserMessage, spawnToolCard]
  );

  const handlePickPhotoFile = useCallback(
    (file: File) => {
      if (photoState.previewUrl) revokeTrackedObjectUrl(photoState.previewUrl);
      const url = createTrackedObjectUrl(file);
      setPhotoState((prev) => ({ ...prev, file, previewUrl: url }));
    },
    [photoState.previewUrl]
  );

  const handlePickCompressFile = useCallback(
    (file: File) => {
      if (compressState.previewUrl) {
        revokeTrackedObjectUrl(compressState.previewUrl);
      }
      const url =
        file.type.startsWith('image/') || file.type === 'application/pdf'
          ? createTrackedObjectUrl(file)
          : undefined;
      setCompressState((prev) => ({ ...prev, file, previewUrl: url }));
    },
    [compressState.previewUrl]
  );

  const handlePickExtractFile = useCallback(
    (file: File) => {
      if (extractState.previewUrl) {
        revokeTrackedObjectUrl(extractState.previewUrl);
      }
      const url =
        file.type.startsWith('image/') || file.type === 'application/pdf'
          ? createTrackedObjectUrl(file)
          : undefined;
      setExtractState({ file, previewUrl: url });
    },
    [extractState.previewUrl]
  );

  const handleClearCvFile = useCallback(() => {
    if (cvUploadState.previewUrl) {
      revokeTrackedObjectUrl(cvUploadState.previewUrl);
    }
    setCvUploadState({ extracting: false, extractLabel: '' });
    setCvInput((prev) => ({ ...prev, existingCvText: undefined }));
    announce('File CV lama dihapus.');
  }, [cvUploadState.previewUrl, announce]);

  const handlePickCvFile = useCallback(
    async (file: File) => {
      if (cvUploadState.previewUrl) {
        revokeTrackedObjectUrl(cvUploadState.previewUrl);
      }
      const previewUrl =
        file.type.startsWith('image/') || file.type === 'application/pdf'
          ? createTrackedObjectUrl(file)
          : undefined;

      setCvUploadState({
        file,
        previewUrl,
        extracting: true,
        extractLabel: 'Lagi membaca isi file CV...'
      });

      try {
        const extracted = await extractCvSourceText(file, (label) => {
          setCvUploadState((prev) => ({
            ...prev,
            extractLabel: label
          }));
        });
        setCvInput((prev) => ({
          ...prev,
          existingCvText: extracted.text
        }));
        setCvUploadState({
          file,
          previewUrl,
          extracting: false,
          extractLabel: '',
          charCount: extracted.text.length,
          pageCount: extracted.pageCount
        });
        announce(`Isi file ${file.name} berhasil dibaca dan siap dibuat CV.`);
      } catch (err) {
        setCvInput((prev) => ({
          ...prev,
          existingCvText: undefined
        }));
        setCvUploadState({
          file,
          previewUrl,
          extracting: false,
          extractLabel: '',
          extractError:
            err instanceof Error
              ? err.message
              : 'Gagal membaca isi file CV. Coba file lain ya.'
        });
      }
    },
    [cvUploadState.previewUrl, announce]
  );

  const ingestFiles = useCallback(
    async (files: File[], explicitTarget?: ToolId | 'chat') => {
      if (files.length === 0) return;
      const target = explicitTarget || lockedToolId || 'chat';

      if (target === 'pdf') {
        try {
          const imported = await importPdfPages(files);
          setPdfPages((prev) => [...prev, ...imported]);
          if (imported.some((p) => p.sourceKind === 'office')) {
            void syncStatus();
          }
          announce(`${imported.length} halaman ditambahkan ke Ubah ke PDF.`);
        } catch (err) {
          appendNotice(
            err instanceof Error ? err.message : 'Gagal membaca file ke PDF.',
            'danger'
          );
        }
        return;
      }

      if (target === 'word') {
        const docxFile = files.find((f) =>
          f.name.toLowerCase().endsWith('.docx')
        );
        if (docxFile) {
          setWordInitialFile(docxFile);
          announce(`File ${docxFile.name} siap dirapikan.`);
        }
        return;
      }

      if (target === 'pas-photo') {
        const img = files.find((f) => f.type.startsWith('image/'));
        if (img) handlePickPhotoFile(img);
        return;
      }

      if (target === 'compress') {
        handlePickCompressFile(files[0]);
        return;
      }

      if (target === 'extract') {
        handlePickExtractFile(files[0]);
        return;
      }

      if (target === 'cv') {
        void handlePickCvFile(files[0]);
        return;
      }

      if (target === 'scan' || target === 'berkas') {
        const picked = files[0];
        const latestIdx = [...messagesRef.current]
          .reverse()
          .findIndex((m) => m.role === 'tool' && m.toolId === target);
        if (latestIdx >= 0) {
          const targetMsg =
            messagesRef.current[messagesRef.current.length - 1 - latestIdx];
          if (targetMsg.role === 'tool') {
            updateToolMessage(targetMsg.id, (prev) => ({
              ...prev,
              initialFile: picked
            }));
          }
        }
        announce(`File ${picked.name} siap dipakai.`);
        return;
      }

      // Always attach files cleanly to Composer on chat screen (never auto-jump to /pdf)
      const nextAttached: AttachedFileItem[] = [];
      for (const f of files) {
        let previewUrl: string | undefined;
        let textSnippet: string | undefined;
        if (f.type.startsWith('image/') || f.type === 'application/pdf') {
          previewUrl = createTrackedObjectUrl(f);
        } else if (
          f.type.startsWith('text/') ||
          /\.(txt|md|csv)$/i.test(f.name)
        ) {
          try {
            textSnippet = (await f.text()).slice(0, 600);
          } catch {
            // ignore
          }
        }
        nextAttached.push({
          id: nextId('att'),
          file: f,
          name: f.name,
          sizeBytes: f.size,
          mimeType: f.type || 'application/octet-stream',
          previewUrl,
          textSnippet
        });
      }
      setAttachedFiles((prev) => [...prev, ...nextAttached]);
      announce(
        `${nextAttached.length} file dilampirkan. Tulis pesanmu lalu kirim.`
      );
      requestAnimationFrame(() => {
        document.getElementById('chat-input')?.focus();
      });
    },
    [
      lockedToolId,
      syncStatus,
      announce,
      appendNotice,
      handlePickPhotoFile,
      handlePickCompressFile,
      handlePickExtractFile,
      handlePickCvFile,
      lockAndOpenTool
    ]
  );

  // Web Share Target intake
  useEffect(() => {
    void (async () => {
      const shared = await consumeSharedTargetPayload();
      if (!shared) return;
      if (shared.files.length > 0) {
        await ingestFiles(shared.files, 'pdf');
        lockAndOpenTool('pdf', true);
      } else if (shared.url || shared.text) {
        setQrInitialText(shared.url || shared.text);
        lockAndOpenTool('qr', true);
      }
    })();
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global drag-and-drop listeners
  useEffect(() => {
    let dragDepth = 0;

    const hasFiles = (e: DragEvent) =>
      Boolean(
        e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')
      );

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      setIsDraggingGlobal(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        setIsDraggingGlobal(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      dragDepth = 0;
      setIsDraggingGlobal(false);
      void ingestFiles(Array.from(e.dataTransfer.files));
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [ingestFiles]);

  // Escape closes Desktop Workbench
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDesktop && workbench) {
        setWorkbench(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isDesktop, workbench]);

  const handleMovePdfPage = useCallback(
    (pageId: string, direction: 'up' | 'down') => {
      setPdfPages((prev) => {
        const idx = prev.findIndex((p) => p.id === pageId);
        if (idx < 0) return prev;
        const target = direction === 'up' ? idx - 1 : idx + 1;
        if (target < 0 || target >= prev.length) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(idx, 1);
        copy.splice(target, 0, moved);
        announce(`${moved.name} pindah ke urutan ${target + 1}.`);
        return copy;
      });
    },
    [announce]
  );

  const handleReorderPdfToIndex = useCallback(
    (pageId: string, targetIndex: number) => {
      setPdfPages((prev) => {
        const fromIdx = prev.findIndex((p) => p.id === pageId);
        if (
          fromIdx < 0 ||
          targetIndex < 0 ||
          targetIndex >= prev.length ||
          fromIdx === targetIndex
        ) {
          return prev;
        }
        const copy = [...prev];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(targetIndex, 0, moved);
        return copy;
      });
    },
    []
  );

  const handleRemovePdfPage = useCallback((pageId: string) => {
    setPdfPages((prev) => {
      const target = prev.find((p) => p.id === pageId);
      if (target?.previewUrl) revokeTrackedObjectUrl(target.previewUrl);
      return prev.filter((p) => p.id !== pageId);
    });
  }, []);

  const handleRotatePdfPage = useCallback(
    (pageId: string) => {
      setPdfPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          const nextRot = (((p.rotation || 0) + 90) % 360) as PdfRotation;
          announce(`${p.name} diputar ke ${nextRot} derajat.`);
          return { ...p, rotation: nextRot };
        })
      );
    },
    [announce]
  );

  const handleDuplicatePdfPage = useCallback(
    (pageId: string) => {
      setPdfPages((prev) => {
        const idx = prev.findIndex((p) => p.id === pageId);
        if (idx < 0) return prev;
        const src = prev[idx];
        const copy: PdfPageItem = {
          ...src,
          id: nextId('page-dup'),
          annotations: src.annotations
            ? src.annotations.map((a) => ({ ...a }))
            : undefined
        };
        const next = [...prev];
        next.splice(idx + 1, 0, copy);
        announce(`${src.name} diduplikat.`);
        return next;
      });
    },
    [announce]
  );

  const handleSavePdfAnnotations = useCallback(
    (pageId: string, annotations: PdfAnnotation[]) => {
      setPdfPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, annotations } : p))
      );
    },
    []
  );

  const handleResetSession = useCallback(() => {
    chatRequestSeqRef.current += 1;
    setIsSendingChat(false);
    messagesRef.current.forEach((m) => {
      if (m.role === 'tool' && m.result?.remoteJob) {
        void deleteRemoteFile(m.result.remoteJob.deleteUrl).catch(() => {});
      }
    });
    revokeAllTrackedObjectUrls();
    setMessages([]);
    setAttachedFiles([]);
    setPdfPages([]);
    setWordInitialFile(undefined);
    setPhotoState({ ratio: '3x4', bgColor: '#DB1514' });
    setCompressState({ level: 'seimbang', mode: 'preset', targetKb: 200 });
    setExtractState({});
    setCvUploadState({ extracting: false, extractLabel: '' });
    setCvInput({
      fullName: '',
      roleTitle: '',
      email: '',
      phone: '',
      location: '',
      linkedinOrPortfolio: '',
      rawExperienceText: '',
      rawSkillsText: '',
      targetJobDesc: ''
    });
    setQrInitialText(undefined);
    setLockedToolId(null);
    setLockedPdfSubMode('gabung');
    setWorkbench(null);
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = 0;
    }
    void syncStatus();
    announce('Halaman dibersihkan. Siap mulai pekerjaan baru.');
  }, [syncStatus, announce]);

  const handleChainAction = useCallback(
    async (action: ChainAction, sourceMsg: ToolCardMessage) => {
      const artifact = sourceMsg.result;
      if (!artifact?.primaryBlob) return;
      const file = new File([artifact.primaryBlob], artifact.fileName, {
        type: artifact.primaryBlob.type || 'application/octet-stream'
      });

      if (action.targetTool === 'compress') {
        handlePickCompressFile(file);
        if (action.presetTargetKb) {
          setCompressState((prev) => ({
            ...prev,
            mode: 'target',
            targetKb: action.presetTargetKb
          }));
        }
        lockAndOpenTool('compress', false);
        return;
      }

      if (action.targetTool === 'pdf') {
        const subMode: PdfSubMode = action.pdfSubMode || 'gabung';
        if (subMode === 'kunci') {
          lockAndOpenTool('pdf', false, 'kunci', file);
          return;
        }
        try {
          const imported = await importPdfPages([file]);
          if (subMode === 'edit') {
            setPdfPages(imported);
          } else {
            setPdfPages((prev) => [...prev, ...imported]);
          }
          lockAndOpenTool('pdf', false, subMode);
        } catch (err) {
          appendNotice(
            err instanceof Error
              ? err.message
              : 'Gagal meneruskan file ke PDF.',
            'danger'
          );
        }
        return;
      }

      lockAndOpenTool(action.targetTool, false, action.pdfSubMode, file);
    },
    [handlePickCompressFile, lockAndOpenTool, appendNotice]
  );

  const applySharedToolParams = useCallback(
    (toolId: ToolId, params?: RouteSuggestedParams) => {
      if (!params) return;
      if (toolId === 'compress') {
        setCompressState((prev) => ({
          ...prev,
          level: params.compress_level || prev.level,
          mode: params.compress_target_kb
            ? 'target'
            : params.compress_level
              ? 'preset'
              : prev.mode,
          targetKb: params.compress_target_kb || prev.targetKb
        }));
      } else if (toolId === 'pas-photo') {
        setPhotoState((prev) => ({
          ...prev,
          ratio: params.photo_ratio || prev.ratio,
          bgColor:
            params.photo_bg === 'biru'
              ? '#0090FF'
              : params.photo_bg === 'merah'
                ? '#DB1514'
                : prev.bgColor
        }));
      } else if (toolId === 'cv') {
        setCvInput((prev) => ({
          ...prev,
          fullName: params.cv_full_name || prev.fullName,
          roleTitle: params.cv_role_title || prev.roleTitle,
          rawExperienceText:
            params.cv_experience && !prev.rawExperienceText
              ? params.cv_experience
              : prev.rawExperienceText,
          rawSkillsText: params.cv_skills || prev.rawSkillsText
        }));
      }
    },
    []
  );

  const handleSubmitChat = async (rawText: string) => {
    if (isSendingChat) return;
    const trimmed = rawText.trim();
    const filesCopy = [...attachedFiles];
    setAttachedFiles([]);

    if (trimmed.startsWith('/')) {
      const parts = trimmed.split(/\s+/);
      const cmdWord = parts[0].toLowerCase();
      const argText = parts.slice(1).join(' ').trim();
      if (cmdWord === '/pdf') {
        const maybeSub = parts[1]?.toLowerCase();
        const subMode: PdfSubMode =
          maybeSub === 'edit' || maybeSub === 'kunci' || maybeSub === 'gabung'
            ? maybeSub
            : 'gabung';
        const pdfParams = argText
          ? mergePromptParamsFallback('pdf', argText)
          : undefined;
        if (filesCopy.length > 0 && subMode !== 'kunci') {
          await ingestFiles(
            filesCopy.map((f) => f.file),
            'pdf'
          );
        }
        const autoSeq = canAutoExecuteTool(
          'pdf',
          subMode,
          pdfParams,
          filesCopy.length > 0
        )
          ? ++autoRunSeqRef.current
          : undefined;
        lockAndOpenTool(
          'pdf',
          true,
          subMode,
          subMode === 'kunci' ? filesCopy[0]?.file : undefined,
          pdfParams,
          autoSeq
        );
        return;
      }
      const matched = TOOLS.find((t) => t.cmd === cmdWord);
      if (matched) {
        const firstFile = filesCopy[0]?.file;
        const slashParams = argText
          ? mergePromptParamsFallback(matched.id, argText)
          : undefined;
        applySharedToolParams(matched.id, slashParams);
        if (
          filesCopy.length > 0 &&
          matched.id !== 'scan' &&
          matched.id !== 'berkas'
        ) {
          await ingestFiles(
            filesCopy.map((f) => f.file),
            matched.id
          );
        }
        const autoSeq = canAutoExecuteTool(
          matched.id,
          undefined,
          slashParams,
          filesCopy.length > 0
        )
          ? ++autoRunSeqRef.current
          : undefined;
        lockAndOpenTool(
          matched.id,
          true,
          undefined,
          firstFile,
          slashParams,
          autoSeq
        );
        return;
      }
    }

    appendUserMessage(trimmed || 'Kirim file', filesCopy);

    if (filesCopy.length > 0 && !trimmed) {
      if (lockedToolId) {
        await ingestFiles(
          filesCopy.map((f) => f.file),
          lockedToolId
        );
        return;
      }
      const first = filesCopy[0].file;
      if (
        filesCopy.length === 1 &&
        first.name.toLowerCase().endsWith('.docx')
      ) {
        setWordInitialFile(first);
        lockAndOpenTool('word', false, undefined, first);
        return;
      }
      await ingestFiles(
        filesCopy.map((f) => f.file),
        'pdf'
      );
      lockAndOpenTool('pdf', false);
      return;
    }

    if (status.ai_global_exhausted) {
      if (lockedToolId) {
        if (filesCopy.length > 0) {
          await ingestFiles(
            filesCopy.map((f) => f.file),
            lockedToolId
          );
        }
        const localParams = mergePromptParamsFallback(lockedToolId, trimmed);
        if (localParams || filesCopy.length > 0) {
          applySharedToolParams(lockedToolId, localParams);
          const autoSeq = canAutoExecuteTool(
            lockedToolId,
            lockedPdfSubMode,
            localParams,
            filesCopy.length > 0
          )
            ? ++autoRunSeqRef.current
            : undefined;
          const activeCard = [...messagesRef.current]
            .reverse()
            .find((m): m is ToolCardMessage => m.role === 'tool' && m.toolId === lockedToolId);
          if (activeCard) {
            updateToolMessage(activeCard.id, (prev) => ({
              ...prev,
              initialFile: filesCopy[0]?.file ?? prev.initialFile,
              toolParams: { ...(prev.toolParams || {}), ...(localParams || {}) },
              autoRunSeq: autoSeq ?? prev.autoRunSeq
            }));
            return;
          }
        }
      }
      appendNotice(
        `${status.ai_message || `Kuota pemakaian global sudah habis, kembali lagi ${status.ai_retry_after || 'nanti'}`}. Ketik / buat langsung pilih alat seperti PDF, Word, atau Pas Foto ya.`,
        'warn'
      );
      return;
    }

    const reqSeq = ++chatRequestSeqRef.current;
    setIsSendingChat(true);
    announce('Mumu sedang memproses pesanmu.');

    const reqPayload = {
      mode: 'route' as const,
      message: trimmed,
      locked_tool: lockedToolId || undefined,
      has_attachment: filesCopy.length > 0,
      attachment_names: filesCopy.slice(0, 5).map((f) => f.name),
      attachment_mimes: filesCopy.slice(0, 5).map((f) => f.mimeType)
    };

    try {
      let res = await sendChat(reqPayload).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await requestTurnstileToken();
          return sendChat({
            ...reqPayload,
            turnstile_token: token
          });
        }
        throw err;
      });

      if (reqSeq !== chatRequestSeqRef.current) return;

      updateQuota(res.quota);

      const targetTool = res.suggested_tool || lockedToolId || undefined;
      if (targetTool && (res.suggested_tool || res.suggested_params || filesCopy.length > 0)) {
        if (res.reply) appendNotice(res.reply, 'info');
        const suggestedSub =
          targetTool === 'pdf'
            ? res.suggested_sub_mode || (lockedToolId === 'pdf' ? lockedPdfSubMode : 'gabung')
            : undefined;
        const firstFile = filesCopy[0]?.file;
        const mergedParams = mergePromptParamsFallback(
          targetTool,
          trimmed,
          res.suggested_params
        );
        applySharedToolParams(targetTool, mergedParams);

        if (
          filesCopy.length > 0 &&
          targetTool !== 'scan' &&
          targetTool !== 'berkas' &&
          !(targetTool === 'pdf' && suggestedSub === 'kunci')
        ) {
          await ingestFiles(
            filesCopy.map((f) => f.file),
            targetTool
          );
        }

        const existingCard =
          lockedToolId === targetTool
            ? [...messagesRef.current]
                .reverse()
                .find(
                  (m): m is ToolCardMessage =>
                    m.role === 'tool' && m.toolId === targetTool
                )
            : undefined;

        const autoSeq = canAutoExecuteTool(
          targetTool,
          suggestedSub,
          mergedParams,
          filesCopy.length > 0,
          {
            hasExistingPdfPages: targetTool === 'pdf' && pdfPages.length > 0,
            hasExistingWordFile: targetTool === 'word' && Boolean(wordInitialFile),
            hasExistingPhotoFile: targetTool === 'pas-photo' && Boolean(photoState.file),
            hasExistingCompressFile: targetTool === 'compress' && Boolean(compressState.file),
            hasExistingExtractFile: targetTool === 'extract' && Boolean(extractState.file),
            hasExistingCvText: targetTool === 'cv' && Boolean(cvInput.existingCvText?.trim())
          }
        )
          ? ++autoRunSeqRef.current
          : undefined;

        if (existingCard && mergedParams) {
          if (suggestedSub) setLockedPdfSubMode(suggestedSub);
          updateToolMessage(existingCard.id, (prev) => ({
            ...prev,
            pdfSubMode: suggestedSub ?? prev.pdfSubMode,
            initialFile: firstFile ?? prev.initialFile,
            toolParams: { ...(prev.toolParams || {}), ...mergedParams },
            autoRunSeq: autoSeq ?? prev.autoRunSeq
          }));
        } else {
          lockAndOpenTool(
            targetTool,
            false,
            suggestedSub,
            firstFile,
            mergedParams,
            autoSeq
          );
        }
      } else {
        appendNotice(
          res.reply ||
            'Aku bisa bantu olah PDF (/pdf), rapikan foto dokumen (/scan), rapikan Word (/word), paket berkas (/berkas), bikin CV (/cv), bikin surat (/surat), pas foto (/pas-photo), kecilin file (/compress), salin teks/tabel (/extract), atau bikin QR (/qr).',
          'info'
        );
      }
    } catch (err) {
      if (reqSeq !== chatRequestSeqRef.current) return;
      if (err instanceof ApiError) {
        if (err.code === 'AI_GLOBAL_QUOTA_EXHAUSTED') {
          markAiExhausted(err.message, err.retryAfter);
        } else if (err.code === 'VPN_OR_TOR_BLOCKED') {
          markVpnBlocked(err.message);
          appendNotice(err.message, 'danger');
          return;
        }
      }
      if (lockedToolId) {
        const localParams = mergePromptParamsFallback(lockedToolId, trimmed);
        if (localParams || filesCopy.length > 0) {
          applySharedToolParams(lockedToolId, localParams);
          const autoSeq = canAutoExecuteTool(
            lockedToolId,
            lockedPdfSubMode,
            localParams,
            filesCopy.length > 0
          )
            ? ++autoRunSeqRef.current
            : undefined;
          const activeCard = [...messagesRef.current]
            .reverse()
            .find((m): m is ToolCardMessage => m.role === 'tool' && m.toolId === lockedToolId);
          if (activeCard) {
            updateToolMessage(activeCard.id, (prev) => ({
              ...prev,
              initialFile: filesCopy[0]?.file ?? prev.initialFile,
              toolParams: { ...(prev.toolParams || {}), ...(localParams || {}) },
              autoRunSeq: autoSeq ?? prev.autoRunSeq
            }));
            return;
          }
        }
      }
      appendNotice(
        err instanceof Error
          ? err.message
          : 'Maaf, pesan belum bisa diproses. Kamu bisa langsung ketik / untuk pilih alat.',
        'warn'
      );
    } finally {
      if (reqSeq === chatRequestSeqRef.current) {
        setIsSendingChat(false);
      }
    }
  };

  const openToolWithAttachedFiles = useCallback(
    async (toolId: ToolId, spawnUserLine = true, pdfSubMode?: PdfSubMode) => {
      if (attachedFiles.length > 0) {
        const filesCopy = [...attachedFiles];
        setAttachedFiles([]);
        const firstFile = filesCopy[0].file;
        const resolvedSub: PdfSubMode | undefined =
          toolId === 'pdf' ? pdfSubMode || 'gabung' : undefined;
        if (
          toolId !== 'scan' &&
          toolId !== 'berkas' &&
          !(toolId === 'pdf' && resolvedSub === 'kunci')
        ) {
          await ingestFiles(
            filesCopy.map((f) => f.file),
            toolId
          );
        }
        lockAndOpenTool(toolId, spawnUserLine, resolvedSub, firstFile);
        return;
      }
      lockAndOpenTool(toolId, spawnUserLine, pdfSubMode);
    },
    [attachedFiles, ingestFiles, lockAndOpenTool]
  );

  const activeEmptyReaction: MumuReactionOverride | null = useMemo(() => {
    if (isDraggingGlobal) {
      return {
        mood: 'antusias',
        speech: 'Lepas file-nya di sini ya, langsung muncul pratinjaunya!',
        tilt: ''
      };
    }
    return composerReaction;
  }, [isDraggingGlobal, composerReaction]);

  const activeWorkbenchMsg = useMemo(() => {
    if (!workbench) return undefined;
    return messages.find(
      (m): m is ToolCardMessage => m.id === workbench.msgId && m.role === 'tool'
    );
  }, [workbench, messages]);

  const panelOpenOnDesktop = Boolean(workbench && isDesktop);

  return (
    <>
      <a
        href="#main-workspace"
        className="visually-hidden"
        style={{
          position: 'fixed',
          top: 8,
          left: 8,
          zIndex: 100,
          background: 'var(--accent)',
          color: 'var(--accent-ink)',
          padding: '10px 14px',
          borderRadius: 8,
          fontWeight: 600
        }}
      >
        Lompat ke ruang kerja utama
      </a>

      <div id="live-polite" className="visually-hidden" aria-live="polite" aria-atomic="true">
        {politeLive}
      </div>
      <div id="live-assertive" className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {assertiveLive}
      </div>

      <div
        id="drop-overlay"
        className="drop-overlay"
        hidden={!isDraggingGlobal}
        aria-hidden={!isDraggingGlobal}
      >
        <div
          className="tool-card flex flex-col items-center gap-2 text-center px-6 py-5"
          style={{
            boxShadow: 'var(--shadow-float)',
            borderColor: 'var(--accent)'
          }}
        >
          <MumuMascot mood="antusias" size={64} />
          <span className="font-bold text-base">Lepas file di sini</span>
          <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Pratinjau gambar atau dokumen langsung muncul otomatis.
          </span>
        </div>
      </div>

      <div
        id="app-shell"
        className="app-shell"
        data-panel-open={panelOpenOnDesktop ? 'true' : 'false'}
      >
        <Header
          status={status}
          theme={theme}
          onResetSession={handleResetSession}
          onToggleTheme={() =>
            setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
          }
        />

        <main
          id="main-workspace"
          className="workspace-grid"
          data-panel-open={panelOpenOnDesktop ? 'true' : 'false'}
        >
          <div className="chat-column">
            <GlobalGuardBanner status={status} />

            <div id="chat-scroll" ref={chatScrollRef} className="chat-scroll">
              <div id="chat-stream" className="chat-inner">
                {messages.length === 0 ? (
                  <EmptyState
                    status={status}
                    reactionOverride={activeEmptyReaction}
                    onSelectTool={(toolId) => {
                      void openToolWithAttachedFiles(toolId, true);
                    }}
                    onAnnounce={(txt) => announce(txt)}
                  />
                ) : (
                  messages.map((msg) => {
                    if (msg.role === 'user') {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div
                            className="max-w-[85%] rounded-[14px] px-4 py-2.5 text-[0.9375rem] leading-relaxed"
                            style={{
                              background: 'var(--bg-muted)',
                              color: 'var(--ink-primary)'
                            }}
                          >
                            <div>{msg.text}</div>
                            {msg.files.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-2">
                                {msg.files.map((f, idx) => (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-2 text-xs font-mono-tabular p-1.5 pr-2.5 rounded-[8px]"
                                    style={{
                                      background: 'var(--bg-surface)',
                                      border: '1px solid var(--border-subtle)'
                                    }}
                                  >
                                    {f.previewUrl &&
                                    f.mimeType.startsWith('image/') ? (
                                      <img
                                        src={f.previewUrl}
                                        alt={`Lampiran ${f.name}`}
                                        width={28}
                                        height={28}
                                        className="w-7 h-7 rounded-[5px] object-cover shrink-0"
                                      />
                                    ) : (
                                      <span
                                        className="w-7 h-7 rounded-[5px] flex items-center justify-center shrink-0 text-[0.65rem] font-bold"
                                        style={{
                                          background: 'var(--accent-soft)',
                                          color: 'var(--accent)'
                                        }}
                                      >
                                        FILE
                                      </span>
                                    )}
                                    <span className="truncate max-w-[140px]">
                                      {f.name}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    if (msg.role === 'notice') {
                      return (
                        <div
                          key={msg.id}
                          className={`status-banner ${msg.tone} items-center`}
                        >
                          <div className="shrink-0">
                            <MumuMascot
                              mood={msg.tone === 'info' ? 'ramah' : 'maaf'}
                              size={38}
                            />
                          </div>
                          <div>{msg.text}</div>
                        </div>
                      );
                    }

                    switch (msg.toolId) {
                      case 'pdf':
                        return (
                          <PdfToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            pages={pdfPages}
                            onMovePage={handleMovePdfPage}
                            onReorderToIndex={handleReorderPdfToIndex}
                            onRotatePage={handleRotatePdfPage}
                            onDuplicatePage={handleDuplicatePdfPage}
                            onSavePageAnnotations={handleSavePdfAnnotations}
                            onRemovePage={handleRemovePdfPage}
                            onAppendPages={(newPages) =>
                              setPdfPages((prev) => [...prev, ...newPages])
                            }
                            onUpdateMessage={updateToolMessage}
                            onSubModeChange={setLockedPdfSubMode}
                            onSyncStatus={syncStatus}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onChainAction={(act, src) =>
                              void handleChainAction(act, src)
                            }
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'scan':
                        return (
                          <ScanToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            initialFile={msg.initialFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onDeleteResult={handleDeleteResult}
                            onChainAction={(act, src) =>
                              void handleChainAction(act, src)
                            }
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'word':
                        return (
                          <WordToolCard
                            key={msg.id}
                            msg={msg}
                            initialFile={wordInitialFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'berkas':
                        return (
                          <BerkasToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            initialFile={msg.initialFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onDeleteResult={handleDeleteResult}
                            onChainAction={(act, src) =>
                              void handleChainAction(act, src)
                            }
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'cv':
                        return (
                          <CvToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            cvInput={cvInput}
                            cvUploadState={cvUploadState}
                            onChangeCvInput={setCvInput}
                            onPickCvFile={(f) => {
                              void handlePickCvFile(f);
                            }}
                            onClearCvFile={handleClearCvFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onAiExhausted={markAiExhausted}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'surat':
                        return (
                          <SuratToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onAiExhausted={markAiExhausted}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onDeleteResult={handleDeleteResult}
                            onChainAction={(act, src) =>
                              void handleChainAction(act, src)
                            }
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'pas-photo':
                        return (
                          <PasPhotoToolCard
                            key={msg.id}
                            msg={msg}
                            photoState={photoState}
                            onChangePhotoState={setPhotoState}
                            onPickPhotoFile={handlePickPhotoFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'compress':
                        return (
                          <CompressToolCard
                            key={msg.id}
                            msg={msg}
                            compressState={compressState}
                            onChangeCompressState={setCompressState}
                            onPickCompressFile={handlePickCompressFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'extract':
                        return (
                          <ExtractToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            extractState={extractState}
                            onPickExtractFile={handlePickExtractFile}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onAiExhausted={markAiExhausted}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onOpenWorkbench={setWorkbench}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                      case 'qr':
                        return (
                          <QrToolCard
                            key={msg.id}
                            msg={msg}
                            status={status}
                            initialText={qrInitialText}
                            onUpdateMessage={updateToolMessage}
                            onQuotaUpdated={updateQuota}
                            onVpnBlocked={markVpnBlocked}
                            onRequestTurnstile={requestTurnstileToken}
                            onDeleteResult={handleDeleteResult}
                            onAnnounce={(txt) => announce(txt)}
                          />
                        );
                    }
                  })
                )}
                {messages.length > 0 && isSendingChat && (
                  <div
                    id="chat-loading-bubble"
                    className="chat-loading-bubble"
                    role="status"
                    aria-live="polite"
                    aria-busy="true"
                  >
                    <div className="shrink-0">
                      <MumuMascot mood="fokus" size={38} className="mumu-working" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 font-medium text-[0.9375rem] leading-snug">
                        <span>Mumu lagi mikir sebentar</span>
                        <span className="chat-loading-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                      </div>
                      <p
                        className="mt-0.5 text-xs"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        Tunggu beberapa detik ya, lagi carikan bantuan yang pas.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <Composer
              status={status}
              lockedToolId={lockedToolId}
              lockedPdfSubMode={lockedPdfSubMode}
              hasMessages={messages.length > 0}
              attachedFiles={attachedFiles}
              isSending={isSendingChat}
              onResetSession={handleResetSession}
              onOpenPrivacy={() => {
                void syncStatus();
                setQuotaDialogOpen(true);
              }}
              onSelectSlashTool={(toolId, pdfSubMode) => {
                void openToolWithAttachedFiles(toolId, true, pdfSubMode);
              }}
              onPickFiles={(files) => {
                void ingestFiles(files, 'chat');
              }}
              onRemoveAttachedFile={(id) => {
                setAttachedFiles((prev) => {
                  const target = prev.find((f) => f.id === id);
                  if (target?.previewUrl) revokeTrackedObjectUrl(target.previewUrl);
                  return prev.filter((f) => f.id !== id);
                });
              }}
              onSubmitMessage={(txt) => {
                void handleSubmitChat(txt);
              }}
              onFocusStateChange={(focused, isSlashTyping) => {
                if (!focused) {
                  document.documentElement.style.setProperty('--eye-y', '0px');
                  setComposerReaction(null);
                  return;
                }
                document.documentElement.style.setProperty('--eye-x', '0px');
                document.documentElement.style.setProperty('--eye-y', '2.4px');
                setComposerReaction({
                  mood: isSlashTyping ? 'antusias' : 'penasaran',
                  speech: isSlashTyping
                    ? 'Nah, tinggal pilih alat yang kamu butuhin!'
                    : 'Tulis aja mau bikin apa, atau ketik / buat pilih cepat!',
                  tilt: 'down'
                });
              }}
            />
          </div>

          <WorkbenchPanel
            workbench={workbench}
            isDesktop={isDesktop}
            pdfPages={pdfPages}
            cvInput={cvInput}
            activeMsg={activeWorkbenchMsg}
            photoState={photoState}
            onMovePdfPage={handleMovePdfPage}
            onReorderPdfIndex={handleReorderPdfToIndex}
            onRotatePdfPage={handleRotatePdfPage}
            onDuplicatePdfPage={handleDuplicatePdfPage}
            onRemovePdfPage={handleRemovePdfPage}
            onOpenWorkbench={setWorkbench}
            onClose={() => setWorkbench(null)}
          />
        </main>
      </div>

      <QuotaDialog
        open={quotaDialogOpen}
        onClose={() => setQuotaDialogOpen(false)}
      />

      <TurnstileDialog
        open={turnstileOpen}
        siteKey={status.turnstile_site_key || ''}
        theme={theme}
        onVerified={(token) => {
          setTurnstileOpen(false);
          turnstileResolverRef.current?.(token);
          turnstileResolverRef.current = null;
        }}
        onCancel={() => {
          setTurnstileOpen(false);
          turnstileResolverRef.current?.(undefined);
          turnstileResolverRef.current = null;
        }}
      />
    </>
  );
}
export default App;
