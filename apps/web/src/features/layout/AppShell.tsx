import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import { PxBar, PxIcon } from '../../ui/PixelUI';
import { LlmErrorPopup } from './LlmErrorPopup';

export function AppShell({ children }: { children: React.ReactNode }) {
  const loc = useLocation();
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

  return (
    <div className="min-h-screen flex flex-col bg-ink text-frost max-w-[480px] mx-auto border-x border-grid md:max-w-none">
      {/* Top HUD */}
      <header className="px-2 py-2 bg-dusk border-b-4 border-grid flex items-center justify-between gap-1 sticky top-0 z-30">
        <div className="flex items-center gap-1.5 min-w-0">
          <PxIcon name="coin" scale={2} />
          <Link to="/" className="font-display text-xs text-gold truncate">
            OUTPOST
          </Link>
        </div>

        {!isOnboarding && (
          <>
            <div className="flex items-center gap-2 shrink-0">
              <div className="text-center">
                <div className="font-display text-[10px] text-frost">Epoch {world?.epoch ?? 0}</div>
                <div className="w-16 mt-1">
                  <PxBar value={progress} max={epochSec} color="var(--cyan)" />
                </div>
              </div>
              <div className="font-log text-base text-cyan w-8 text-right">{left}s</div>
            </div>

            <div className="flex items-center gap-1 text-[11px] font-ui shrink-0">
              <Link to="/courier" className="px-1.5 py-1 bg-dusk-2 border border-frost text-frost">
                Courier
              </Link>
              <Link to="/judge" className="px-1.5 py-1 bg-dusk-2 border border-grid text-haze">
                Judge
              </Link>
              <Link to="/admin" className="px-1.5 py-1 bg-dusk-2 border border-grid text-haze">
                Admin
              </Link>
            </div>
          </>
        )}
      </header>

      <main className={`flex-1 flex flex-col ${isOnboarding ? 'pb-4' : 'pb-20'}`}>{children}</main>
      {!isOnboarding && <LlmErrorPopup />}

      {/* Bottom Navigation (mobile-first) */}
      {!isOnboarding && (
        <nav className="fixed bottom-0 left-0 right-0 max-w-[480px] mx-auto bg-dusk border-t-4 border-grid grid grid-cols-5 h-16 z-30 md:max-w-none">
          {tabs.map((t) => {
            const active = loc.pathname === t.to || (t.to !== '/' && loc.pathname.startsWith(t.to));
            return (
              <Link
                key={t.to}
                to={t.to}
                className={`flex flex-col items-center justify-center font-ui text-sm ${
                  active ? 'bg-dusk-2 text-gold border-t-4 border-gold -mt-1' : 'text-haze'
                }`}
              >
                <span>{t.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
