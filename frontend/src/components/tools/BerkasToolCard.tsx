import { useEffect, useRef, useState } from 'react';
import type { AppStatusResponse, QuotaSnapshot } from '../../types/tools';
import type { ChainAction, ToolCardMessage } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { formatBytesCompact } from '../../lib/toolRegistry';
import { buildMergedPdf, compressFile, importPdfPages } from '../../tools';
import { FileThumbnailInner } from '../FileThumbnail';
import { ResultCard } from '../ResultCard';

export interface BerkasToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  initialFile?: File;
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

type BerkasPresetId = 'lamaran' | 'beasiswa';

interface BerkasSlot {
  id: string;
  label: string;
  custom?: boolean;
  file?: File;
  previewUrl?: string;
}

const PRESET_SLOTS: Record<BerkasPresetId, readonly string[]> = {
  lamaran: [
    'Surat Lamaran',
    'CV',
    'Ijazah',
    'Transkrip Nilai',
    'Dokumen Pendukung'
  ],
  beasiswa: [
    'Formulir',
    'Rapor / Transkrip',
    'Surat Keterangan',
    'Dokumen Pendukung'
  ]
};

const TARGET_SIZE_OPTIONS: ReadonlyArray<{
  id: string;
  label: string;
  bytes?: number;
}> = [
  { id: 'none', label: 'Tanpa Batas', bytes: undefined },
  { id: '1mb', label: 'Maks 1 MB', bytes: 1 * 1024 * 1024 },
  { id: '2mb', label: 'Maks 2 MB', bytes: 2 * 1024 * 1024 },
  { id: '5mb', label: 'Maks 5 MB', bytes: 5 * 1024 * 1024 }
];

const CHAIN_ACTIONS: ChainAction[] = [
  { label: 'Edit & Tanda Tangan', targetTool: 'pdf', pdfSubMode: 'edit' },
  { label: 'Kunci Password', targetTool: 'pdf', pdfSubMode: 'kunci' }
];

let slotCounter = 1;
function makeSlotId(): string {
  slotCounter += 1;
  return `slot-${Date.now()}-${slotCounter}`;
}

function buildPresetSlots(preset: BerkasPresetId): BerkasSlot[] {
  return PRESET_SLOTS[preset].map((label) => ({
    id: makeSlotId(),
    label
  }));
}

