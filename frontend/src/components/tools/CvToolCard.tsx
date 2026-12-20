import { useRef, useState } from 'react';
import type {
  AppStatusResponse,
  CvInputPayload,
  QuotaSnapshot
} from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { buildCvDocuments } from '../../tools';
import { ResultCard } from '../ResultCard';

interface CvToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  cvInput: CvInputPayload;
  onChangeCvInput: (next: CvInputPayload) => void;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onAiExhausted: (message: string, retryAfter?: string) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
}

export function CvToolCard({
  msg,
  status,
  cvInput,
  onChangeCvInput,
  onUpdateMessage,
  onQuotaUpdated,
  onAiExhausted,
  onVpnBlocked,
  onRequestTurnstile,
  onOpenWorkbench,
  onDeleteResult,
  onAnnounce
}: CvToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedName, setUploadedName] = useState('');

  const cvLeft = Math.max(0, status.quota.cv_max - status.quota.cv_used);
  const disabledByQuota =
    status.vpn_blocked || status.ai_global_exhausted || cvLeft <= 0;

  const updateField = <K extends keyof CvInputPayload>(
    key: K,
    val: CvInputPayload[K]
  ) => {
    onChangeCvInput({ ...cvInput, [key]: val });
  };

  const handleLoadOldCv = async (file: File) => {
    setUploadedName(file.name);
    if (file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name)) {
      const text = await file.text();
      updateField('existingCvText', text.slice(0, 6000));
    } else {
      updateField(
        'existingCvText',
        `Lampiran CV lama: ${file.name} (${formatBytesCompact(file.size)})`
      );
    }
    onAnnounce(`Data dari ${file.name} siap dimasukkan ke CV.`);
  };

  const handleBuildCv = async () => {
    if (
      !cvInput.fullName.trim() ||
      (!cvInput.rawExperienceText.trim() && !cvInput.existingCvText?.trim())
    ) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          'Isi minimal nama lengkap dan pengalaman atau pendidikanmu dulu ya.'
      }));
      return;
    }

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi menyusun dan merapikan CV kerja kamu...',
      errorMessage: undefined
    }));

    try {
      let built;
      try {
        built = await buildCvDocuments(cvInput);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          built = await buildCvDocuments(cvInput, token);
        } else {
          throw err;
        }
      }

      if (built.updatedQuota) {
        onQuotaUpdated(built.updatedQuota);
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        cvResult: built,
        result: {
          fileName: built.pdfFileName,
          meta: 'Format 1 kolom rapi, tersedia PDF dan Word',
          primaryBlob: built.pdfBlob,
          primaryLabel: 'PDF',
          secondaryBlob: built.docxBlob,
          secondaryFileName: built.docxFileName,
          secondaryLabel: 'Word',
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! CV ${built.pdfFileName} siap disimpan.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'AI_GLOBAL_QUOTA_EXHAUSTED') {
          onAiExhausted(err.message, err.retryAfter);
        } else if (err.code === 'VPN_OR_TOR_BLOCKED') {
          onVpnBlocked(err.message);
        }
      }
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Gagal menyusun CV kerja.'
      }));
    }
  };

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="flex items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2 className="text-base font-semibold">Bikin CV Kerja</h2>
          <p
            className="text-xs mt-0.5 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Ceritakan singkat datamu, nanti dirapikan jadi CV 1 kolom yang
            mudah dibaca HRD (1x sehari).
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary !text-xs !px-3 shrink-0"
          onClick={() => onOpenWorkbench({ type: 'cv', msgId: msg.id })}
        >
          Lihat Hasil
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor={`cv-name-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Nama Lengkap
          </label>
          <input
            id={`cv-name-${msg.id}`}
            type="text"
            autoComplete="name"
            placeholder="Nama lengkap kamu"
            value={cvInput.fullName}
            onChange={(e) => updateField('fullName', e.target.value)}
            className="field-input"
          />
        </div>
        <div>
          <label
            htmlFor={`cv-role-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Pekerjaan yang Dilamar
          </label>
          <input
            id={`cv-role-${msg.id}`}
            type="text"
            placeholder="Contoh: Admin Kantor / Staf IT"
            value={cvInput.roleTitle}
            onChange={(e) => updateField('roleTitle', e.target.value)}
            className="field-input"
          />
        </div>
        <div>
          <label
            htmlFor={`cv-email-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Email (opsional)
          </label>
          <input
            id={`cv-email-${msg.id}`}
            type="email"
            placeholder="nama@email.com"
            value={cvInput.email || ''}
            onChange={(e) => updateField('email', e.target.value)}
            className="field-input"
          />
        </div>
        <div>
          <label
            htmlFor={`cv-phone-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Nomor HP / WhatsApp (opsional)
          </label>
          <input
            id={`cv-phone-${msg.id}`}
            type="tel"
            placeholder="0812..."
            value={cvInput.phone || ''}
            onChange={(e) => updateField('phone', e.target.value)}
            className="field-input"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor={`cv-exp-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Pengalaman &amp; Pendidikan (tulis santai aja)
          </label>
          <textarea
            id={`cv-exp-${msg.id}`}
            rows={3}
            placeholder="Pernah magang, kerja, organisasi, atau lulusan mana..."
            value={cvInput.rawExperienceText}
            onChange={(e) => updateField('rawExperienceText', e.target.value)}
            className="field-input !min-h-[84px] py-2"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor={`cv-skills-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Keahlian Utama
          </label>
          <input
            id={`cv-skills-${msg.id}`}
            type="text"
            placeholder="Contoh: Excel, Desain Canva, Komunikasi"
            value={cvInput.rawSkillsText}
            onChange={(e) => updateField('rawSkillsText', e.target.value)}
            className="field-input"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor={`cv-job-${msg.id}`}
            className="block text-xs font-medium mb-1"
          >
            Info Lowongan Target (opsional)
          </label>
          <input
            id={`cv-job-${msg.id}`}
            type="text"
            placeholder="Tempel syarat singkat lowongan kalau ada"
            value={cvInput.targetJobDesc || ''}
            onChange={(e) => updateField('targetJobDesc', e.target.value)}
            className="field-input"
          />
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md"
        className="visually-hidden"
        aria-label="Unggah teks CV lama"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLoadOldCv(f);
          e.target.value = '';
        }}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            className="btn-secondary !text-xs"
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadedName ? `CV Lama: ${uploadedName}` : 'Ambil dari Teks CV Lama'}
          </button>
          <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Sisa hari ini:{' '}
            <strong className="font-mono-tabular">
              {cvLeft} / {status.quota.cv_max}
            </strong>
          </span>
        </div>

        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading' || disabledByQuota}
          onClick={handleBuildCv}
        >
          Buatkan CV
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleBuildCv}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
