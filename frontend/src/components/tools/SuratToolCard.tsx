import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import type {
  AppStatusResponse,
  QuotaSnapshot,
  SuratInputPayload,
  SuratType
} from '../../types/tools';
import type { ChainAction, ToolCardMessage } from '../../types/app';
import { ApiError } from '../../lib/api';
import { buildSuratDocuments } from '../../tools';
import { ResultCard } from '../ResultCard';

export interface SuratToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onAiExhausted: (message: string, retryAfter?: string) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onDeleteResult: (msgId: string) => void;
  onChainAction?: (action: ChainAction, msg: ToolCardMessage) => void;
  onAnnounce: (text: string) => void;
}

const SURAT_PRESETS: ReadonlyArray<{
  id: SuratType;
  label: string;
  hint: string;
  defaultMeterai: boolean;
}> = [
  {
    id: 'izin',
    label: 'Izin',
    hint: 'Contoh: Izin tidak masuk kerja tanggal 22 Desember 2026 karena keperluan keluarga.',
    defaultMeterai: false
  },
  {
    id: 'kuasa',
    label: 'Kuasa',
    hint: 'Contoh: Memberi kuasa kepada Budi Santoso untuk mengambil berkas BPKB di kantor cabang.',
    defaultMeterai: true
  },
  {
    id: 'resign',
    label: 'Resign',
    hint: 'Contoh: Mengajukan pengunduran diri sebagai Staf Admin efektif tanggal 31 Desember 2026.',
    defaultMeterai: false
  },
  {
    id: 'pernyataan',
    label: 'Pernyataan',
    hint: 'Contoh: Menyatakan bersedia mematuhi aturan dan tidak sedang terikat kontrak kerja lain.',
    defaultMeterai: true
  },
  {
    id: 'lamaran',
    label: 'Lamaran',
    hint: 'Contoh: Melamar posisi Staf Administrasi Umum dengan melampirkan CV, ijazah, dan transkrip.',
    defaultMeterai: false
  }
];

const CHAIN_ACTIONS: ChainAction[] = [
  { label: 'Edit & Tanda Tangan', targetTool: 'pdf', pdfSubMode: 'edit' },
  { label: 'Kunci Password', targetTool: 'pdf', pdfSubMode: 'kunci' }
];