export function BerkasToolCard({
  msg,
  status,
  initialFile,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onDeleteResult,
  onChainAction,
  onAnnounce
}: BerkasToolCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSlotIdRef = useRef<string | null>(null);

  const [preset, setPreset] = useState<BerkasPresetId>('lamaran');
  const [slots, setSlots] = useState<BerkasSlot[]>(() =>
    buildPresetSlots('lamaran')
  );
  const [targetSizeId, setTargetSizeId] = useState<string>('2mb');
  const [localError, setLocalError] = useState<string | null>(null);

  const slotsRef = useRef<BerkasSlot[]>(slots);
  slotsRef.current = slots;

  useEffect(() => {
    return () => {
      for (const slot of slotsRef.current) {
        if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
      }
    };
  }, []);

  const effectiveInitialFile = initialFile ?? msg.initialFile;

  useEffect(() => {
    if (!effectiveInitialFile) return;
    setSlots((prev) => {
      const idx = prev.findIndex((s) => !s.file);
      if (idx === -1) return prev;
      const next = [...prev];
      const previewUrl = effectiveInitialFile.type.startsWith('image/')
        ? URL.createObjectURL(effectiveInitialFile)
        : undefined;
      next[idx] = { ...next[idx], file: effectiveInitialFile, previewUrl };
      return next;
    });
  }, [effectiveInitialFile]);

  useEffect(() => {
    const p = msg.toolParams;
    if (!p) return;
    if (p.berkas_preset && p.berkas_preset !== preset) {
      switchPreset(p.berkas_preset);
    }
    if (p.berkas_target_kb && p.berkas_target_kb > 0) {
      const kb = p.berkas_target_kb;
      if (kb <= 1024) setTargetSizeId('1mb');
      else if (kb <= 2048) setTargetSizeId('2mb');
      else setTargetSizeId('5mb');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.toolParams]);

  const switchPreset = (nextPreset: BerkasPresetId) => {
    if (nextPreset === preset) return;
    setPreset(nextPreset);
    setSlots((prev) => {
      const customSlots = prev.filter((s) => s.custom && s.file);
      const nextSlots = buildPresetSlots(nextPreset).map((template) => {
        const match = prev.find(
          (old) =>
            old.file &&
            old.label.toLowerCase() === template.label.toLowerCase()
        );
        return match
          ? { ...template, file: match.file, previewUrl: match.previewUrl }
          : template;
      });
      for (const old of prev) {
        if (
          old.previewUrl &&
          !nextSlots.some((n) => n.previewUrl === old.previewUrl) &&
          !customSlots.some((c) => c.previewUrl === old.previewUrl)
        ) {
          URL.revokeObjectURL(old.previewUrl);
        }
      }
      return [...nextSlots, ...customSlots];
    });
  };

  const assignFileToSlot = (slotId: string, file: File) => {
    setLocalError(null);
    setSlots((prev) =>
      prev.map((slot) => {
        if (slot.id !== slotId) return slot;
        if (slot.previewUrl) URL.revokeObjectURL(slot.previewUrl);
        const previewUrl = file.type.startsWith('image/')
          ? URL.createObjectURL(file)
          : undefined;
        return { ...slot, file, previewUrl };
      })
    );
  };

  const clearOrRemoveSlot = (slotId: string) => {
    setSlots((prev) => {
      const target = prev.find((s) => s.id === slotId);
      if (!target) return prev;
      if (target.previewUrl) URL.revokeObjectURL(target.previewUrl);
      if (target.custom && !target.file) {
        return prev.filter((s) => s.id !== slotId);
      }
      return prev.map((s) =>
        s.id === slotId ? { ...s, file: undefined, previewUrl: undefined } : s
      );
    });
  };

  const addExtraSlot = () => {
    const customCount = slots.filter((s) => s.custom).length + 1;
    setSlots((prev) => [
      ...prev,
      {
        id: makeSlotId(),
        label: `Dokumen Tambahan ${customCount}`,
        custom: true
      }
    ]);
  };

  const updateSlotLabel = (slotId: string, label: string) => {
    setSlots((prev) =>
      prev.map((s) => (s.id === slotId ? { ...s, label } : s))
    );
  };

  const filledSlots = slots.filter((s) => Boolean(s.file));
  const selectedTarget =
    TARGET_SIZE_OPTIONS.find((t) => t.id === targetSizeId) ||
    TARGET_SIZE_OPTIONS[2];

  const handleMergeBerkas = async () => {
    if (filledSlots.length === 0) {
      setLocalError('Masukkan minimal 1 berkas (PDF, foto, atau Word) terlebih dahulu ya.');
      return;
    }
    setLocalError(null);

    const totalBytes = filledSlots.reduce(
      (sum, s) => sum + (s.file?.size || 0),
      0
    );

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Menyiapkan semua berkas untuk digabung ke A4...',
      loadingPct: 5,
      errorMessage: undefined
    }));

    try {
      let token: string | undefined;
      const authRes = await authorizeQuota({
        tool: 'berkas',
        size_bytes: Math.max(1024, totalBytes)
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'berkas',
            size_bytes: Math.max(1024, totalBytes),
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const allPages = [];
      for (let i = 0; i < filledSlots.length; i++) {
        const slot = filledSlots[i];
        const file = slot.file!;
        const pctBase = Math.round(((i + 0.3) / filledSlots.length) * 65);
        onUpdateMessage(msg.id, (prev) => ({
          ...prev,
          loadingPct: pctBase,
          loadingLabel: `Memproses bagian ${i + 1} dari ${filledSlots.length}: ${slot.label}...`
        }));

        let imported;
        try {
          imported = await importPdfPages([file], undefined, token);
        } catch (err) {
          if (err instanceof ApiError && err.turnstileRequired) {
            token = await onRequestTurnstile();
            imported = await importPdfPages([file], undefined, token);
          } else {
            throw err;
          }
        }
        allPages.push(...imported);
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        loadingPct: 75,
        loadingLabel: 'Menyatukan seluruh halaman menjadi ukuran A4 yang seragam...'
      }));

      const outName =
        preset === 'lamaran'
          ? 'berkas-lamaran-kerja.pdf'
          : 'berkas-daftar-ulang.pdf';
      const built = await buildMergedPdf(allPages, {
        outputName: outName,
        normalizeToA4: true
      });

      let finalBlob = built.blob;
      let finalSize = built.sizeBytes;
      let compressedNote = '';
      let remoteJobInfo:
        | { jobId: string; deleteUrl: string; ttlSeconds: number }
        | undefined;

      if (selectedTarget.bytes && finalSize > selectedTarget.bytes) {
        onUpdateMessage(msg.id, (prev) => ({
          ...prev,
          loadingPct: 86,
          loadingLabel: `Ukuran ${formatBytesCompact(finalSize)} melebihi batas, lagi mengecilkan ke ${selectedTarget.label}...`
        }));

        const mergedFile = new File([finalBlob], outName, {
          type: 'application/pdf'
        });

        let compressed;
        try {
          compressed = await compressFile(
            mergedFile,
            'seimbang',
            token,
            selectedTarget.bytes
          );
        } catch (err) {
          if (err instanceof ApiError && err.turnstileRequired) {
            token = await onRequestTurnstile();
            compressed = await compressFile(
              mergedFile,
              'seimbang',
              token,
              selectedTarget.bytes
            );
          } else {
            throw err;
          }
        }

        if (compressed.compressedBytes < finalSize) {
          finalBlob = compressed.blob;
          finalSize = compressed.compressedBytes;
          compressedNote = `, dikecilkan ke ${formatBytesCompact(finalSize)}`;
          if (compressed.remoteJob) {
            remoteJobInfo = {
              jobId: compressed.remoteJob.jobId,
              deleteUrl: compressed.remoteJob.deleteUrl,
              ttlSeconds: compressed.remoteJob.ttlSeconds
            };
          }
        }
      }

      const sizeCheckNote =
        selectedTarget.bytes && finalSize > selectedTarget.bytes
          ? ` (ukuran terkecil ${formatBytesCompact(finalSize)})`
          : '';

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: outName,
          meta: `${built.pageCount} halaman rata A4 (${formatBytesCompact(finalSize)}${compressedNote})${sizeCheckNote}`,
          primaryBlob: finalBlob,
          primaryLabel: 'PDF',
          chainActions: CHAIN_ACTIONS,
          ttlSeconds: remoteJobInfo?.ttlSeconds ?? 60,
          remoteJob: remoteJobInfo
            ? {
                jobId: remoteJobInfo.jobId,
                deleteUrl: remoteJobInfo.deleteUrl
              }
            : undefined
        }
      }));
      onAnnounce(`Berhasil! ${outName} (${built.pageCount} halaman A4) siap disimpan.`);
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
            : 'Gagal menggabungkan paket berkas.'
      }));
    }
  };

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2>Gabung Paket Berkas</h2>
        <p className="tool-card-subtitle">
          Susun dokumen lamaran atau pendaftaran sesuai urutan, diratakan jadi
          A4 dan otomatis dikecilkan agar lolos batas unggah.
        </p>
      </div>

      <div className="mt-3">
        <span className="field-label">Pilih Paket Urutan</span>
        <div
          className="grid grid-cols-1 sm:grid-cols-2 gap-2"
          role="group"
          aria-label="Pilihan paket urutan berkas"
        >
          <button
            type="button"
            className="preset-btn !py-2.5"
            aria-pressed={preset === 'lamaran'}
            onClick={() => switchPreset('lamaran')}
          >
            <span className="block text-sm font-semibold">
              Lamaran Kerja (HRD)
            </span>
            <span
              className="block text-xs mt-0.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Lamaran, CV, Ijazah, Transkrip, Pendukung
            </span>
          </button>

          <button
            type="button"
            className="preset-btn !py-2.5"
            aria-pressed={preset === 'beasiswa'}
            onClick={() => switchPreset('beasiswa')}
          >
            <span className="block text-sm font-semibold">
              Daftar Ulang / Beasiswa
            </span>
            <span
              className="block text-xs mt-0.5"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Formulir, Rapor / Transkrip, Surat Ket., Pendukung
            </span>
          </button>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {slots.map((slot, idx) => (
          <div
            key={slot.id}
            className="p-2.5 rounded-[10px] border flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-2.5"
            style={{
              background: slot.file ? 'var(--bg-canvas)' : 'var(--bg-muted)',
              borderColor: slot.file
                ? 'var(--accent)'
                : 'var(--border-subtle)'
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold font-mono-tabular shrink-0"
                style={{
                  background: slot.file ? 'var(--accent)' : 'var(--bg-surface)',
                  color: slot.file ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  border: slot.file ? 'none' : '1px solid var(--border-subtle)'
                }}
              >
                {idx + 1}
              </span>

              {slot.file && (
                <div className="w-10 h-12 rounded-[6px] overflow-hidden border shrink-0" style={{ borderColor: 'var(--border-control)' }}>
                  <FileThumbnailInner
                    file={{
                      name: slot.file.name,
                      sizeBytes: slot.file.size,
                      mimeType: slot.file.type,
                      previewUrl: slot.previewUrl,
                      sampleKind: 'doc'
                    }}
                  />
                </div>
              )}

              <div className="min-w-0 flex-1">
                {slot.custom ? (
                  <input
                    type="text"
                    value={slot.label}
                    onChange={(e) => updateSlotLabel(slot.id, e.target.value)}
                    aria-label={`Nama dokumen slot ${idx + 1}`}
                    className="field-input !min-h-[44px] !py-1.5 !px-2.5 text-sm font-semibold mb-1"
                  />
                ) : (
                  <div className="text-sm font-semibold truncate">{slot.label}</div>
                )}
                <div
                  className="text-xs truncate font-mono-tabular"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {slot.file
                    ? `${slot.file.name} (${formatBytesCompact(slot.file.size)})`
                    : 'Kosong (opsional, lewati jika tidak ada)'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto sm:shrink-0">
              <button
                type="button"
                className="btn-secondary btn-sm flex-1 sm:flex-none"
                disabled={msg.status === 'loading'}
                onClick={() => {
                  activeSlotIdRef.current = slot.id;
                  fileInputRef.current?.click();
                }}
              >
                {slot.file ? 'Ganti' : '+ Pilih'}
              </button>

              {(slot.file || slot.custom) && (
                <button
                  type="button"
                  className="btn-icon-danger shrink-0"
                  disabled={msg.status === 'loading'}
                  onClick={() => clearOrRemoveSlot(slot.id)}
                  aria-label={
                    slot.file
                      ? `Hapus file di slot ${slot.label}`
                      : `Hapus slot ${slot.label}`
                  }
                  title={
                    slot.file
                      ? `Hapus file di slot ${slot.label}`
                      : `Hapus slot ${slot.label}`
                  }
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
        ))}

        <button
          type="button"
          className="btn-secondary btn-sm w-full sm:w-auto"
          disabled={msg.status === 'loading'}
          onClick={addExtraSlot}
        >
          + Tambah Slot Lain
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp,.docx,.pptx,.xlsx,.txt,.md"
        className="visually-hidden"
        aria-label="Pilih berkas untuk dimasukkan ke slot"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          const slotId = activeSlotIdRef.current;
          if (picked && slotId) {
            assignFileToSlot(slotId, picked);
          }
          activeSlotIdRef.current = null;
          e.target.value = '';
        }}
      />

      <div className="mt-3">
        <span className="field-label">Batas Ukuran PDF Akhir</span>
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
          role="group"
          aria-label="Batas maksimal ukuran file PDF"
        >
          {TARGET_SIZE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="preset-btn text-center !py-2 text-xs font-semibold"
              aria-pressed={targetSizeId === opt.id}
              onClick={() => setTargetSizeId(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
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

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {filledSlots.length} dari {slots.length} slot terisi
        </span>
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={
            msg.status === 'loading' ||
            filledSlots.length === 0 ||
            status.vpn_blocked
          }
          onClick={handleMergeBerkas}
        >
          Gabung Berkas (Rata A4)
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={handleMergeBerkas}
        onChainAction={onChainAction}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
