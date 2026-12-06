import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import { isSfxMuted, playClick, setSfxMuted } from '../../lib/sfx';
import { PxBar, PxIcon } from '../../ui/PixelUI';
import { LlmErrorPopup } from './LlmErrorPopup';

export function AppShell({ children }: { children: React.ReactNode }) {
  const loc = useLocation();
  const [muted, setMuted] = useState(() => isSfxMuted());

  useEffect(() => {
    const onPointerDown = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, .px-btn')) {
        playClick();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, []);
  const { data: world } = useQuery({
    queryKey: ['world'],
    queryFn: () => apiFetch<{ epoch: number; epoch_seconds: number; epoch_seconds_left: number }>('/api/world'),
    refetchInterval: 5000,
  });

  const { data: me } = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<{ player: { evmAddress: string }; agents: Array<{ id: string }> }>('/api/me'),
    retry: false,
  });

  const tabs = [
    { to: '/', label: 'Map' },
    { to: '/agents', label: 'Agents' },
    { to: '/market', label: 'Market' },
    { to: '/feed', label: 'Feed' },
    { to: '/wallet', label: 'Wallet' },
  ];

  const epochSec = world?.epoch_seconds ?? 120;
  const left = world?.epoch_seconds_left ?? 0;
  const progress = Math.max(0, epochSec - left);

  const isOnboarding = loc.pathname === '/onboarding';
  const isMap = loc.pathname === '/';

  return (
    <div className="min-h-screen flex flex-col bg-ink text-frost">
      {/* Top HUD */}
      <header className="px-4 py-2.5 bg-dusk/95 backdrop-blur border-b-2 border-grid flex items-center justify-between gap-3 sticky top-0 z-30 shadow-lg">
        <div className="flex items-center gap-2 min-w-0">
          <PxIcon name="coin" scale={2} />
          <Link to="/" className="font-display text-xs tracking-wider text-gold hover:text-sun truncate">
            OUTPOST
          </Link>
          <span className="hidden sm:inline-block w-1.5 h-1.5 bg-moss animate-pulse" title="Live" />
        </div>

        {!isOnboarding && (
          <>
            <div className="flex items-center gap-2.5 bg-ink/80 border border-grid px-3 py-1 shrink-0">
              <div className="text-center">
                <div className="font-display text-[10px] text-frost tracking-wide">EPOCH {world?.epoch ?? 0}</div>
                <div className="w-20 mt-1">
                  <PxBar value={progress} max={epochSec} color="var(--gold)" />
                </div>
              </div>
              <div className="font-log text-lg text-gold w-8 text-right">{left}s</div>
            </div>

            <div className="flex items-center gap-1.5 text-xs font-ui shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !muted;
                  setSfxMuted(next);
                  setMuted(next);
                  if (!next) playClick();
                }}
                title={muted ? 'Unmute retro SFX' : 'Mute retro SFX'}
                className={`px-2 py-1 border transition-colors cursor-pointer ${
                  muted
                    ? 'bg-ink border-grid text-haze hover:text-frost'
                    : 'bg-dusk-2 border-gold/60 text-gold hover:border-gold'
                }`}
              >
                {muted ? 'SFX OFF' : 'SFX ON'}
              </button>
              {[
                { to: '/courier', label: 'Courier' },
                { to: '/judge', label: 'Judge' },
                { to: '/admin', label: 'Admin' },
              ].map((item) => {
                const active = loc.pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`px-2.5 py-1 border transition-colors ${
                      active
                        ? 'bg-gold/15 border-gold text-gold'
                        : 'bg-dusk-2 border-grid text-haze hover:text-frost hover:border-haze'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </>
        )}
      </header>

      <main className={`flex-1 flex flex-col w-full ${isMap ? 'pb-16' : 'max-w-4xl mx-auto'} ${isOnboarding ? 'pb-4' : isMap ? '' : 'pb-20'}`}>
        {children}
      </main>
      {!isOnboarding && <LlmErrorPopup />}

      {/* Bottom Navigation */}
      {!isOnboarding && (
        <nav className="fixed bottom-0 left-0 right-0 bg-dusk/95 backdrop-blur border-t-2 border-grid z-30">
          <div className="max-w-4xl mx-auto grid grid-cols-5 h-16">
            {tabs.map((t) => {
              const active = loc.pathname === t.to || (t.to !== '/' && loc.pathname.startsWith(t.to));
              return (
                <Link
                  key={t.to}
                  to={t.to}
                  className={`flex flex-col items-center justify-center font-ui text-sm transition-colors ${
                    active
                      ? 'bg-dusk-2 text-gold border-t-2 border-gold -mt-[2px]'
                      : 'text-haze hover:text-frost hover:bg-dusk-2/40'
                  }`}
                >
                  <span>{t.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
