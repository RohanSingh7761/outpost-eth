import React, { useEffect, useState } from 'react';

const ARCH_COLORS: Record<string, string> = {
  SCOUT: '#3CC8E8',
  COMMANDER: '#FF4F5E',
  MERCHANT: '#F5C542',
  GUARDIAN: '#52D273',
  ROGUE: '#C94BFF',
};

/** Placeholder geometric sprite until final pixel-art sprite assets are generated. */
export function PlaceholderSprite({
  archetype,
  size = 48,
  dormant = false,
}: {
  archetype: string;
  size?: number;
  dormant?: boolean;
}) {
  const color = ARCH_COLORS[archetype] ?? '#DDE8F0';
  return (
    <div
      aria-label={`${archetype} sprite`}
      style={{
        width: size,
        height: size,
        backgroundColor: color,
        filter: dormant ? 'grayscale(1) brightness(0.7)' : undefined,
        boxShadow: 'inset 4px 4px 0 0 rgba(255,255,255,0.25), inset -4px -4px 0 0 rgba(10,8,24,0.45)',
      }}
      className="shrink-0 flex items-center justify-center border-2 border-ink font-display text-ink text-xs select-none"
    >
      {archetype.slice(0, 2)}
    </div>
  );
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
  return <span className={`px-2 py-0.5 text-sm font-ui ${s.bg} ${s.fg}`}>{s.label}</span>;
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
      <PlaceholderSprite archetype={archetype} size={48} dormant={dormant} />
      <div className="px-box p-3 flex-1 font-log text-xl leading-snug text-frost min-h-[64px]">
        {shown}
        {shown.length < text.length && <span className="blink inline-block w-2 h-4 bg-sun ml-1" />}
      </div>
    </div>
  );
}
