import type { PreviewFilePayload } from '../types/app';

export function SamplePageSvg({
  kind = 'doc',
  size = 'thumb'
}: {
  kind?: 'cover' | 'idcard' | 'doc' | 'note' | 'signature';
  size?: 'thumb' | 'full';
}) {
  const width = size === 'full' ? 240 : undefined;
  const height = size === 'full' ? 300 : undefined;
  const className = size === 'full' ? '' : 'w-full h-full';

  if (kind === 'cover') {
    return (
      <svg
        viewBox="0 0 80 100"
        width={width}
        height={height}
        className={className}
        aria-hidden="true"
      >
        <rect width="80" height="100" fill="#E3F0EC" />
        <rect x="0" y="0" width="80" height="34" fill="#0F6B5B" />
        <rect x="12" y="46" width="56" height="6" rx="2" fill="#1C1B18" />
        <rect x="18" y="57" width="44" height="4" rx="2" fill="#57534A" />
        <circle cx="40" cy="80" r="9" fill="#0F6B5B" fillOpacity="0.22" />
        <path
          d="M37 83l6-6"
          stroke="#0F6B5B"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === 'note') {
    return (
      <svg
        viewBox="0 0 80 100"
        width={width}
        height={height}
        className={className}
        aria-hidden="true"
      >
        <rect width="80" height="100" fill="#FDFCF9" />
        <path d="M12 22h56M12 36h56M12 50h56M12 64h56M12 78h40" stroke="#DCD6C8" strokeWidth="1.5" />
        <rect x="14" y="14" width="38" height="4" rx="2" fill="#0F6B5B" />
        <rect x="14" y="28" width="46" height="4" rx="2" fill="#1C1B18" fillOpacity="0.7" />
        <rect x="14" y="42" width="50" height="4" rx="2" fill="#57534A" fillOpacity="0.7" />
        <rect x="14" y="56" width="34" height="4" rx="2" fill="#57534A" fillOpacity="0.7" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 80 100"
      width={width}
      height={height}
      className={className}
      aria-hidden="true"
    >
      <rect width="80" height="100" fill="#FDFCF9" />
      <rect x="14" y="14" width="36" height="5" rx="2" fill="#0F6B5B" />
      <rect x="14" y="26" width="52" height="3" rx="1.5" fill="#57534A" />
      <rect x="14" y="34" width="48" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="42" width="52" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="50" width="42" height="3" rx="1.5" fill="#DCD6C8" />
      <rect x="14" y="62" width="52" height="18" rx="2" fill="#ECE8DF" />
      <rect x="14" y="86" width="38" height="3" rx="1.5" fill="#DCD6C8" />
    </svg>
  );
}

export function FileThumbnailInner({ file }: { file: PreviewFilePayload }) {
  if (file.thumbnailDataUrl) {
    return (
      <img
        src={file.thumbnailDataUrl}
        alt={`Pratinjau ${file.name}`}
        width={48}
        height={60}
        className="w-full h-full object-cover"
      />
    );
  }
  if (file.previewUrl && file.mimeType.startsWith('image/')) {
    return (
      <img
        src={file.previewUrl}
        alt={`Pratinjau ${file.name}`}
        width={48}
        height={60}
        className="w-full h-full object-cover"
      />
    );
  }
  if (file.mimeType === 'application/pdf') {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center p-1"
        style={{ background: '#FCECEB', color: '#B42318' }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
        </svg>
        <span className="font-mono-tabular text-[0.6rem] font-bold mt-0.5">
          PDF
        </span>
      </div>
    );
  }
  if (file.textSnippet) {
    return (
      <div
        className="w-full h-full p-1.5 text-[0.42rem] leading-tight overflow-hidden text-left font-mono-tabular"
        style={{ background: '#FDFCF9', color: '#1C1B18' }}
      >
        {file.textSnippet}
      </div>
    );
  }
  return <SamplePageSvg kind={file.sampleKind || 'doc'} size="thumb" />;
}

export function FullFilePreview({ file }: { file: PreviewFilePayload }) {
  if (file.previewUrl && file.mimeType.startsWith('image/')) {
    return (
      <div
        className="rounded-[10px] border overflow-hidden flex items-center justify-center p-2"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <img
          src={file.previewUrl}
          alt={`Pratinjau penuh ${file.name}`}
          width={420}
          height={420}
          className="max-w-full max-h-[62dvh] w-auto h-auto object-contain rounded-[6px]"
        />
      </div>
    );
  }
  if (file.previewUrl && file.mimeType === 'application/pdf') {
    return (
      <iframe
        title={`Pratinjau PDF ${file.name}`}
        src={file.previewUrl}
        width="100%"
        height="480"
        className="w-full h-[62dvh] rounded-[10px] border"
        style={{
          borderColor: 'var(--border-subtle)',
          background: '#FDFCF9'
        }}
      />
    );
  }
  if (file.thumbnailDataUrl) {
    return (
      <div
        className="rounded-[10px] border overflow-hidden flex items-center justify-center p-2"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <img
          src={file.thumbnailDataUrl}
          alt={`Pratinjau halaman ${file.name}`}
          width={420}
          height={560}
          className="max-w-full max-h-[62dvh] w-auto h-auto object-contain rounded-[6px]"
        />
      </div>
    );
  }
  if (file.textSnippet) {
    return (
      <pre
        className="text-xs p-4 rounded-[10px] border whitespace-pre-wrap leading-relaxed font-mono-tabular max-h-[62dvh] overflow-y-auto"
        style={{
          background: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        {file.textSnippet}
      </pre>
    );
  }
  return (
    <div
      className="rounded-[10px] border p-6 flex flex-col items-center justify-center gap-3"
      style={{
        background: 'var(--bg-canvas)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      <div
        className="rounded-[8px] overflow-hidden border"
        style={{
          borderColor: 'var(--border-control)',
          boxShadow: '0 6px 18px rgba(28,27,24,0.08)'
        }}
      >
        <SamplePageSvg kind={file.sampleKind || 'doc'} size="full" />
      </div>
      <span className="text-xs text-center" style={{ color: 'var(--ink-secondary)' }}>
        Pratinjau berkas. Unggah foto atau PDF asli untuk melihat tampilan penuhnya.
      </span>
    </div>
  );
}
