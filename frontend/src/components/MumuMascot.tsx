import { useEffect, useRef } from 'react';

export type MumuMood =
  | 'ramah'
  | 'penasaran'
  | 'antusias'
  | 'fokus'
  | 'senang'
  | 'maaf';

export function MumuLogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      <path
        d="M8 5.5C8 4.12 9.12 3 10.5 3H22.5L29 9.5V30.5C29 31.88 27.88 33 26.5 33H10.5C9.12 33 8 31.88 8 30.5V5.5Z"
        fill="var(--bg-surface)"
        stroke="var(--ink-primary)"
        strokeWidth="2"
      />
      <path
        d="M22.5 3V8C22.5 8.83 23.17 9.5 24 9.5H29"
        fill="var(--bg-muted)"
        stroke="var(--ink-primary)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect x="4" y="8" width="9" height="12" rx="3" fill="var(--accent)" />
      <path
        d="M9.8 11.2L7.2 16.8"
        stroke="var(--accent-ink)"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="17.5" cy="19.5" r="1.4" fill="var(--ink-primary)" />
      <circle cx="23" cy="19.5" r="1.4" fill="var(--ink-primary)" />
      <path
        d="M18.6 23.2C19.6 24.2 21 24.2 22 23.2"
        stroke="var(--ink-primary)"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface MumuMascotProps {
  mood?: MumuMood;
  size?: number;
  className?: string;
  trackCursor?: boolean;
  svgId?: string;
}

export function MumuMascot({
  mood = 'ramah',
  size = 84,
  className = '',
  trackCursor = false,
  svgId
}: MumuMascotProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!trackCursor) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;

    let rafId = 0;
    let latestX = 0;
    let latestY = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (reduced.matches) return;
      latestX = e.clientX;
      latestY = e.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const svg = svgRef.current;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = latestX - cx;
        const dy = latestY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const clamped = Math.min(2.6, dist / 90);
        const ox = (dx / dist) * clamped;
        const oy = (dy / dist) * Math.min(2.1, clamped);
        document.documentElement.style.setProperty('--eye-x', `${ox.toFixed(2)}px`);
        document.documentElement.style.setProperty('--eye-y', `${oy.toFixed(2)}px`);
      });
    };

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      document.removeEventListener('pointermove', onPointerMove);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [trackCursor]);

  return (
    <svg
      ref={svgRef}
      id={svgId}
      width={size}
      height={size}
      viewBox="0 0 92 92"
      fill="none"
      data-mood={mood}
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="46" cy="84" rx="22" ry="3.5" fill="var(--border-subtle)" />
      <path
        d="M22 15C22 11.69 24.69 9 28 9H55.5L70 23.5V71C70 74.31 67.31 77 64 77H28C24.69 77 22 74.31 22 71V15Z"
        fill="var(--bg-surface)"
        stroke="var(--ink-primary)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M55.5 9V20C55.5 21.93 57.07 23.5 59 23.5H70"
        fill="var(--bg-muted)"
        stroke="var(--ink-primary)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M33 66H59"
        stroke="var(--border-subtle)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M38 71H54"
        stroke="var(--border-subtle)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect x="13" y="21" width="16" height="22" rx="5" fill="var(--accent)" />
      <path
        d="M23.2 26.8L18.8 37.2"
        stroke="var(--accent-ink)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="33.5" cy="54" r="3" fill="var(--mumu-cheek)" fillOpacity="0.55" />
      <circle cx="58.5" cy="54" r="3" fill="var(--mumu-cheek)" fillOpacity="0.55" />

      <g className="mumu-eyes-track">
        <g className="mumu-mood-layer mumu-mood-ramah">
          <circle
            cx="38"
            cy="48"
            r="4.5"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.2"
          />
          <circle
            cx="54"
            cy="48"
            r="4.5"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.2"
          />
          <circle className="mumu-pupil" cx="38" cy="48" r="2.4" fill="var(--ink-primary)" />
          <circle className="mumu-pupil" cx="54" cy="48" r="2.4" fill="var(--ink-primary)" />
          <path
            d="M42 56.5C44.2 59 47.8 59 50 56.5"
            stroke="var(--ink-primary)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>

        <g className="mumu-mood-layer mumu-mood-penasaran">
          <circle
            cx="38"
            cy="47.5"
            r="5"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.3"
          />
          <circle
            cx="54"
            cy="48"
            r="4.3"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.3"
          />
          <circle className="mumu-pupil" cx="38" cy="47.5" r="2.5" fill="var(--ink-primary)" />
          <circle className="mumu-pupil" cx="54" cy="48" r="2.3" fill="var(--ink-primary)" />
          <path
            d="M33.5 40.5C35.5 39 38.5 39 41 40.5"
            stroke="var(--ink-primary)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle
            cx="46"
            cy="57.2"
            r="2"
            fill="none"
            stroke="var(--ink-primary)"
            strokeWidth="2"
          />
        </g>

        <g className="mumu-mood-layer mumu-mood-antusias">
          <circle
            cx="38"
            cy="47"
            r="5.3"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.4"
          />
          <circle
            cx="54"
            cy="47"
            r="5.3"
            fill="var(--bg-canvas)"
            stroke="var(--ink-primary)"
            strokeWidth="1.4"
          />
          <circle className="mumu-pupil" cx="38" cy="47" r="2.7" fill="var(--ink-primary)" />
          <circle className="mumu-pupil" cx="54" cy="47" r="2.7" fill="var(--ink-primary)" />
          <path d="M40.5 55.5C43.5 60.5 48.5 60.5 51.5 55.5Z" fill="var(--accent)" />
          <path
            d="M40.5 55.5C43.5 60.5 48.5 60.5 51.5 55.5"
            stroke="var(--ink-primary)"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </g>
      </g>

      <g className="mumu-mood-layer mumu-mood-senang">
        <path
          d="M34.5 48.5C36 45 39.5 45 41 48.5"
          stroke="var(--ink-primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M51 48.5C52.5 45 56 45 57.5 48.5"
          stroke="var(--ink-primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M41 55.5C43.8 60 48.2 60 51 55.5"
          stroke="var(--ink-primary)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </g>

      <g className="mumu-mood-layer mumu-mood-fokus">
        <path
          d="M34.5 48H41"
          stroke="var(--ink-primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M51 48H57.5"
          stroke="var(--ink-primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M43 56.5H49"
          stroke="var(--ink-primary)"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </g>

      <g className="mumu-mood-layer mumu-mood-maaf">
        <circle cx="38" cy="49" r="2.6" fill="var(--ink-primary)" />
        <circle cx="54" cy="49" r="2.6" fill="var(--ink-primary)" />
        <path
          d="M34 43.5L40.5 42"
          stroke="var(--ink-primary)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M58 43.5L51.5 42"
          stroke="var(--ink-primary)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M43 58.2C44.8 56.2 47.2 56.2 49 58.2"
          stroke="var(--ink-primary)"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </g>

      <path
        className="mumu-hand"
        d="M70 58C76 56 79 51 77 46"
        stroke="var(--ink-primary)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
