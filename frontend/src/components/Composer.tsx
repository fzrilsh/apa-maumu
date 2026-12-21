import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AttachedFileItem } from '../types/app';
import type { AppStatusResponse, PdfSubMode, ToolId } from '../types/tools';
import {
  PDF_SUB_COMMANDS,
  TOOLS,
  getToolBlockReason,
  getToolById
} from '../lib/toolRegistry';
import { ToolIcon } from './ToolIcon';

interface SlashMenuEntry {
  key: string;
  toolId: ToolId;
  pdfSubMode?: PdfSubMode;
  cmd: string;
  name: string;
  menuDesc: string;
  reason: string | null;
}

interface ComposerProps {
  status: AppStatusResponse;
  lockedToolId: ToolId | null;
  lockedPdfSubMode?: PdfSubMode;
  hasMessages: boolean;
  attachedFiles: AttachedFileItem[];
  isSending?: boolean;
  onResetSession: () => void;
  onOpenPrivacy: () => void;
  onSelectSlashTool: (toolId: ToolId, pdfSubMode?: PdfSubMode) => void;
  onPickFiles: (files: File[]) => void;
  onRemoveAttachedFile: (id: string) => void;
  onSubmitMessage: (text: string) => void;
  onFocusStateChange: (focused: boolean, isSlashTyping: boolean) => void;
}

