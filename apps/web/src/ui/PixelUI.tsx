import React, { useEffect, useRef, useState } from 'react';
import { ACCENT, drawSpriteCanvas, ICONS, spriteRows, type ArchetypeSprite, type IconName } from '@outpost/sprites';

export function PxSprite({
  archetype,
  size = 48,
  dormant = false,
}: {
  archetype: string;
  size?: number;
  dormant?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scale = Math.max(1, Math.round(size / 16));
  const key = (archetype in ACCENT ? archetype : 'SCOUT') as ArchetypeSprite;

  useEffect(() => {
    if (!canvasRef.current) return;
    drawSpriteCanvas(canvasRef.current, spriteRows(key), ACCENT[key], scale, dormant);
  }, [key, scale, dormant]);

  return (
    <div className="relative shrink-0 inline-block" style={{ width: 16 * scale, height: 16 * scale }}>
      <canvas ref={canvasRef} aria-label={`${archetype} sprite`} className="block" />
      {dormant && (
        <div className="absolute -top-1 -right-1">
          <PxIcon name="zzz" scale={2} />
        </div>
      )}
    </div>
  );
}

/** Alias kept for drop-in compatibility */
export const PlaceholderSprite = PxSprite;

export function PxIcon({ name, scale = 2 }: { name: IconName; scale?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    drawSpriteCanvas(canvasRef.current, [...ICONS[name]], '#3CC8E8', scale, false);
  }, [name, scale]);

  return <canvas ref={canvasRef} aria-hidden="true" className="inline-block shrink-0" />;
}

export function PxBar({ value, max = 10, color = 'var(--moss)' }: { value: number; max?: number; color?: string }) {
  const filled = Math.min(10, Math.max(0, Math.round((value / Math.max(1, max)) * 10)));
  return (
    <div className="px-bar" style={{ '--bar-color': color } as React.CSSProperties}>
      {Array.from({ length: 10 }).map((_, i) => (
        <i key={i} className={i < filled ? 'on' : ''} />
      ))}
    </div>
  );
}

export function StatePill({ state }: { state: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    ACTIVE: { bg: 'bg-moss', fg: 'text-ink', label: 'Active' },
    STRAINED: { bg: 'bg-ember', fg: 'text-ink', label: 'Strained' },
    DORMANT: { bg: 'bg-grid', fg: 'text-frost', label: 'Dormant' },
    PAUSED: { bg: 'bg-dusk-2', fg: 'text-haze', label: 'Paused' },
    FROZEN: { bg: 'bg-flare', fg: 'text-ink', label: 'Frozen' },
  };
  const s = map[state] ?? { bg: 'bg-grid', fg: 'text-frost', label: state };
  return (
    <span className={`px-2 py-0.5 text-sm font-ui inline-flex items-center gap-1 ${s.bg} ${s.fg}`}>
      {state === 'DORMANT' && <PxIcon name="skull" scale={2} />}
      {s.label}
    </span>
  );
}

export function PxDialogue({
  archetype,
  text,
  dormant,
}: {
  archetype: string;
  text: string;
  dormant?: boolean;
}) {
  const [shown, setShown] = useState(text);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setShown(text);
      return;
    }
    let idx = 0;
    setShown('');
    const id = setInterval(() => {
      idx += 3;
      setShown(text.slice(0, idx));
      if (idx >= text.length) clearInterval(id);
    }, 20);
    return () => clearInterval(id);
  }, [text]);

  return (
    <div className="flex gap-3 items-start" onClick={() => setShown(text)}>
      <PxSprite archetype={archetype} size={48} dormant={dormant} />
      <div className="px-box p-3 flex-1 font-log text-xl leading-snug text-frost min-h-[64px]">
        {shown}
        {shown.length < text.length && <span className="blink inline-block w-2 h-4 bg-sun ml-1" />}
      </div>
    </div>
  );
}
