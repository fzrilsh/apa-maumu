import QRCode from 'qrcode';
import type { QrOptions, QrResult } from '../types/tools';

function escapeWifiField(value: string): string {
  return value.replace(/([\\;,:""])/g, '\\$1');
}

function normalizePhone(rawPhone: string): string {
  let digits = rawPhone.replace(/[^\d]/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

export function buildQrPayload(options: QrOptions): string {
  switch (options.mode) {
    case 'url': {
      const trimmed = options.content.trim();
      if (!trimmed) {
        throw new Error('Masukkan tautan alamat web terlebih dahulu ya.');
      }
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
        return trimmed;
      }
      return `https://${trimmed}`;
    }
    case 'text': {
      const trimmed = options.content.trim();
      if (!trimmed) {
        throw new Error('Masukkan teks yang ingin dijadikan QR Code terlebih dahulu ya.');
      }
      return trimmed;
    }
    case 'whatsapp': {
      const digits = normalizePhone(options.phone || options.content || '');
      if (digits.length < 7) {
        throw new Error('Nomor WhatsApp belum lengkap. Contoh: 081234567890.');
      }
      const base = `https://wa.me/${digits}`;
      const msg = options.message?.trim();
      return msg ? `${base}?text=${encodeURIComponent(msg)}` : base;
    }
    case 'wifi': {
      const ssid = (options.ssid || options.content || '').trim();
      if (!ssid) {
        throw new Error('Nama jaringan WiFi (SSID) wajib diisi ya.');
      }
      const encryption = options.encryption || 'WPA';
      const password = options.password || '';
      if (encryption !== 'nopass' && !password) {
        throw new Error('Masukkan kata sandi WiFi atau pilih tanpa sandi.');
      }
      const hiddenPart = options.hidden ? 'H:true;' : '';
      const passPart = encryption !== 'nopass' ? `P:${escapeWifiField(password)};` : '';
      return `WIFI:T:${encryption};S:${escapeWifiField(ssid)};${passPart}${hiddenPart};`;
    }
    default: {
      throw new Error('Jenis QR Code belum dikenali.');
    }
  }
}

function dataUrlToBlob(dataUrl: string, mimeType: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Gagal membuat gambar QR Code.');
  }
  const base64 = dataUrl.slice(commaIdx + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function generateQrCode(options: QrOptions): Promise<QrResult> {
  const encodedPayload = buildQrPayload(options);
  const darkColor = options.darkColor || '#111111';
  const lightColor = options.lightColor || '#FFFFFF';
  const width = Math.min(1024, Math.max(128, Math.round(options.size || 512)));

  const commonOpts = {
    width,
    margin: 2,
    errorCorrectionLevel: 'M' as const,
    color: {
      dark: darkColor,
      light: lightColor
    }
  };

  const [svgString, pngDataUrl] = await Promise.all([
    QRCode.toString(encodedPayload, {
      ...commonOpts,
      type: 'svg'
    }),
    QRCode.toDataURL(encodedPayload, {
      ...commonOpts,
      type: 'image/png'
    })
  ]);

  const pngBlob = dataUrlToBlob(pngDataUrl, 'image/png');
  const suffix = options.mode;

  return {
    svgString,
    pngBlob,
    pngDataUrl,
    encodedPayload,
    fileNameSvg: `qr-code-${suffix}.svg`,
    fileNamePng: `qr-code-${suffix}.png`
  };
}
