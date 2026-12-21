import type { AppStatusResponse } from '../types/tools';
import { MumuMascot } from './MumuMascot';

interface GlobalGuardBannerProps {
  status: AppStatusResponse;
}

export function GlobalGuardBanner({ status }: GlobalGuardBannerProps) {
  if (!status.vpn_blocked && !status.ai_global_exhausted) {
    return null;
  }

  return (
    <div id="global-guard-banner" className="px-4 sm:px-6 lg:px-0 pt-3">
      <div className="max-w-[680px] mx-auto space-y-2">
        {status.vpn_blocked && (
          <div className="status-banner danger items-center" role="alert">
            <div className="shrink-0">
              <MumuMascot mood="maaf" size={42} />
            </div>
            <div>
              <strong className="block">Matikan VPN dulu ya</strong>
              <span>
                Supaya aplikasi ini tetap gratis buat semua orang, matikan VPN
                atau proxy sebelum memakai alat di sini.
              </span>
            </div>
          </div>
        )}

        {!status.vpn_blocked && status.ai_global_exhausted && (
          <div className="status-banner warn items-center" role="status">
            <div className="shrink-0">
              <MumuMascot mood="maaf" size={42} />
            </div>
            <div>
              <strong className="block">
                {status.ai_message ||
                  `Kuota pemakaian global sudah habis, kembali lagi ${status.ai_retry_after || 'nanti'}`}
              </strong>
              <span>
                Fitur AI (Bikin CV, Bikin Surat, Rapikan Tabel, dan obrolan
                bebas) lagi istirahat sebentar. Alat lain seperti PDF, Scan
                Dokumen, Rapikan Word, Berkas Lamaran, Pas Foto, Kecilin File,
                Salin Teks, dan QR Code tetap bisa dipakai.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
