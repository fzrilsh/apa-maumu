import { useEffect, useRef } from 'react';
import type { CvInputPayload, PdfPageItem } from '../types/tools';
import type { ToolCardMessage, WorkbenchPayload } from '../types/app';
import { formatBytesCompact } from '../lib/toolRegistry';
import { FullFilePreview } from './FileThumbnail';
import { PdfReorderList } from './tools/PdfReorderList';
import type { PasPhotoState } from './tools/PasPhotoToolCard';

interface WorkbenchPanelProps {
  workbench: WorkbenchPayload | null;
  isDesktop: boolean;
  pdfPages: PdfPageItem[];
  cvInput: CvInputPayload;
  activeMsg?: ToolCardMessage;
  photoState: PasPhotoState;
  onMovePdfPage: (pageId: string, direction: 'up' | 'down') => void;
  onReorderPdfIndex: (pageId: string, targetIndex: number) => void;
  onRotatePdfPage?: (pageId: string) => void;
  onDuplicatePdfPage?: (pageId: string) => void;
  onRemovePdfPage?: (pageId: string) => void;
  onOpenWorkbench: (payload: WorkbenchPayload) => void;
  onClose: () => void;
}

export function WorkbenchPanel({
  workbench,
  isDesktop,
  pdfPages,
  cvInput,
  activeMsg,
  photoState,
  onMovePdfPage,
  onReorderPdfIndex,
  onRotatePdfPage,
  onDuplicatePdfPage,
  onRemovePdfPage,
  onOpenWorkbench,
  onClose
}: WorkbenchPanelProps) {
  const sheetDialogRef = useRef<HTMLDialogElement | null>(null);

  const showMobileSheet = Boolean(workbench && !isDesktop);

  useEffect(() => {
    const dialog = sheetDialogRef.current;
    if (!dialog) return;
    if (showMobileSheet && !dialog.open) {
      dialog.showModal();
    } else if (!showMobileSheet && dialog.open) {
      dialog.close();
    }
  }, [showMobileSheet]);

  useEffect(() => {
    const dialog = sheetDialogRef.current;
    if (!dialog) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  let title = 'Tampilan Penuh';
  let subtitle = '';

  if (workbench?.type === 'file-preview') {
    title = 'Pratinjau File';
    subtitle = workbench.file.name;
  } else if (workbench?.type === 'pdf') {
    title = 'Urutkan Halaman PDF';
    subtitle = 'Geser atau pakai tombol panah';
  } else if (workbench?.type === 'word') {
    title = 'Tampilan Margin Word';
    subtitle = `${workbench.config.label} (${workbench.config.paper})`;
  } else if (workbench?.type === 'cv') {
    title = 'Tampilan CV Kerja';
    subtitle = 'Format 1 kolom rapi siap kirim';
  } else if (workbench?.type === 'pas-photo') {
    title = 'Tampilan Pas Foto';
    const bgName = photoState.bgColor === '#DB1514' ? 'Merah' : 'Biru';
    subtitle = `Ukuran ${photoState.ratio} cm, latar ${bgName}`;
  }

  const renderContent = () => {
    if (!workbench) return null;

    if (workbench.type === 'file-preview') {
      const f = workbench.file;
      const matchedPdfPage = f.pageId
        ? pdfPages.find((p) => p.id === f.pageId)
        : undefined;
      return (
        <div className="flex flex-col gap-3">
          <FullFilePreview file={f} pdfPage={matchedPdfPage} />
          <div
            className="flex items-center justify-between gap-2 text-xs"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <span
              className="truncate font-medium"
              style={{ color: 'var(--ink-primary)' }}
            >
              {f.name}
            </span>
            <span className="font-mono-tabular shrink-0">
              {formatBytesCompact(f.sizeBytes)}
            </span>
          </div>
          {workbench.backToPdf && (
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={() =>
                onOpenWorkbench({ type: 'pdf', msgId: workbench.msgId })
              }
            >
              Kembali ke Urutan Halaman
            </button>
          )}
        </div>
      );
    }

    if (workbench.type === 'pdf') {
      return (
        <div>
          <p
            className="text-xs mb-3 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Ketuk pratinjau halaman untuk memperbesar, putar, duplikat, atau
            geser untuk mengatur urutan.
          </p>
          <PdfReorderList
            pages={pdfPages}
            onMove={onMovePdfPage}
            onReorderToIndex={onReorderPdfIndex}
            onRotate={onRotatePdfPage}
            onDuplicate={onDuplicatePdfPage}
            onRemove={onRemovePdfPage}
            onPreview={(file) =>
              onOpenWorkbench({
                type: 'file-preview',
                msgId: workbench.msgId,
                file,
                backToPdf: true
              })
            }
          />
        </div>
      );
    }

    if (workbench.type === 'word') {
      const c = workbench.config;
      return (
        <div>
          <p
            className="text-xs mb-4 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Gambaran batas tepi kertas{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>{c.label}</strong>{' '}
            ukuran {c.paper}.
          </p>
          <div
            className="mx-auto max-w-[310px] aspect-[210/297] rounded-[6px] border relative p-6 flex flex-col"
            style={{
              background: '#FDFCF9',
              color: '#1C1B18',
              borderColor: 'var(--border-control)'
            }}
          >
            <div
              className="flex-1 border border-dashed relative flex flex-col justify-between p-3 text-[0.7rem]"
              style={{
                borderColor: '#0F6B5B',
                margin: `${Math.min(26, c.topCm * 4)}px ${Math.min(22, c.rightCm * 4)}px ${Math.min(26, c.bottomCm * 4)}px ${Math.min(26, c.leftCm * 4)}px`
              }}
            >
              <span className="font-medium" style={{ color: '#0F6B5B' }}>
                {c.fontFamily} {c.fontSizePt}
              </span>
              <div className="space-y-1.5 my-2">
                <div className="h-1.5 w-3/4 rounded" style={{ background: '#DCD6C8' }} />
                <div className="h-1.5 w-full rounded" style={{ background: '#DCD6C8' }} />
                <div className="h-1.5 w-full rounded" style={{ background: '#DCD6C8' }} />
                <div className="h-1.5 w-5/6 rounded" style={{ background: '#DCD6C8' }} />
              </div>
              <span className="font-mono-tabular text-[0.65rem]" style={{ color: '#57534A' }}>
                Spasi {c.lineSpacing}
              </span>
            </div>
            <span
              className="absolute top-1.5 left-1/2 -translate-x-1/2 font-mono-tabular text-[0.65rem] px-1 rounded"
              style={{ background: '#FDFCF9', color: '#0F6B5B' }}
            >
              Atas {c.topCm} cm
            </span>
            <span
              className="absolute bottom-1.5 left-1/2 -translate-x-1/2 font-mono-tabular text-[0.65rem] px-1 rounded"
              style={{ background: '#FDFCF9', color: '#0F6B5B' }}
            >
              Bawah {c.bottomCm} cm
            </span>
            <span
              className="absolute left-1.5 top-1/2 -translate-y-1/2 font-mono-tabular text-[0.65rem] px-1 rounded"
              style={{ background: '#FDFCF9', color: '#0F6B5B' }}
            >
              {c.leftCm}cm
            </span>
            <span
              className="absolute right-1.5 top-1/2 -translate-y-1/2 font-mono-tabular text-[0.65rem] px-1 rounded"
              style={{ background: '#FDFCF9', color: '#0F6B5B' }}
            >
              {c.rightCm}cm
            </span>
          </div>
        </div>
      );
    }

    if (workbench.type === 'cv') {
      const structured = activeMsg?.cvResult?.structuredData;
      return (
        <div>
          <p
            className="text-xs mb-3 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Tampilan CV 1 kolom rapi yang langsung mudah dibaca HRD maupun
            sistem lamaran kerja.
          </p>
          <div
            className="rounded-[8px] border p-5 space-y-4 text-left"
            style={{
              background: '#FDFCF9',
              color: '#1C1B18',
              borderColor: 'var(--border-control)',
              fontFamily: 'Georgia, serif'
            }}
          >
            <div className="border-b pb-2.5" style={{ borderColor: '#1C1B18' }}>
              <div className="text-lg font-bold tracking-tight">
                {structured?.fullName || cvInput.fullName.trim() || '[Nama Lengkap Kamu]'}
              </div>
              <div className="text-xs mt-0.5" style={{ color: '#57534A' }}>
                {[
                  structured?.roleTitle || cvInput.roleTitle.trim() || '[Pekerjaan yang Dilamar]',
                  structured?.email || cvInput.email || '',
                  structured?.phone || cvInput.phone || '',
                  structured?.location || cvInput.location || '',
                  structured?.linkedinOrPortfolio || cvInput.linkedinOrPortfolio || ''
                ]
                  .filter(Boolean)
                  .join(' | ')}
              </div>
            </div>

            {structured?.summary && (
              <div>
                <div className="text-xs font-bold uppercase tracking-wide mb-1">
                  Ringkasan Profil
                </div>
                <p className="text-xs leading-relaxed">{structured.summary}</p>
              </div>
            )}

            {structured?.educationFirst &&
              structured.education &&
              structured.education.length > 0 && (
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide mb-1">
                    Pendidikan
                  </div>
                  <div className="space-y-1.5">
                    {structured.education.map((edu, i) => (
                      <div key={`edu-first-${i}`} className="text-xs">
                        <div className="font-semibold">
                          {edu.degree} - {edu.institution}{' '}
                          {edu.period && (
                            <span style={{ color: '#57534A' }}>({edu.period})</span>
                          )}
                        </div>
                        {edu.details && (
                          <div style={{ color: '#57534A' }}>{edu.details}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            <div>
              <div className="text-xs font-bold uppercase tracking-wide mb-1">
                {structured ? 'Pengalaman Kerja' : 'Pengalaman & Pendidikan'}
              </div>
              {structured ? (
                <div className="space-y-2.5">
                  {structured.experiences.map((exp, i) => (
                    <div key={i} className="text-xs">
                      <div className="font-semibold">
                        {exp.role} - {exp.company}{' '}
                        {exp.period && (
                          <span style={{ color: '#57534A' }}>({exp.period})</span>
                        )}
                      </div>
                      <ul className="list-disc pl-4 mt-1 space-y-0.5">
                        {exp.bullets.map((b, bi) => (
                          <li key={bi}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs leading-relaxed whitespace-pre-line">
                  {cvInput.rawExperienceText.trim() ||
                    (cvInput.existingCvText?.trim()
                      ? '[Isi dari file CV yang kamu unggah siap dirapikan saat kamu ketuk Buatkan CV.]'
                      : '[Isi pengalamanmu atau unggah file CV di kartu sebelah untuk melihat hasilnya di sini.]')}
                </p>
              )}
            </div>

            {structured?.projects && structured.projects.length > 0 && (
              <div>
                <div className="text-xs font-bold uppercase tracking-wide mb-1">
                  Proyek Unggulan
                </div>
                <div className="space-y-2">
                  {structured.projects.map((proj, i) => (
                    <div key={i} className="text-xs">
                      <div className="font-semibold">
                        {proj.name}
                        {proj.techOrRole ? ` (${proj.techOrRole})` : ''}
                        {proj.period ? (
                          <span style={{ color: '#57534A' }}> | {proj.period}</span>
                        ) : null}
                      </div>
                      {proj.link && (
                        <div className="text-[0.7rem]" style={{ color: '#57534A' }}>
                          {proj.link}
                        </div>
                      )}
                      {proj.bullets.length > 0 && (
                        <ul className="list-disc pl-4 mt-1 space-y-0.5">
                          {proj.bullets.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!structured?.educationFirst &&
              structured?.education &&
              structured.education.length > 0 && (
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide mb-1">
                    Pendidikan
                  </div>
                  <div className="space-y-1.5">
                    {structured.education.map((edu, i) => (
                      <div key={`edu-${i}`} className="text-xs">
                        <div className="font-semibold">
                          {edu.degree} - {edu.institution}{' '}
                          {edu.period && (
                            <span style={{ color: '#57534A' }}>({edu.period})</span>
                          )}
                        </div>
                        {edu.details && (
                          <div style={{ color: '#57534A' }}>{edu.details}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            <div>
              <div className="text-xs font-bold uppercase tracking-wide mb-1">
                Keahlian
              </div>
              {structured?.skillGroups && structured.skillGroups.length > 0 ? (
                <div className="space-y-1 text-xs leading-relaxed">
                  {structured.skillGroups.map((grp, i) => (
                    <div key={i}>
                      <strong>{grp.category}:</strong>{' '}
                      {grp.items.join(', ')}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs leading-relaxed">
                  {structured
                    ? structured.skills.join(', ')
                    : cvInput.rawSkillsText.trim() || '[Keahlian utama kamu]'}
                </p>
              )}
            </div>

            {structured?.certifications && structured.certifications.length > 0 && (
              <div>
                <div className="text-xs font-bold uppercase tracking-wide mb-1">
                  Sertifikasi
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-xs">
                  {structured.certifications.map((cert, i) => (
                    <li key={i}>{cert}</li>
                  ))}
                </ul>
              </div>
            )}

            {structured?.achievements && structured.achievements.length > 0 && (
              <div>
                <div className="text-xs font-bold uppercase tracking-wide mb-1">
                  Prestasi &amp; Penghargaan
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-xs">
                  {structured.achievements.map((ach, i) => (
                    <li key={i}>{ach}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (workbench.type === 'pas-photo') {
      const bgName = photoState.bgColor === '#DB1514' ? 'Merah' : 'Biru';
      const resultImg =
        activeMsg?.result?.previewImageUrl || photoState.previewUrl;
      return (
        <div>
          <p
            className="text-xs mb-4 leading-relaxed"
            style={{ color: 'var(--ink-secondary)' }}
          >
            Tampilan cetak ukuran{' '}
            <strong style={{ color: 'var(--ink-primary)' }}>
              {photoState.ratio} cm
            </strong>{' '}
            dengan latar warna {bgName}.
          </p>
          <div className="flex justify-center">
            <div
              className="rounded-[10px] overflow-hidden border flex items-end justify-center"
              style={{
                width: 210,
                aspectRatio: photoState.ratio === '3x4' ? '3 / 4' : '4 / 6',
                background: photoState.bgColor,
                borderColor: 'var(--border-control)'
              }}
            >
              {resultImg ? (
                <img
                  src={resultImg}
                  alt="Tampilan penuh pas foto kamu"
                  width={210}
                  height={photoState.ratio === '3x4' ? 280 : 315}
                  className="w-full h-full object-cover"
                />
              ) : (
                <svg width="160" height="200" viewBox="0 0 86 106" aria-hidden="true">
                  <circle cx="43" cy="36" r="18" fill="#FDFCF9" fillOpacity="0.9" />
                  <path
                    d="M12 106c0-20 14-34 31-34s31 14 31 34"
                    fill="#FDFCF9"
                    fillOpacity="0.9"
                  />
                </svg>
              )}
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <>
      <aside
        id="desktop-workbench"
        className="desktop-workbench"
        aria-label="Panel pratinjau dan atur tampilan"
      >
        <div
          className="flex items-center justify-between gap-2 px-5 h-[56px] border-b shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <h2 id="desktop-panel-title" className="text-[0.9375rem] font-semibold truncate">
              {title}
            </h2>
            <p
              id="desktop-panel-subtitle"
              className="text-xs truncate"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            id="desktop-panel-close"
            onClick={onClose}
            className="btn-icon"
            aria-label="Tutup panel"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div id="desktop-panel-body" className="flex-1 overflow-y-auto p-5">
          {renderContent()}
        </div>
      </aside>

      <dialog
        ref={sheetDialogRef}
        id="mobile-sheet-dialog"
        className="mobile-sheet"
        onClose={onClose}
        aria-labelledby="mobile-sheet-title"
      >
        <div
          className="flex items-center justify-between gap-2 px-4 py-3 border-b shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <h2 id="mobile-sheet-title" className="text-base font-semibold truncate">
              {title}
            </h2>
            <p
              id="mobile-sheet-subtitle"
              className="text-xs truncate"
              style={{ color: 'var(--ink-secondary)' }}
            >
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon"
            aria-label="Tutup panel bawah"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div id="mobile-sheet-body" className="flex-1 overflow-y-auto p-4">
          {renderContent()}
        </div>
      </dialog>
    </>
  );
}
