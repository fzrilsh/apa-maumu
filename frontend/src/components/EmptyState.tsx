import { useEffect, useState } from 'react';
import type { AppStatusResponse, ToolId } from '../types/tools';
import {
  TOOL_GROUPS,
  TOOLS,
  getToolBlockReason,
  MUMU_TIPS
} from '../lib/toolRegistry';
import { MumuMascot, type MumuMood } from './MumuMascot';
import { ToolIcon } from './ToolIcon';

export interface MumuReactionOverride {
  mood: MumuMood;
  speech: string;
  tilt: '' | 'left' | 'right' | 'down';
  tone?: 'default' | 'warn' | 'danger';
}

interface EmptyStateProps {
  status: AppStatusResponse;
  reactionOverride: MumuReactionOverride | null;
  onSelectTool: (toolId: ToolId) => void;
  onAnnounce: (text: string) => void;
}

export function EmptyState({
  status,
  reactionOverride,
  onSelectTool,
  onAnnounce
}: EmptyStateProps) {
  const [tipIndex, setTipIndex] = useState(0);
  const [isPoking, setIsPoking] = useState(false);
  const [hoverReaction, setHoverReaction] =
    useState<MumuReactionOverride | null>(null);

  useEffect(() => {
    if (!isPoking) return;
    const timer = window.setTimeout(() => {
      setIsPoking(false);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isPoking]);

  let baseMood: MumuMood = 'ramah';
  let baseSpeech = MUMU_TIPS[tipIndex];
  let baseTone: 'default' | 'warn' | 'danger' = 'default';

  if (status.vpn_blocked) {
    baseMood = 'maaf';
    baseSpeech = 'Matikan VPN dulu supaya kita bisa mulai ya.';
    baseTone = 'danger';
  } else if (status.ai_global_exhausted) {
    baseMood = 'maaf';
    baseSpeech = 'Alat kode seperti PDF & Pas Foto tetap siap kok!';
    baseTone = 'warn';
  }

  const activeReaction = reactionOverride || hoverReaction;
  const mood: MumuMood = isPoking
    ? status.vpn_blocked
      ? 'maaf'
      : 'senang'
    : activeReaction?.mood || baseMood;
  const speech = activeReaction?.speech || baseSpeech;
  const tilt = activeReaction?.tilt || '';
  const tone = activeReaction?.tone || baseTone;

  const handlePoke = () => {
    const nextIdx = (tipIndex + 1) % MUMU_TIPS.length;
    setTipIndex(nextIdx);
    setHoverReaction(null);
    setIsPoking(false);
    requestAnimationFrame(() => {
      setIsPoking(true);
    });
    onAnnounce(MUMU_TIPS[nextIdx]);
  };

  return (
    <section
      aria-labelledby="welcome-heading"
      className="my-auto py-2 sm:py-6 flex flex-col items-center gap-3.5 sm:gap-5"
    >
      <div className="mumu-stage max-w-md w-full">
        <button
          type="button"
          id="mumu-welcome-btn"
          onClick={handlePoke}
          onAnimationEnd={(e) => {
            if (e.animationName === 'mumuPokeSquish') {
              setIsPoking(false);
            }
          }}
          data-tilt={tilt || undefined}
          className="mumu-interactive-btn"
          aria-label="Sapa Mumu untuk tips singkat"
        >
          <MumuMascot
            mood={mood}
            size={88}
            trackCursor
            svgId="mumu-welcome-svg"
            className={isPoking ? 'mumu-poke' : 'mumu-greet'}
          />
        </button>

        <p
          id="mumu-speech"
          className="mumu-speech"
          data-tone={tone}
          role="status"
          aria-live="polite"
        >
          {speech}
        </p>

        <div className="space-y-1 text-center pt-1">
          <h1
            id="welcome-heading"
            className="font-bold tracking-tight"
            style={{
              fontSize: 'clamp(1.375rem, 1.15rem + 1vw, 1.95rem)',
              lineHeight: 1.22
            }}
          >
            Mau beresin apa hari ini?
          </h1>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            Pilih langsung di bawah, atau tarik file ke layar ini.
          </p>
        </div>
      </div>

      <div
        className="w-full space-y-4"
        role="group"
        aria-label="Pilihan alat cepat"
      >
        {TOOL_GROUPS.map((group) => {
          const groupTools = TOOLS.filter((t) => t.group === group.id);
          return (
            <div key={group.id} className="space-y-2">
              <h2
                className="text-xs font-semibold tracking-wide uppercase px-0.5"
                style={{ color: 'var(--ink-secondary)' }}
              >
                {group.label}
              </h2>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                {groupTools.map((tool, idx) => {
                  const reason = getToolBlockReason(tool, status);
                  const tiltDir: '' | 'left' | 'right' =
                    idx % 2 === 0 ? 'left' : 'right';

                  const onEnter = () => {
                    if (reason) return;
                    setHoverReaction({
                      mood: 'penasaran',
                      speech: tool.mumuHint,
                      tilt: tiltDir,
                      tone: 'default'
                    });
                  };
                  const onLeave = () => {
                    setHoverReaction(null);
                  };

                  return (
                    <button
                      key={tool.id}
                      type="button"
                      data-quick-tool={tool.id}
                      disabled={Boolean(reason)}
                      onClick={() => onSelectTool(tool.id)}
                      onPointerEnter={onEnter}
                      onFocus={onEnter}
                      onPointerLeave={onLeave}
                      onBlur={onLeave}
                      className="quick-tile"
                    >
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span
                          className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)'
                          }}
                        >
                          <ToolIcon toolId={tool.id} size={18} />
                        </span>
                        <span
                          className="font-mono-tabular text-[0.72rem] font-medium"
                          style={{
                            color: reason
                              ? 'var(--danger-fg)'
                              : 'var(--ink-secondary)'
                          }}
                        >
                          {reason || tool.cmd}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="block font-semibold text-[0.9rem] leading-snug truncate">
                          {tool.name}
                        </span>
                        <span
                          className="block text-xs mt-0.5 leading-snug truncate"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          {tool.shortDesc}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