export function SuratToolCard({
  msg,
  status,
  onUpdateMessage,
  onQuotaUpdated: _onQuotaUpdated,
  onAiExhausted,
  onVpnBlocked,
  onRequestTurnstile,
  onDeleteResult,
  onChainAction,
  onAnnounce
}: SuratToolCardProps) {
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [suratType, setSuratType] = useState<SuratType>('izin');
  const [namaPengirim, setNamaPengirim] = useState('');
  const [jabatanPengirim, setJabatanPengirim] = useState('');
  const [tujuanNama, setTujuanNama] = useState('');
  const [tujuanInstansi, setTujuanInstansi] = useState('');
  const [kotaTanggal, setKotaTanggal] = useState('');
  const [intiKeperluan, setIntiKeperluan] = useState('');
  const [butuhMeterai, setButuhMeterai] = useState(false);
  const [meteraiTouched, setMeteraiTouched] = useState(false);

  const [showSignaturePad, setShowSignaturePad] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | undefined>(
    undefined
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const lastAutoRunSeqRef = useRef<number>(0);

  const activePreset =
    SURAT_PRESETS.find((p) => p.id === suratType) || SURAT_PRESETS[0];

  const disabledByGuard = status.vpn_blocked || status.ai_global_exhausted;

  const selectPreset = (presetId: SuratType) => {
    setSuratType(presetId);
    if (!meteraiTouched) {
      const found = SURAT_PRESETS.find((p) => p.id === presetId);
      if (found) setButuhMeterai(found.defaultMeterai);
    }
  };

  const getCanvasPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const handleSigPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    drawingRef.current = true;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unsupported
    }
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = '#1C1B18';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const handleSigPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    if (!hasSignature) setHasSignature(true);
  };

  const handleSigPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = sigCanvasRef.current;
    try {
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture unsupported
    }
    if (canvas) {
      setSignatureDataUrl(canvas.toDataURL('image/png'));
      setHasSignature(true);
    }
  };

  const handleClearSignature = () => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasSignature(false);
    setSignatureDataUrl(undefined);
    onAnnounce('Coretan tanda tangan dihapus.');
  };

  const handleBuildSurat = async (override?: Partial<SuratInputPayload>) => {
    const effSuratType = override?.suratType ?? suratType;
    const effSender = (override?.namaPengirim ?? namaPengirim).trim();
    const effSenderRole = (override?.jabatanPengirim ?? jabatanPengirim).trim();
    const effRecipient = (override?.tujuanNama ?? tujuanNama).trim();
    const effRecipientInst = (override?.tujuanInstansi ?? tujuanInstansi).trim();
    const effDate = (override?.kotaTanggal ?? kotaTanggal).trim();
    const effPurpose = (override?.intiKeperluan ?? intiKeperluan).trim();
    const effMeterai = override?.butuhMeterai ?? butuhMeterai;

    if (!effSender || !effRecipient || !effPurpose) {
      setLocalError(
        'Isi Nama Pengirim, Kepada / Tujuan, dan Inti Keperluan terlebih dahulu ya.'
      );
      return;
    }
    setLocalError(null);

    const payload: SuratInputPayload = {
      suratType: effSuratType,
      namaPengirim: effSender,
      jabatanPengirim: effSenderRole || undefined,
      tujuanNama: effRecipient,
      tujuanInstansi: effRecipientInst || undefined,
      kotaTanggal: effDate,
      intiKeperluan: effPurpose,
      butuhMeterai: effMeterai
    };

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi menyusun surat resmi yang rapi untukmu...',
      errorMessage: undefined
    }));

    try {
      const sig = hasSignature ? signatureDataUrl : undefined;
      let built;
      try {
        built = await buildSuratDocuments(payload, sig);
      } catch (err) {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          built = await buildSuratDocuments(payload, sig, token);
        } else {
          throw err;
        }
      }

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: built.pdfFileName,
          meta:
            built.reply ||
            `${built.data.perihal} (siap simpan PDF atau edit Word)`,
          primaryBlob: built.pdfBlob,
          primaryLabel: 'PDF',
          secondaryBlob: built.docxBlob,
          secondaryFileName: built.docxFileName,
          secondaryLabel: 'Word',
          chainActions: CHAIN_ACTIONS,
          ttlSeconds: 60
        }
      }));
      onAnnounce(`Berhasil! Surat ${built.pdfFileName} siap disimpan.`);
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
          err instanceof Error ? err.message : 'Gagal membuat surat resmi.'
      }));
    }
  };

  useEffect(() => {
    const p = msg.toolParams;
    const seq = msg.autoRunSeq || 0;
    if (!p && !seq) return;

    const nextType = p?.surat_type || suratType;
    const nextSender = p?.surat_sender?.trim() ? p.surat_sender : namaPengirim;
    const nextSenderRole = p?.surat_sender_role?.trim()
      ? p.surat_sender_role
      : jabatanPengirim;
    const nextRecipient = p?.surat_recipient?.trim()
      ? p.surat_recipient
      : tujuanNama;
    const nextRecipientInst = p?.surat_recipient_inst?.trim()
      ? p.surat_recipient_inst
      : tujuanInstansi;
    const nextDate = p?.surat_date?.trim() ? p.surat_date : kotaTanggal;
    const nextPurpose = p?.surat_purpose?.trim()
      ? p.surat_purpose
      : intiKeperluan;

    const nextPreset = SURAT_PRESETS.find((pr) => pr.id === nextType);
    const nextMeterai =
      p?.surat_meterai === 'ya'
        ? true
        : p?.surat_meterai === 'tidak'
          ? false
          : p?.surat_type && !meteraiTouched && nextPreset
            ? nextPreset.defaultMeterai
            : butuhMeterai;

    if (p?.surat_type) setSuratType(nextType);
    if (p?.surat_sender?.trim()) setNamaPengirim(nextSender);
    if (p?.surat_sender_role?.trim()) setJabatanPengirim(nextSenderRole);
    if (p?.surat_recipient?.trim()) setTujuanNama(nextRecipient);
    if (p?.surat_recipient_inst?.trim()) setTujuanInstansi(nextRecipientInst);
    if (p?.surat_date?.trim()) setKotaTanggal(nextDate);
    if (p?.surat_purpose?.trim()) setIntiKeperluan(nextPurpose);
    if (p?.surat_meterai === 'ya' || p?.surat_meterai === 'tidak') {
      setButuhMeterai(nextMeterai);
      setMeteraiTouched(true);
    } else if (p?.surat_type && !meteraiTouched && nextPreset) {
      setButuhMeterai(nextPreset.defaultMeterai);
    }

    if (
      seq > 0 &&
      lastAutoRunSeqRef.current !== seq &&
      !disabledByGuard &&
      nextSender.trim() &&
      nextRecipient.trim() &&
      nextPurpose.trim()
    ) {
      lastAutoRunSeqRef.current = seq;
      void handleBuildSurat({
        suratType: nextType,
        namaPengirim: nextSender,
        jabatanPengirim: nextSenderRole,
        tujuanNama: nextRecipient,
        tujuanInstansi: nextRecipientInst,
        kotaTanggal: nextDate,
        intiKeperluan: nextPurpose,
        butuhMeterai: nextMeterai
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msg.autoRunSeq, msg.toolParams]);

  return (
    <article className="tool-card" data-msg-card={msg.id}>
      <div
        className="pb-3 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2>Buat Surat Resmi</h2>
        <p className="tool-card-subtitle">
          Pilih jenis surat dan isi poin singkatnya. Hasilnya langsung rapi dalam
          format PDF siap cetak dan Word siap edit.
        </p>
      </div>

      <div className="mt-3">
        <span className="field-label">Jenis Surat</span>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Pilihan jenis surat resmi"
        >
          {SURAT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="preset-btn !py-2 !px-3.5 text-sm font-semibold"
              aria-pressed={suratType === preset.id}
              onClick={() => selectPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`surat-sender-${msg.id}`} className="field-label">
            Nama Pengirim
          </label>
          <input
            id={`surat-sender-${msg.id}`}
            type="text"
            value={namaPengirim}
            onChange={(e) => setNamaPengirim(e.target.value)}
            placeholder="Nama lengkap kamu"
            className="field-input"
          />
        </div>

        <div>
          <label htmlFor={`surat-role-${msg.id}`} className="field-label">
            Jabatan / Keterangan (opsional)
          </label>
          <input
            id={`surat-role-${msg.id}`}
            type="text"
            value={jabatanPengirim}
            onChange={(e) => setJabatanPengirim(e.target.value)}
            placeholder="Contoh: Staf Operasional / Mahasiswa"
            className="field-input"
          />
        </div>

        <div>
          <label htmlFor={`surat-to-${msg.id}`} className="field-label">
            Kepada (Penerima)
          </label>
          <input
            id={`surat-to-${msg.id}`}
            type="text"
            value={tujuanNama}
            onChange={(e) => setTujuanNama(e.target.value)}
            placeholder="Contoh: HRD / Kepala Bagian"
            className="field-input"
          />
        </div>

        <div>
          <label htmlFor={`surat-inst-${msg.id}`} className="field-label">
            Instansi / Perusahaan (opsional)
          </label>
          <input
            id={`surat-inst-${msg.id}`}
            type="text"
            value={tujuanInstansi}
            onChange={(e) => setTujuanInstansi(e.target.value)}
            placeholder="Contoh: PT Maju Bersama"
            className="field-input"
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor={`surat-date-${msg.id}`} className="field-label">
            Kota &amp; Tanggal
          </label>
          <input
            id={`surat-date-${msg.id}`}
            type="text"
            value={kotaTanggal}
            onChange={(e) => setKotaTanggal(e.target.value)}
            placeholder="Contoh: Jakarta, 21 Desember 2026"
            className="field-input"
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor={`surat-body-${msg.id}`} className="field-label">
            Inti Keperluan &amp; Detail
          </label>
          <textarea
            id={`surat-body-${msg.id}`}
            rows={3}
            value={intiKeperluan}
            onChange={(e) => setIntiKeperluan(e.target.value)}
            placeholder={activePreset.hint}
            className="field-input !min-h-[88px] py-2"
          />
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <label
          htmlFor={`surat-meterai-${msg.id}`}
          className="flex items-center gap-3 px-3 py-2 rounded-[10px] border min-h-[44px]"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <input
            id={`surat-meterai-${msg.id}`}
            type="checkbox"
            checked={butuhMeterai}
            onChange={(e) => {
              setMeteraiTouched(true);
              setButuhMeterai(e.target.checked);
            }}
            className="w-5 h-5 accent-[var(--accent)] shrink-0"
          />
          <span className="text-sm font-medium">
            Sertakan kotak penanda Meterai / e-Meterai
          </span>
        </label>

        <div
          className="rounded-[10px] border overflow-hidden"
          style={{
            background: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <button
            type="button"
            className="w-full px-3 py-2 min-h-[44px] flex items-center justify-between gap-2 text-left text-sm font-semibold"
            aria-expanded={showSignaturePad}
            onClick={() => setShowSignaturePad((v) => !v)}
          >
            <span>
              Tanda Tangan Langsung{' '}
              <span
                className="font-normal text-xs"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {hasSignature ? '(sudah terisi)' : '(opsional)'}
              </span>
            </span>
            <span className="text-xs" style={{ color: 'var(--accent)' }}>
              {showSignaturePad ? 'Tutup' : 'Buka Kotak'}
            </span>
          </button>

          <div
            hidden={!showSignaturePad}
            className="p-3 pt-2 border-t space-y-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-xs"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Tulis tanda tangan di kotak putih ini dengan jari atau mouse.
              </span>
              <button
                type="button"
                className="btn-secondary btn-sm shrink-0"
                onClick={handleClearSignature}
              >
                Ulangi
              </button>
            </div>
            <canvas
              ref={sigCanvasRef}
              width={420}
              height={140}
              aria-label="Kanvas tanda tangan langsung"
              className="w-full max-w-[420px] h-[130px] rounded-[8px] border block"
              style={{
                background: '#FDFCF9',
                borderColor: 'var(--border-control)',
                touchAction: 'none',
                cursor: 'crosshair'
              }}
              onPointerDown={handleSigPointerDown}
              onPointerMove={handleSigPointerMove}
              onPointerUp={handleSigPointerUp}
              onPointerCancel={handleSigPointerUp}
            />
          </div>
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

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="btn-primary w-full sm:w-auto"
          disabled={msg.status === 'loading' || disabledByGuard}
          onClick={() => void handleBuildSurat()}
        >
          Buatkan Surat
        </button>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleBuildSurat()}
        onChainAction={onChainAction}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
