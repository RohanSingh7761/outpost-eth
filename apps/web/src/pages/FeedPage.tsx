import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, HASHSCAN_TX } from '../lib/api';

export function FeedPage() {
  const [filter, setFilter] = useState<'all' | 'money' | 'territory' | 'blocked'>('all');
  const { data } = useQuery({
    queryKey: ['events'],
    queryFn: () =>
      apiFetch<{
        events: Array<{
          id: number;
          ts: string;
          type: string;
          ens_name?: string;
          h3?: string;
          hedera_tx_id?: string | null;
          payload: Record<string, unknown>;
        }>;
      }>('/api/events'),
  });

  const events = (data?.events ?? []).filter((e) => {
    if (filter === 'all') return true;
    if (filter === 'money') return e.type.includes('x402') || e.type.includes('purchased') || e.type.includes('hedera');
    if (filter === 'territory') return e.type.startsWith('hex.');
    if (filter === 'blocked') return e.type === 'policy.blocked';
    return true;
  });

  return (
    <div className="p-3 space-y-3">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(['all', 'money', 'territory', 'blocked'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-sm font-ui border-2 ${
              filter === f ? 'bg-gold text-ink border-frost' : 'bg-dusk text-haze border-grid'
            }`}
          >
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {events.map((e) => (
          <div key={e.id} className="px-box p-3 flex justify-between items-center gap-2">
            <div className="min-w-0">
              <div className="font-ui text-frost text-sm truncate">
                {e.type} {e.ens_name ? `· ${e.ens_name}` : ''}
              </div>
              <div className="font-log text-base text-haze">
                {e.ts.slice(11, 19)} {e.h3 ? `· ${e.h3.slice(0, 10)}` : ''}
              </div>
            </div>
            {e.hedera_tx_id && (
              <a
                href={HASHSCAN_TX(e.hedera_tx_id)}
                target="_blank"
                rel="noreferrer"
                className="px-2 py-1 bg-dusk-2 text-cyan text-xs font-ui shrink-0"
              >
                HashScan
              </a>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
