import { useEffect, useRef, useState } from 'react';
import type {
  QuotaSnapshot,
  WordAlignment,
  WordFormatConfig,
  WordPaperSize
} from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { WORD_PRESETS, formatBytesCompact } from '../../lib/toolRegistry';
import { formatWordDocument } from '../../tools';
import { SamplePageSvg } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

interface WordToolCardProps {
  msg: ToolCardMessage;
  initialFile?: File;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
}

export function WordToolCard({
  msg,
  initialFile,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: WordToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const effectiveInitialFile = initialFile ?? msg.initialFile;
  const [selectedFile, setSelectedFile] = useState<File | undefined>(
    effectiveInitialFile
  );
  const [rawText, setRawText] = useState('');
  const [showPasteText, setShowPasteText] = useState(false);
  const [config, setConfig] = useState<WordFormatConfig>(WORD_PRESETS.skripsi);
  const lastAutoRunSeqRef = useRef<number>(0);

  useEffect(() => {
    if (effectiveInitialFile) {
      setSelectedFile(effectiveInitialFile);
      setShowPasteText(false);
    }
  }, [effectiveInitialFile]);

  const selectPreset = (presetId: WordFormatConfig['presetId']) => {
    const preset = WORD_PRESETS[presetId];
    setConfig(preset);
    onOpenWorkbench({ type: 'word', msgId: msg.id, config: preset });
  };

  const updateCustomField = <K extends keyof WordFormatConfig>(
    key: K,
    value: WordFormatConfig[K]
  ) => {
    setConfig((prev) => {
      const next = { ...prev, [key]: value };
      return next;
    });
  };

  const handleRunWord = async (override?: {
    file?: File;
    rawText?: string;
    config?: WordFormatConfig;
  }) => {
    const effFile = override?.file ?? selectedFile;
    const effRawText = override?.rawText ?? rawText;
    const effConfig = override?.config ?? config;

    if (!effFile && !effRawText.trim()) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          'Pilih file Word (.docx) dulu, atau tempel teks mentah yang mau dirapikan.'
      }));
      return;
    }

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: `Lagi ngerapihin dokumen ke format ${effConfig.label}...`,
      errorMessage: undefined
    }));

    try {
      const sizeBytes = effFile
        ? effFile.size
        : Math.max(1024, new Blob([effRawText]).size);

      const authRes = await authorizeQuota({
        tool: 'word',
        size_bytes: sizeBytes
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'word',
            size_bytes: sizeBytes,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await formatWordDocument({
        file: effFile,
        rawText: effFile ? undefined : effRawText,
        fileName: effFile?.name,
        config: effConfig
      });

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileName,
          meta: `${res.summaryText} (${formatBytesCompact(res.sizeBytes)})`,
          primaryBlob: res.blob,
          primaryLabel: 'Word',
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! ${res.fileName} sudah rapi dan siap disimpan.`);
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
            : 'Gagal merapikan dokumen Word.'
      }));
    }
  };

  useEffect(() => {
    const p = msg.toolParams;
    const seq = msg.autoRunSeq || 0;
    if (!p && !seq) return;

    const nextConfig =
      p?.word_preset && WORD_PRESETS[p.word_preset]
        ? WORD_PRESETS[p.word_preset]
        : config;
    if (p?.word_preset && WORD_PRESETS[p.word_preset]) {
      setConfig(nextConfig);
    }
    const nextRawText = p?.word_raw_text?.trim() ? p.word_raw_text : rawText;
    if (p?.word_raw_text?.trim()) {
      setRawText(p.word_raw_text);
      setShowPasteText(true);
    }
    const effFile = effectiveInitialFile || selectedFile;

    if (
      seq > 0 &&
      lastAutoRunSeqRef.current !== seq &&
      (effFile || nextRawText.trim())
    ) {
      lastAutoRunSeqRef.current = seq;
      void handleRunWord({
        file: effFile,
        rawText: nextRawText,
        config: nextConfig
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.toolParams, effectiveInitialFile]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="flex items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2>Rapikan Dokumen Word</h2>
          <p className="tool-card-subtitle">
            Pilih format yang kamu mau. Isi tulisan, tabel, dan gambarmu tetap
            utuh.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm shrink-0"
          onClick={() => onOpenWorkbench({ type: 'word', msgId: msg.id, config })}
        >
          Lihat Margin
        </button>
      </div>

      <div
        className="mt-3 p-3 rounded-[10px] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3"
        style={{ background: 'var(--bg-muted)' }}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            className="thumb-btn"
            onClick={() => onOpenWorkbench({ type: 'word', msgId: msg.id, config })}
            aria-label="Lihat gambaran margin Word"
          >
            <SamplePageSvg kind="doc" size="thumb" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              File Word saat ini
            </div>
            <div className="text-sm font-semibold truncate">
              {selectedFile
                ? `${selectedFile.name} (${formatBytesCompact(selectedFile.size)})`
                : rawText.trim()
                  ? 'Menggunakan teks yang ditempel'
                  : 'Belum ada file dipilih'}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm w-full sm:w-auto sm:shrink-0"
          onClick={() => fileInputRef.current?.click()}
        >
          Pilih File
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="visually-hidden"
        aria-label="Pilih file Word (.docx)"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            setSelectedFile(file);
            setShowPasteText(false);
          }
          e.target.value = '';
        }}
      />

      <div className="mt-2 flex justify-end">
        <button
          type="button"
          className="text-xs font-medium underline py-1 px-1 min-h-[44px]"
          style={{ color: 'var(--accent)' }}
          onClick={() => setShowPasteText((v) => !v)}
        >
          {showPasteText
            ? 'Sembunyikan kotak teks'
            : 'Tidak punya file .docx? Tempel teks biasa'}
        </button>
      </div>

      {showPasteText && (
        <div className="mb-3">
          <label htmlFor={`word-raw-${msg.id}`} className="field-label">
            Tempel isi tulisan yang mau dibuat jadi Word rapi
          </label>
          <textarea
            id={`word-raw-${msg.id}`}
            rows={4}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              if (e.target.value.trim()) setSelectedFile(undefined);
            }}
            placeholder="Tempel paragraf makalah, surat, atau tulisan di sini..."
            className="field-input !min-h-[96px] py-2"
          />
        </div>
      )}

      <div
        className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-2"
        role="group"
        aria-label="Pilihan format Word"
      >
        {Object.values(WORD_PRESETS).map((p) => (
          <button
            key={p.presetId}
            type="button"
            className="preset-btn"
            aria-pressed={config.presetId === p.presetId}
            onClick={() => selectPreset(p.presetId)}
          >
            <span className="block text-sm font-semibold">{p.label}</span>
            <span
              className="block text-xs mt-0.5 leading-snug"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {p.summary}
            </span>
          </button>
        ))}
      </div>

      {config.presetId === 'custom' && (
        <div
          className="mt-3 p-3 rounded-[10px] border space-y-3"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'var(--bg-canvas)'
          }}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label htmlFor={`wm-top-${msg.id}`} className="field-label">
                Atas (cm)
              </label>
              <input
                id={`wm-top-${msg.id}`}
                type="number"
                step="0.1"
                min="0.5"
                max="8"
                value={config.topCm}
                onChange={(e) =>
                  updateCustomField('topCm', parseFloat(e.target.value) || 0)
                }
                className="field-input font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor={`wm-left-${msg.id}`} className="field-label">
                Kiri (cm)
              </label>
              <input
                id={`wm-left-${msg.id}`}
                type="number"
                step="0.1"
                min="0.5"
                max="8"
                value={config.leftCm}
                onChange={(e) =>
                  updateCustomField('leftCm', parseFloat(e.target.value) || 0)
                }
                className="field-input font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor={`wm-bottom-${msg.id}`} className="field-label">
                Bawah (cm)
              </label>
              <input
                id={`wm-bottom-${msg.id}`}
                type="number"
                step="0.1"
                min="0.5"
                max="8"
                value={config.bottomCm}
                onChange={(e) =>
                  updateCustomField('bottomCm', parseFloat(e.target.value) || 0)
                }
                className="field-input font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor={`wm-right-${msg.id}`} className="field-label">
                Kanan (cm)
              </label>
              <input
                id={`wm-right-${msg.id}`}
                type="number"
                step="0.1"
                min="0.5"
                max="8"
                value={config.rightCm}
                onChange={(e) =>
                  updateCustomField('rightCm', parseFloat(e.target.value) || 0)
                }
                className="field-input font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label htmlFor={`wm-paper-${msg.id}`} className="field-label">
                Kertas
              </label>
              <select
                id={`wm-paper-${msg.id}`}
                value={config.paper}
                onChange={(e) =>
                  updateCustomField('paper', e.target.value as WordPaperSize)
                }
                className="field-input"
              >
                <option value="A4">A4</option>
                <option value="F4">F4</option>
                <option value="Letter">Letter</option>
              </select>
            </div>
            <div>
              <label htmlFor={`wm-font-${msg.id}`} className="field-label">
                Huruf
              </label>
              <select
                id={`wm-font-${msg.id}`}
                value={config.fontFamily}
                onChange={(e) => updateCustomField('fontFamily', e.target.value)}
                className="field-input"
              >
                <option value="Times New Roman">Times New Roman</option>
                <option value="Calibri">Calibri</option>
                <option value="Arial">Arial</option>
              </select>
            </div>
            <div>
              <label htmlFor={`wm-size-${msg.id}`} className="field-label">
                Ukuran (pt)
              </label>
              <input
                id={`wm-size-${msg.id}`}
                type="number"
                min="8"
                max="24"
                value={config.fontSizePt}
                onChange={(e) =>
                  updateCustomField(
                    'fontSizePt',
                    parseInt(e.target.value, 10) || 12
                  )
                }
                className="field-input font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor={`wm-spacing-${msg.id}`} className="field-label">
                Spasi &amp; Rata
              </label>
              <select
                id={`wm-spacing-${msg.id}`}
                value={`${config.lineSpacing}|${config.alignment}`}
                onChange={(e) => {
                  const [sp, jc] = e.target.value.split('|');
                  updateCustomField('lineSpacing', parseFloat(sp));
                  updateCustomField('alignment', jc as WordAlignment);
                }}
                className="field-input"
              >
                <option value="1.0|both">1.0 (Rata Kanan-Kiri)</option>
                <option value="1.15|both">1.15 (Rata Kanan-Kiri)</option>
                <option value="1.5|both">1.5 (Rata Kanan-Kiri)</option>
                <option value="2.0|both">2.0 (Rata Kanan-Kiri)</option>
                <option value="1.15|left">1.15 (Rata Kiri)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading'}
          onClick={() => void handleRunWord()}
        >
          Rapikan Dokumen
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleRunWord()}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
