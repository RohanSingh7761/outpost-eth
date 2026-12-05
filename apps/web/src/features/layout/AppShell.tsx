import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import { PxBar, PxIcon } from '../../ui/PixelUI';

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

  return (
    <div className="min-h-screen flex flex-col bg-ink text-frost max-w-[480px] mx-auto border-x border-grid md:max-w-none">
      {/* Top HUD */}
      <header className="px-3 py-2 bg-dusk border-b-4 border-grid flex items-center justify-between gap-2 sticky top-0 z-30">
        <div className="flex items-center gap-2">
          <PxIcon name="coin" scale={2} />
          <Link to="/" className="font-display text-sm text-gold">
            OUTPOST
          </Link>
          <span className="text-xs font-ui text-haze hidden sm:inline">
            {me ? `${me.player.evmAddress.slice(0, 6)}…` : 'Guest'}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-center">
            <div className="font-display text-xs text-frost">Epoch {world?.epoch ?? 0}</div>
            <div className="w-24 mt-1">
              <PxBar value={progress} max={epochSec} color="var(--cyan)" />
            </div>
          </div>
          <div className="font-log text-lg text-cyan w-10 text-right">{left}s</div>
        </div>

        <div className="flex items-center gap-1 text-xs font-ui">
          <Link to="/courier" className="px-2 py-1 bg-dusk-2 border border-frost text-frost">
            Courier
          </Link>
          <Link to="/watch" className="px-2 py-1 bg-dusk-2 border border-grid text-haze hidden md:inline">
            Watch
          </Link>
          <Link to="/judge" className="px-2 py-1 bg-dusk-2 border border-grid text-haze">
            Judge
          </Link>
          <Link to="/admin" className="px-2 py-1 bg-dusk-2 border border-grid text-haze">
            Admin
          </Link>
        </div>
      </header>

      <main className="flex-1 flex flex-col pb-20">{children}</main>

      {/* Bottom Navigation (mobile-first) */}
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
    </div>
  );
}
