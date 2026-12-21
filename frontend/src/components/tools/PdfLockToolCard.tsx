import { useEffect, useRef, useState } from 'react';
import type {
  AppStatusResponse,
  PdfProtectAction,
  QuotaSnapshot
} from '../../types/tools';
import type { ChainAction, ToolCardMessage } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { protectOrUnlockPdf } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

export interface PdfLockToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  initialFile?: File;
  embedded?: boolean;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onDeleteResult: (msgId: string) => void;
  onChainAction?: (action: ChainAction, msg: ToolCardMessage) => void;
  onAnnounce: (text: string) => void;
}

const UNLOCK_CHAIN_ACTIONS: ChainAction[] = [
  { label: 'Edit & Tanda Tangan', targetTool: 'pdf', pdfSubMode: 'edit' },
  { label: 'Kecilkan Ukuran', targetTool: 'compress' }
];

function EyeIcon({ open }: { open: boolean }) {
  if (open) {
    return (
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
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    );
  }
  return (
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
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function PdfLockToolCard({
  msg,
  status,
  initialFile,
  embedded = false,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onDeleteResult,
  onChainAction,
  onAnnounce
}: PdfLockToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveInitialFile = initialFile ?? msg.initialFile;
  const [action, setAction] = useState<PdfProtectAction>('unlock');
  const [file, setFile] = useState<File | undefined>(() => {
    if (!effectiveInitialFile) return undefined;
    const isPdf =
      effectiveInitialFile.type === 'application/pdf' ||
      /\.pdf$/i.test(effectiveInitialFile.name);
    return isPdf ? effectiveInitialFile : undefined;
  });
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!effectiveInitialFile) return;
    const isPdf =
      effectiveInitialFile.type === 'application/pdf' ||
      /\.pdf$/i.test(effectiveInitialFile.name);
    if (isPdf) {
      setFile(effectiveInitialFile);
      setLocalError(null);
    }
  }, [effectiveInitialFile]);

  const handlePickFile = (picked: File) => {
    const isPdf =
      picked.type === 'application/pdf' || /\.pdf$/i.test(picked.name);
    if (!isPdf) {
      setLocalError('Pilih file berformat PDF terlebih dahulu ya.');
      return;
    }
    setLocalError(null);
    setFile(picked);
  };

  const handleSubmit = async () => {
    if (!file) {
      setLocalError('Pilih file PDF terlebih dahulu ya.');
      return;
    }
    if (!password) {
      setLocalError('Masukkan kata sandi PDF terlebih dahulu ya.');
      return;
    }
    if (action === 'lock' && password !== confirmPassword) {
      setLocalError('Kata sandi dan konfirmasi kata sandi belum sama.');
      return;
    }
    setLocalError(null);

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel:
        action === 'lock'
          ? 'Lagi mengunci PDF dengan kata sandi...'
          : 'Lagi membuka kunci kata sandi PDF...',
      errorMessage: undefined
    }));

    try {
      let token: string | undefined;
      const authRes = await authorizeQuota({
        tool: 'pdf',
        size_bytes: file.size
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'pdf',
            size_bytes: file.size,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      let res;
      try {
        res = await protectOrUnlockPdf(file, action, password, token);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          res = await protectOrUnlockPdf(file, action, password, token);
        } else {
          throw err;
        }
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta:
            action === 'lock'
              ? `PDF berhasil dikunci kata sandi (${formatBytesCompact(res.sizeBytes)})`
              : res.usedFallback
                ? `Kata sandi dibuka di browser (${formatBytesCompact(res.sizeBytes)})`
                : `Kata sandi PDF berhasil dibuka (${formatBytesCompact(res.sizeBytes)})`,
          primaryBlob: res.blob,
          primaryLabel: 'PDF',
          chainActions: action === 'unlock' ? UNLOCK_CHAIN_ACTIONS : undefined,
          ttlSeconds: res.remoteJob?.ttlSeconds ?? 60,
          remoteJob: res.remoteJob
            ? {
                jobId: res.remoteJob.jobId,
                deleteUrl: res.remoteJob.deleteUrl
              }
            : undefined
        }
      }));
      onAnnounce(
        action === 'lock'
          ? `Berhasil! ${res.fileName} sudah dikunci.`
          : `Berhasil! ${res.fileName} sudah dibuka.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VPN_OR_TOR_BLOCKED') {
        onVpnBlocked(err.message);
      }
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Gagal memproses kata sandi PDF.'
      }));
    }
  };

  const innerContent = (
    <>
      {!embedded && (
        <div
          className="pb-3 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2>Buka &amp; Kunci Password PDF</h2>
          <p className="tool-card-subtitle">
            Buka PDF yang terkunci kata sandi (seperti mutasi bank atau slip
            gaji), atau pasang kata sandi sebelum dikirim.
          </p>
        </div>
      )}

      <div
        className={`${embedded ? 'mt-1' : 'mt-3'} grid grid-cols-2 gap-2`}
        role="tablist"
        aria-label="Pilih tindakan kata sandi PDF"
      >
        <button
          type="button"
          role="tab"
          aria-selected={action === 'unlock'}
          aria-pressed={action === 'unlock'}
          className="preset-btn text-center !py-2 font-semibold text-sm"
          onClick={() => {
            setAction('unlock');
            setLocalError(null);
          }}
        >
          Buka Password
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={action === 'lock'}
          aria-pressed={action === 'lock'}
          className="preset-btn text-center !py-2 font-semibold text-sm"
          onClick={() => {
            setAction('lock');
            setLocalError(null);
          }}
        >
          Pasang Password
        </button>
      </div>

      <div
        className="mt-3 p-3 rounded-[10px] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3"
        style={{ background: 'var(--bg-muted)' }}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className="w-12 h-14 rounded-[8px] overflow-hidden border shrink-0"
            style={{ borderColor: 'var(--border-control)' }}
          >
            <FileThumbnailInner
              file={{
                name: file?.name || 'dokumen.pdf',
                sizeBytes: file?.size || 0,
                mimeType: file ? 'application/pdf' : '',
                sampleKind: 'doc'
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold truncate">
              {file ? file.name : 'Belum ada file PDF dipilih'}
            </div>
            <div
              className="text-xs font-mono-tabular mt-0.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {file
                ? formatBytesCompact(file.size)
                : 'Pilih dokumen PDF (maks 25 MB)'}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm w-full sm:w-auto sm:shrink-0"
          onClick={() => fileInputRef.current?.click()}
        >
          {file ? 'Ganti PDF' : 'Pilih PDF'}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        aria-label="Pilih file PDF"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) handlePickFile(picked);
          e.target.value = '';
        }}
      />

      <div className="mt-3 space-y-3">
        <div>
          <label htmlFor={`pdf-pw-${msg.id}`} className="field-label">
            Kata Sandi PDF
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id={`pdf-pw-${msg.id}`}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                action === 'unlock'
                  ? 'Masukkan kata sandi pembuka PDF'
                  : 'Buat kata sandi baru untuk PDF ini'
              }
              autoComplete="off"
              className="field-input flex-1"
            />
            <button
              type="button"
              className="btn-icon shrink-0 border"
              style={{
                borderColor: 'var(--border-control)',
                background: 'var(--bg-surface)'
              }}
              aria-label={
                showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'
              }
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              <EyeIcon open={showPassword} />
            </button>
          </div>
          <p
            className="text-xs mt-1"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Kata sandi tidak pernah disimpan.
          </p>
        </div>

        {action === 'lock' && (
          <div>
            <label htmlFor={`pdf-pw-confirm-${msg.id}`} className="field-label">
              Ulangi Kata Sandi
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id={`pdf-pw-confirm-${msg.id}`}
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ketik ulang kata sandi yang sama"
                autoComplete="off"
                className="field-input flex-1"
              />
              <button
                type="button"
                className="btn-icon shrink-0 border"
                style={{
                  borderColor: 'var(--border-control)',
                  background: 'var(--bg-surface)'
                }}
                aria-label={
                  showConfirmPassword
                    ? 'Sembunyikan konfirmasi kata sandi'
                    : 'Tampilkan konfirmasi kata sandi'
                }
                aria-pressed={showConfirmPassword}
                onClick={() => setShowConfirmPassword((v) => !v)}
              >
                <EyeIcon open={showConfirmPassword} />
              </button>
            </div>
          </div>
        )}
      </div>

      {localError && (
        <p
          className="mt-2 text-xs font-medium px-3 py-2 rounded-[8px]"
          style={{ background: 'var(--danger-bg)', color: 'var(--danger-fg)' }}
          role="alert"
        >
          {localError}
        </p>
      )}

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading' || status.vpn_blocked}
          onClick={handleSubmit}
        >
          {action === 'unlock' ? 'Buka Kunci PDF' : 'Kunci PDF'}
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleSubmit}
        onChainAction={onChainAction}
        onAnnounce={onAnnounce}
      />
    </>
  );

  if (embedded) {
    return <div className="space-y-1">{innerContent}</div>;
  }

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      {innerContent}
    </article>
  );
}
