import { useEffect, useRef, useState } from 'react';
import type {
  AppStatusResponse,
  QrMode,
  QuotaSnapshot
} from '../../types/tools';
import type { ToolCardMessage } from '../../types/app';
import { ApiError, authorizeQuota } from '../../lib/api';
import { generateQrCode } from '../../tools';
import { ResultCard } from '../ResultCard';

interface QrToolCardProps {
  msg: ToolCardMessage;
  status: AppStatusResponse;
  initialText?: string;
  onUpdateMessage: (
    msgId: string,
    updater: (prev: ToolCardMessage) => ToolCardMessage
  ) => void;
  onQuotaUpdated: (q: QuotaSnapshot) => void;
  onVpnBlocked: (reason?: string) => void;
  onRequestTurnstile: () => Promise<string | undefined>;
  onDeleteResult: (msgId: string) => void;
  onAnnounce: (text: string) => void;
}

export function QrToolCard({
  msg,
  status,
  initialText,
  onUpdateMessage,
  onQuotaUpdated,
  onVpnBlocked,
  onRequestTurnstile,
  onDeleteResult,
  onAnnounce
}: QrToolCardProps) {
  const [mode, setMode] = useState<QrMode>('url');
  const [content, setContent] = useState(
    initialText || 'https://apamaumu.fazrilsh.com'
  );
  const [phone, setPhone] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [ssid, setSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [encryption, setEncryption] = useState<'WPA' | 'WEP' | 'nopass'>('WPA');
  const [darkColor, setDarkColor] = useState('#1C1B18');
  const lastAutoRunSeqRef = useRef<number>(0);

  const handleGenerateQr = async (override?: {
    mode?: QrMode;
    content?: string;
    phone?: string;
    waMessage?: string;
    ssid?: string;
    wifiPass?: string;
    encryption?: 'WPA' | 'WEP' | 'nopass';
    darkColor?: string;
  }) => {
    const effMode = override?.mode ?? mode;
    const effContent = override?.content ?? content;
    const effPhone = override?.phone ?? phone;
    const effWaMessage = override?.waMessage ?? waMessage;
    const effSsid = override?.ssid ?? ssid;
    const effWifiPass = override?.wifiPass ?? wifiPass;
    const effEncryption = override?.encryption ?? encryption;
    const effDarkColor = override?.darkColor ?? darkColor;

    if (effMode === 'url' || effMode === 'text') {
      if (!effContent.trim()) {
        onUpdateMessage(msg.id, (prev) => ({
          ...prev,
          status: 'error',
          errorMessage: 'Isi tautan atau teks dulu ya sebelum membuat QR.'
        }));
        return;
      }
    } else if (effMode === 'whatsapp' && !effPhone.trim()) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage: 'Isi nomor WhatsApp tujuan dulu ya.'
      }));
      return;
    } else if (effMode === 'wifi' && !effSsid.trim()) {
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage: 'Isi nama WiFi (SSID) dulu ya.'
      }));
      return;
    }

    onUpdateMessage(msg.id, (prev) => ({
      ...prev,
      status: 'loading',
      loadingLabel: 'Lagi bikin gambar QR Code kamu...',
      errorMessage: undefined
    }));

    try {
      const authRes = await authorizeQuota({
        tool: 'qr',
        size_bytes: 0
      }).catch(async (err) => {
        if (err instanceof ApiError && err.turnstileRequired) {
          const token = await onRequestTurnstile();
          return authorizeQuota({
            tool: 'qr',
            size_bytes: 0,
            turnstile_token: token
          });
        }
        throw err;
      });
      onQuotaUpdated(authRes.quota);

      const res = await generateQrCode({
        mode: effMode,
        content: effContent.trim(),
        phone: effPhone.trim(),
        message: effWaMessage.trim(),
        ssid: effSsid.trim(),
        password: effWifiPass,
        encryption: effEncryption,
        darkColor: effDarkColor,
        lightColor: '#FDFCF9',
        size: 512
      });

      const svgBlob = new Blob([res.svgString], {
        type: 'image/svg+xml;charset=utf-8'
      });

      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'done',
        result: {
          fileName: res.fileNamePng,
          meta: `Isi: ${res.encodedPayload}`,
          primaryBlob: res.pngBlob,
          primaryLabel: 'PNG',
          secondaryBlob: svgBlob,
          secondaryFileName: res.fileNameSvg,
          secondaryLabel: 'SVG',
          canCopyImage: true,
          svgPreview: `<div class="rounded-[8px] border p-2 bg-[#FDFCF9] inline-flex w-36 h-36 [&>svg]:w-full [&>svg]:h-full">${res.svgString}</div>`,
          ttlSeconds: 60
        }
      }));
      onAnnounce('Berhasil! QR Code siap disimpan sebagai PNG atau SVG.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VPN_OR_TOR_BLOCKED') {
        onVpnBlocked(err.message);
      }
      onUpdateMessage(msg.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Gagal membuat QR Code.'
      }));
    }
  };

  useEffect(() => {
    const p = msg.toolParams;
    const seq = msg.autoRunSeq || 0;
    if (!p && !seq) return;

    const nextMode = p?.qr_mode || mode;
    const nextContent = p?.qr_content ?? content;
    const nextPhone = p?.qr_phone ?? phone;
    const nextWaMessage = p?.qr_message ?? waMessage;
    const nextSsid = p?.qr_ssid ?? ssid;
    const nextWifiPass = p?.qr_password ?? wifiPass;
    const nextEncryption = p?.qr_encryption ?? encryption;
    const nextDarkColor =
      p?.qr_color === 'hijau'
        ? '#0F6B5B'
        : p?.qr_color === 'hitam'
          ? '#1C1B18'
          : darkColor;

    if (p?.qr_mode) setMode(p.qr_mode);
    if (p?.qr_content !== undefined && p.qr_content !== '') {
      setContent(p.qr_content);
    }
    if (p?.qr_phone !== undefined && p.qr_phone !== '') {
      setPhone(p.qr_phone);
    }
    if (p?.qr_message !== undefined && p.qr_message !== '') {
      setWaMessage(p.qr_message);
    }
    if (p?.qr_ssid !== undefined && p.qr_ssid !== '') {
      setSsid(p.qr_ssid);
    }
    if (p?.qr_password !== undefined && p.qr_password !== '') {
      setWifiPass(p.qr_password);
    }
    if (p?.qr_encryption) setEncryption(p.qr_encryption);
    if (p?.qr_color) setDarkColor(nextDarkColor);

    if (seq > 0 && lastAutoRunSeqRef.current !== seq) {
      lastAutoRunSeqRef.current = seq;
      void handleGenerateQr({
        mode: nextMode,
        content: nextContent,
        phone: nextPhone,
        waMessage: nextWaMessage,
        ssid: nextSsid,
        wifiPass: nextWifiPass,
        encryption: nextEncryption,
        darkColor: nextDarkColor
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
        <h2>Bikin QR Code</h2>
        <p className="tool-card-subtitle">
          Tempel tautan, teks, WhatsApp, atau WiFi jadi gambar QR siap pindai.
        </p>
      </div>

      <div className="mt-3 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="Jenis QR Code">
          {(
            [
              { id: 'url', label: 'Tautan URL' },
              { id: 'text', label: 'Teks Bebas' },
              { id: 'whatsapp', label: 'WhatsApp' },
              { id: 'wifi', label: 'WiFi' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              className="preset-btn text-center !py-2 text-xs font-semibold"
              aria-pressed={mode === tab.id}
              onClick={() => setMode(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(mode === 'url' || mode === 'text') && (
          <div>
            <label htmlFor={`qr-content-${msg.id}`} className="field-label">
              {mode === 'url' ? 'Alamat Tautan (URL)' : 'Isi Teks'}
            </label>
            <input
              id={`qr-content-${msg.id}`}
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                mode === 'url' ? 'https://...' : 'Tulis pesan atau catatan...'
              }
              className="field-input"
            />
          </div>
        )}

        {mode === 'whatsapp' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor={`qr-wa-phone-${msg.id}`} className="field-label">
                Nomor WhatsApp
              </label>
              <input
                id={`qr-wa-phone-${msg.id}`}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="081234567890"
                className="field-input"
              />
            </div>
            <div>
              <label htmlFor={`qr-wa-msg-${msg.id}`} className="field-label">
                Pesan Otomatis (opsional)
              </label>
              <input
                id={`qr-wa-msg-${msg.id}`}
                type="text"
                value={waMessage}
                onChange={(e) => setWaMessage(e.target.value)}
                placeholder="Halo, saya mau tanya..."
                className="field-input"
              />
            </div>
          </div>
        )}

        {mode === 'wifi' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor={`qr-wifi-ssid-${msg.id}`} className="field-label">
                Nama WiFi
              </label>
              <input
                id={`qr-wifi-ssid-${msg.id}`}
                type="text"
                value={ssid}
                onChange={(e) => setSsid(e.target.value)}
                placeholder="WiFi Rumah"
                className="field-input"
              />
            </div>
            <div>
              <label htmlFor={`qr-wifi-pass-${msg.id}`} className="field-label">
                Kata Sandi WiFi
              </label>
              <input
                id={`qr-wifi-pass-${msg.id}`}
                type="text"
                value={wifiPass}
                disabled={encryption === 'nopass'}
                onChange={(e) => setWifiPass(e.target.value)}
                placeholder="Sandi WiFi"
                className="field-input"
              />
            </div>
            <div>
              <label htmlFor={`qr-wifi-enc-${msg.id}`} className="field-label">
                Keamanan
              </label>
              <select
                id={`qr-wifi-enc-${msg.id}`}
                value={encryption}
                onChange={(e) =>
                  setEncryption(e.target.value as 'WPA' | 'WEP' | 'nopass')
                }
                className="field-input"
              >
                <option value="WPA">WPA / WPA2</option>
                <option value="WEP">WEP</option>
                <option value="nopass">Tanpa Sandi</option>
              </select>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Warna QR:</span>
            <button
              type="button"
              className="preset-btn !min-h-[44px] !py-1.5 !px-3 text-xs font-medium"
              aria-pressed={darkColor === '#1C1B18'}
              onClick={() => setDarkColor('#1C1B18')}
            >
              Hitam
            </button>
            <button
              type="button"
              className="preset-btn !min-h-[44px] !py-1.5 !px-3 text-xs font-medium"
              aria-pressed={darkColor === '#0F6B5B'}
              onClick={() => setDarkColor('#0F6B5B')}
            >
              Hijau Pandan
            </button>
          </div>

          <button
            type="button"
            className="btn-primary w-full sm:w-auto"
            disabled={msg.status === 'loading' || status.vpn_blocked}
            onClick={() => void handleGenerateQr()}
          >
            Buat QR Code
          </button>
        </div>
      </div>

      <ResultCard
        msg={msg}
        onDeleteNow={onDeleteResult}
        onRetry={() => void handleGenerateQr()}
        onAnnounce={onAnnounce}
      />
    </article>
  );
}
