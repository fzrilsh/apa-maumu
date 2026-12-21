import { useEffect, useRef } from 'react';
import type {
  AppStatusResponse,
  CvInputPayload,
  QuotaSnapshot
} from '../../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../../types/app';
import { ApiError } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { buildCvDocuments } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { MumuMascot } from '../MumuMascot';
import { ResultCard } from '../ResultCard';

export interface CvUploadState {
  file?: File;
  previewUrl?: string;
  extracting: boolean;
  extractLabel: string;
  extractError?: string;
  charCount?: number;
  pageCount?: number;
}

interface CvToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  cvInput: CvInputPayload;
  cvUploadState: CvUploadState;
  onChangeCvInput: (next: CvInputPayload) => void;
  onPickCvFile: (file: File) => void;
  onClearCvFile: () => void;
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
  cvUploadState,
  onChangeCvInput,
  onPickCvFile,
  onClearCvFile,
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
  const lastAutoRunSeqRef = useRef<number>(0);

  const disabledByGuard = status.vpn_blocked || status.ai_global_exhausted;

  const updateField = <K extends keyof CvInputPayload>(
    key: K,
    val: CvInputPayload[K]
  ) => {
    onChangeCvInput({ ...cvInput, [key]: val });
  };

  const handleBuildCv = async (overrideInput?: CvInputPayload) => {
    const effInput = overrideInput ?? cvInput;
    const hasExisting = Boolean(effInput.existingCvText?.trim());
    const hasManual = Boolean(
      effInput.fullName.trim() && effInput.rawExperienceText.trim()
    );

    if (!hasExisting && !hasManual) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          'Unggah file CV lama, atau isi minimal nama lengkap dan pengalaman atau pendidikanmu dulu ya.'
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
        built = await buildCvDocuments(effInput);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          built = await buildCvDocuments(effInput, token);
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
          fileName: built.docxFileName,
          meta: 'Format 1 kolom standar ATS (.docx), siap diedit ulang di Word atau Google Docs',
          primaryBlob: built.docxBlob,
          primaryLabel: 'Word (.docx)',
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! CV ${built.docxFileName} siap disimpan.`);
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

  useEffect(() => {
    const seq = msg.autoRunSeq || 0;
    if (!seq || cvUploadState.extracting || disabledByGuard) return;
    if (lastAutoRunSeqRef.current === seq) return;
    const ready =
      Boolean(cvInput.existingCvText?.trim()) ||
      Boolean(cvInput.fullName.trim() && cvInput.rawExperienceText.trim());
    if (!ready) return;
    lastAutoRunSeqRef.current = seq;
    void handleBuildCv(cvInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    msg.autoRunSeq,
    cvUploadState.extracting,
    cvInput.existingCvText,
    cvInput.fullName,
    cvInput.rawExperienceText
  ]);

  const uploadedFile = cvUploadState.file;

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="flex items-start justify-between gap-2 pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <h2>Bikin CV Kerja</h2>
          <p className="tool-card-subtitle">
            Unggah CV lama (PDF, Word, foto, atau teks) atau isi data di bawah,
            nanti dirapikan jadi file Word (.docx) 1 kolom yang mudah diedit ulang.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm shrink-0"
          onClick={() => onOpenWorkbench({ type: 'cv', msgId: msg.id })}
        >
          Lihat Hasil
        </button>
      </div>

      {/* Optional Old CV File Intake with real preview thumbnail */}
      <div
        className="mt-3 p-3 rounded-[10px] space-y-2.5"
        style={{ background: 'var(--bg-muted)' }}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {uploadedFile ? (
              <button
                type="button"
                className="thumb-btn thumb-btn-lg"
                onClick={() =>
                  onOpenWorkbench({
                    type: 'file-preview',
                    msgId: msg.id,
                    file: {
                      name: uploadedFile.name,
                      sizeBytes: uploadedFile.size,
                      mimeType: uploadedFile.type,
                      previewUrl: cvUploadState.previewUrl,
                      textSnippet: cvInput.existingCvText?.slice(0, 600),
                      sampleKind: 'doc'
                    }
                  })
                }
                aria-label={`Lihat pratinjau ${uploadedFile.name}`}
              >
                <FileThumbnailInner
                  file={{
                    name: uploadedFile.name,
                    sizeBytes: uploadedFile.size,
                    mimeType: uploadedFile.type,
                    previewUrl: cvUploadState.previewUrl,
                    textSnippet: cvInput.existingCvText?.slice(0, 600),
                    sampleKind: 'doc'
                  }}
                />
              </button>
            ) : (
              <span
                className="w-12 h-12 rounded-[8px] flex items-center justify-center shrink-0"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--accent)'
                }}
                aria-hidden="true"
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
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <path d="M14 2v6h6" />
                  <path d="M8 13h8M8 17h5" />
                </svg>
              </span>
            )}

            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold truncate">
                {uploadedFile
                  ? uploadedFile.name
                  : 'Punya CV lama? Unggah di sini (opsional)'}
              </div>
              <div
                className="text-xs font-mono-tabular mt-0.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {uploadedFile
                  ? [
                      formatBytesCompact(uploadedFile.size),
                      cvUploadState.pageCount
                        ? `${cvUploadState.pageCount} hal`
                        : '',
                      typeof cvUploadState.charCount === 'number'
                        ? `${cvUploadState.charCount.toLocaleString('id-ID')} karakter terbaca`
                        : ''
                    ]
                      .filter(Boolean)
                      .join(' | ')
                  : 'Mendukung PDF (maks 10 hal / 18.000 karakter), Word (.docx), foto CV, atau file teks'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto sm:shrink-0">
            <button
              type="button"
              className="btn-secondary btn-sm flex-1 sm:flex-none"
              disabled={cvUploadState.extracting || msg.status === 'loading'}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploadedFile ? 'Ganti' : 'Pilih File'}
            </button>
            {uploadedFile && (
              <button
                type="button"
                className="btn-icon-danger shrink-0"
                disabled={cvUploadState.extracting || msg.status === 'loading'}
                onClick={onClearCvFile}
                aria-label={`Hapus file CV ${uploadedFile.name}`}
                title={`Hapus file CV ${uploadedFile.name}`}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {cvUploadState.extracting && (
          <div
            className="p-2.5 rounded-[8px] flex items-center gap-2.5"
            style={{ background: 'var(--bg-surface)' }}
            role="status"
          >
            <MumuMascot mood="fokus" size={32} className="mumu-working shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium truncate">
                {cvUploadState.extractLabel || 'Lagi membaca isi file CV...'}
              </div>
              <progress className="w-full h-1.5 mt-1" aria-label="Membaca file CV" />
            </div>
          </div>
        )}

        {cvUploadState.extractError && (
          <p
            className="text-xs font-medium px-2.5 py-2 rounded-[8px]"
            style={{
              background: 'var(--danger-bg)',
              color: 'var(--danger-fg)'
            }}
            role="alert"
          >
            {cvUploadState.extractError}
          </p>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`cv-name-${msg.id}`} className="field-label">
            Nama Lengkap {uploadedFile ? '(opsional jika sudah di CV)' : ''}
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
          <label htmlFor={`cv-role-${msg.id}`} className="field-label">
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
          <label htmlFor={`cv-email-${msg.id}`} className="field-label">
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
          <label htmlFor={`cv-phone-${msg.id}`} className="field-label">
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
        <div>
          <label htmlFor={`cv-location-${msg.id}`} className="field-label">
            Kota / Domisili (opsional)
          </label>
          <input
            id={`cv-location-${msg.id}`}
            type="text"
            placeholder="Contoh: Bandung / Jakarta"
            value={cvInput.location || ''}
            onChange={(e) => updateField('location', e.target.value)}
            className="field-input"
          />
        </div>
        <div>
          <label htmlFor={`cv-linkedin-${msg.id}`} className="field-label">
            LinkedIn / GitHub (opsional)
          </label>
          <input
            id={`cv-linkedin-${msg.id}`}
            type="url"
            placeholder="linkedin.com/in/... atau github.com/..."
            value={cvInput.linkedinOrPortfolio || ''}
            onChange={(e) => updateField('linkedinOrPortfolio', e.target.value)}
            className="field-input"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`cv-exp-${msg.id}`} className="field-label">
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
          <label htmlFor={`cv-skills-${msg.id}`} className="field-label">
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
          <label htmlFor={`cv-job-${msg.id}`} className="field-label">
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
        accept=".pdf,.docx,.txt,.md,.rtf,image/*"
        className="visually-hidden"
        aria-label="Unggah file CV lama (PDF, Word, foto, atau teks)"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPickCvFile(f);
          e.target.value = '';
        }}
      />

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={
            msg.status === 'loading' ||
            cvUploadState.extracting ||
            disabledByGuard
          }
          onClick={() => void handleBuildCv()}
        >
          Buatkan CV
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleBuildCv()}
        onAnnounce={onAnnounce}
      />

      {(() => {
        const notes = msg.cvResult?.reviewNotes;
        const filtered = notes?.filteredOut?.filter(Boolean) || [];
        const improved = notes?.improvements?.filter(Boolean) || [];
        const suggestions = notes?.suggestions?.filter(Boolean) || [];
        const refinedList = [...filtered, ...improved];
        if (refinedList.length === 0 && suggestions.length === 0) {
          return null;
        }
        return (
          <section
            aria-label="Catatan Evaluasi Mumu"
            className="mt-3 p-3.5 rounded-[12px] border space-y-3"
            style={{
              background: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="flex items-center gap-2.5">
              <MumuMascot mood="senang" size={32} className="shrink-0" />
              <div>
                <h3 className="text-sm font-semibold">Catatan Evaluasi Mumu</h3>
                <p
                  className="text-xs"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Ringkasan bagian yang dirapikan agar CV lebih kuat di seleksi
                  kerja.
                </p>
              </div>
            </div>

            {refinedList.length > 0 && (
              <div>
                <div
                  className="text-xs font-semibold mb-1"
                  style={{ color: 'var(--accent)' }}
                >
                  Yang disaring &amp; dirapikan
                </div>
                <ul
                  className="list-disc pl-4 space-y-1 text-xs leading-relaxed"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  {refinedList.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {suggestions.length > 0 && (
              <div
                className="p-2.5 rounded-[8px] border"
                style={{
                  background: 'var(--warn-bg)',
                  borderColor: 'var(--warn-border)',
                  color: 'var(--warn-fg)'
                }}
              >
                <div className="text-xs font-semibold mb-1">
                  Saran sebelum kirim lamaran
                </div>
                <ul className="list-disc pl-4 space-y-1 text-xs leading-relaxed">
                  {suggestions.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })()}
    </article>
  );
}