export function Composer({
  status,
  lockedToolId,
  lockedPdfSubMode = 'gabung',
  hasMessages,
  attachedFiles,
  isSending = false,
  onResetSession,
  onOpenPrivacy,
  onSelectSlashTool,
  onPickFiles,
  onRemoveAttachedFile,
  onSubmitMessage,
  onFocusStateChange
}: ComposerProps) {
  const [inputValue, setInputValue] = useState('');
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const trimmedLeft = inputValue.trimStart();
  const isPdfSubQuery = /^\/pdf(?:\s+[a-z-]*)?$/i.test(trimmedLeft);
  const isTopLevelSlash =
    trimmedLeft.startsWith('/') && !trimmedLeft.includes(' ');
  const slashQuery = trimmedLeft.toLowerCase();

  const pdfTool = getToolById('pdf');
  const pdfReason = getToolBlockReason(pdfTool, status);

  const filteredEntries: SlashMenuEntry[] = slashOpen
    ? isPdfSubQuery
      ? PDF_SUB_COMMANDS.filter(
          (sub) =>
            slashQuery === '/pdf' ||
            slashQuery === '/pdf ' ||
            sub.cmd.toLowerCase().includes(slashQuery) ||
            sub.name.toLowerCase().includes(slashQuery)
        ).map((sub) => ({
          key: `pdf-${sub.subMode}`,
          toolId: 'pdf' as const,
          pdfSubMode: sub.subMode,
          cmd: sub.cmd,
          name: sub.name,
          menuDesc: sub.menuDesc,
          reason: pdfReason
        }))
      : TOOLS.filter(
          (t) =>
            !slashQuery ||
            !isTopLevelSlash ||
            t.cmd.toLowerCase().includes(slashQuery) ||
            t.name.toLowerCase().includes(slashQuery) ||
            t.shortDesc.toLowerCase().includes(slashQuery)
        ).map((t) => ({
          key: t.id,
          toolId: t.id,
          cmd: t.cmd,
          name: t.name,
          menuDesc: t.menuDesc,
          reason: getToolBlockReason(t, status)
        }))
    : [];

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (
        slashOpen &&
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setSlashOpen(false);
      }
    };
    const onDocKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && slashOpen) {
        setSlashOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKey);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKey);
    };
  }, [slashOpen]);

  const resizeTextarea = (el: HTMLTextAreaElement) => {
    el.style.height = '44px';
    el.style.height = `${Math.max(44, Math.min(el.scrollHeight, 136))}px`;
  };

  const resetTextarea = () => {
    setInputValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '44px';
    }
  };

  const vpnBlocked = status.vpn_blocked;

  let placeholder = 'Ketik / atau pesan';
  if (vpnBlocked) placeholder = 'Matikan VPN...';
  else if (isSending) placeholder = 'Tunggu sebentar ya...';
  else if (status.ai_global_exhausted && !lockedToolId)
    placeholder = 'Ketik / pilih alat';
  else if (lockedToolId) placeholder = 'Tulis catatan...';

  const lockedTool = lockedToolId ? getToolById(lockedToolId) : null;
  const lockedSubMeta =
    lockedTool?.id === 'pdf'
      ? PDF_SUB_COMMANDS.find((s) => s.subMode === lockedPdfSubMode)
      : undefined;

  const handleChooseSlashTool = (toolId: ToolId, pdfSubMode?: PdfSubMode) => {
    setSlashOpen(false);
    resetTextarea();
    onSelectSlashTool(toolId, pdfSubMode);
  };

  const handleSubmit = () => {
    if (isSending) return;
    const trimmed = inputValue.trim();
    if (!trimmed && attachedFiles.length === 0) return;
    setSlashOpen(false);
    resetTextarea();
    onSubmitMessage(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashOpen && filteredEntries.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashActiveIdx((prev) => (prev + 1) % filteredEntries.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashActiveIdx(
          (prev) => (prev - 1 + filteredEntries.length) % filteredEntries.length
        );
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashOpen(false);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        const chosen = filteredEntries[slashActiveIdx] || filteredEntries[0];
        if (chosen && !chosen.reason) {
          handleChooseSlashTool(chosen.toolId, chosen.pdfSubMode);
        }
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      handleSubmit();
    }
  };

  return (
    <div className="composer-dock">
      <div className="composer-box" ref={containerRef}>
        {slashOpen && filteredEntries.length > 0 && (
          <div
            id="slash-menu"
            className="slash-menu"
            role="listbox"
            aria-label="Pilih alat"
          >
            <div className="flex items-center justify-between px-2.5 py-1.5 mb-1">
              <span
                className="text-xs font-semibold"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {isPdfSubQuery
                  ? 'Pilih mode Olah & Edit PDF'
                  : 'Pilih alat yang kamu butuhin'}
              </span>
              <span
                className="text-xs font-mono-tabular"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Esc tutup
              </span>
            </div>
            <div id="slash-menu-list" className="flex flex-col gap-0.5">
              {filteredEntries.map((entry, idx) => (
                <button
                  key={entry.key}
                  type="button"
                  role="option"
                  aria-selected={idx === slashActiveIdx}
                  data-tool-id={entry.toolId}
                  data-pdf-submode={entry.pdfSubMode}
                  data-active={idx === slashActiveIdx}
                  disabled={Boolean(entry.reason)}
                  onClick={() =>
                    handleChooseSlashTool(entry.toolId, entry.pdfSubMode)
                  }
                  className="slash-item"
                >
                  <span
                    className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)'
                    }}
                  >
                    <ToolIcon toolId={entry.toolId} size={18} />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-sm truncate">
                      {entry.name}
                    </span>
                    <span
                      className="block text-xs truncate mt-0.5"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      {entry.menuDesc}
                    </span>
                  </span>
                  {entry.reason ? (
                    <span
                      className="text-[0.7rem] font-medium px-2 py-0.5 rounded-[6px]"
                      style={{
                        background: 'var(--danger-bg)',
                        color: 'var(--danger-fg)'
                      }}
                    >
                      {entry.reason}
                    </span>
                  ) : (
                    <span
                      className="font-mono-tabular text-xs font-medium whitespace-nowrap"
                      style={{ color: 'var(--accent)' }}
                    >
                      {entry.cmd}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        <form
          id="chat-form"
          className="composer-surface"
          aria-busy={isSending || undefined}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
        >
          {(lockedTool || hasMessages) && (
            <div
              id="locked-tool-bar"
              className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b px-1"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {lockedTool ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    id="locked-tool-cmd"
                    className="font-mono-tabular text-xs font-semibold px-2 py-0.5 rounded-[6px] whitespace-nowrap"
                    style={{
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)'
                    }}
                  >
                    {lockedSubMeta ? lockedSubMeta.cmd : lockedTool.cmd}
                  </span>
                  <span
                    id="locked-tool-desc"
                    className="text-xs font-medium truncate"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    {lockedSubMeta ? lockedSubMeta.name : lockedTool.name}
                  </span>
                </div>
              ) : (
                <span
                  className="text-xs font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Obrolan aktif
                </span>
              )}
              <button
                type="button"
                id="new-session-btn"
                onClick={onResetSession}
                className="btn-icon shrink-0"
                style={{ background: 'var(--bg-muted)' }}
                aria-label="Mulai ulang dan bersihkan obrolan"
                title="Mulai ulang"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
              </button>
            </div>
          )}

          {attachedFiles.length > 0 && (
            <div id="attached-files-bar" className="flex flex-wrap gap-1.5 pb-2 px-1">
              {attachedFiles.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1.5 text-xs p-1 pr-1.5 rounded-[8px]"
                  style={{ background: 'var(--bg-muted)' }}
                >
                  {f.previewUrl && f.mimeType.startsWith('image/') ? (
                    <img
                      src={f.previewUrl}
                      alt={`Pratinjau ${f.name}`}
                      width={24}
                      height={24}
                      className="w-6 h-6 rounded-[5px] object-cover shrink-0"
                    />
                  ) : (
                    <span
                      className="w-6 h-6 rounded-[5px] flex items-center justify-center shrink-0 text-[0.6rem] font-mono-tabular font-bold"
                      style={{
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)'
                      }}
                    >
                      F
                    </span>
                  )}
                  <span className="max-w-[140px] truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachedFile(f.id)}
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center font-bold rounded -my-1 -mr-1"
                    aria-label={`Hapus ${f.name}`}
                  >
                    &times;
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="composer-row">
            <input
              ref={fileInputRef}
              id="file-picker-input"
              type="file"
              multiple
              accept={lockedTool?.acceptFiles || undefined}
              className="visually-hidden"
              aria-label="Pilih file dari perangkat"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) onPickFiles(picked);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              id="attach-file-btn"
              disabled={vpnBlocked}
              onClick={() => fileInputRef.current?.click()}
              className="btn-icon shrink-0"
              aria-label="Lampirkan foto atau dokumen"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>

            <button
              type="button"
              id="slash-trigger-btn"
              disabled={vpnBlocked}
              onClick={() => {
                setSlashActiveIdx(0);
                setSlashOpen((prev) => !prev);
              }}
              className="btn-icon shrink-0 font-mono-tabular font-bold text-[1.05rem]"
              style={{ color: 'var(--accent)' }}
              aria-label="Buka daftar alat"
              aria-expanded={slashOpen}
              aria-controls="slash-menu"
            >
              /
            </button>

            <div className="flex-1 min-w-0 flex items-center">
              <label htmlFor="chat-input" className="visually-hidden">
                Ketik perintah atau pesanmu di sini
              </label>
              <textarea
                ref={textareaRef}
                id="chat-input"
                rows={1}
                disabled={vpnBlocked}
                value={inputValue}
                placeholder={placeholder}
                className="chat-textarea"
                onFocus={() =>
                  onFocusStateChange(
                    true,
                    inputValue.trimStart().startsWith('/')
                  )
                }
                onBlur={() => onFocusStateChange(false, false)}
                onChange={(e) => {
                  const val = e.target.value;
                  setInputValue(val);
                  resizeTextarea(e.target);
                  const tLeft = val.trimStart();
                  const isSlash =
                    (tLeft.startsWith('/') && !tLeft.includes(' ')) ||
                    /^\/pdf(?:\s+[a-z-]*)?$/i.test(tLeft);
                  if (isSlash) {
                    setSlashActiveIdx(0);
                    setSlashOpen(true);
                  } else if (slashOpen) {
                    setSlashOpen(false);
                  }
                  onFocusStateChange(true, isSlash);
                }}
                onKeyDown={handleKeyDown}
              />
            </div>

            <button
              type="submit"
              id="send-btn"
              disabled={vpnBlocked || isSending}
              data-loading={isSending ? 'true' : undefined}
              className="btn-primary shrink-0 !px-3.5"
              aria-label={isSending ? 'Sedang mengirim pesan' : 'Kirim'}
            >
              {isSending ? (
                <>
                  <span className="btn-spinner" aria-hidden="true" />
                  <span className="hidden sm:inline">Mengirim...</span>
                </>
              ) : (
                <>
                  <span className="hidden sm:inline">Kirim</span>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </>
              )}
            </button>
          </div>
        </form>

        <p
          className="mt-2 text-center text-xs leading-relaxed"
          style={{ color: 'var(--ink-secondary)' }}
        >
          Gratis tanpa login. File terhapus otomatis dalam{' '}
          <span className="font-mono-tabular font-medium">1 menit</span> ·{' '}
          <button
            type="button"
            id="privacy-open-btn"
            onClick={onOpenPrivacy}
            aria-haspopup="dialog"
            className="underline underline-offset-2 font-medium cursor-pointer hover:opacity-80 transition-opacity"
            style={{ color: 'var(--ink-primary)' }}
          >
            Status &amp; Privacy
          </button>
        </p>
      </div>
    </div>
  );
}
