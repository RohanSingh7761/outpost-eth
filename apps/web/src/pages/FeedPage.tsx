import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, HASHSCAN_TX } from '../lib/api';

type FeedEvent = {
  id: number;
  ts: string;
  type: string;
  ens_name?: string;
  h3?: string;
  hedera_tx_id?: string | null;
  payload: Record<string, unknown>;
};

function describeEvent(e: FeedEvent): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case 'hedera.tx': {
      const kind = p.kind ? String(p.kind) : 'Hedera transaction';
      const tiny = p.tinybars ? ` · ${(Number(p.tinybars) / 1e6).toFixed(2)} cr` : '';
      const memo = p.memo ? ` · ${String(p.memo)}` : '';
      return `${kind}${tiny}${memo}`;
    }
    case 'agent.decision': {
      const speech = p.speech ? String(p.speech) : '';
      if (speech) return speech;
      const action = p.action ? String(p.action) : 'Completed tick';
      return `Action: ${action}`;
    }
    case 'mission.posted': {
      const kind = p.kind ? String(p.kind) : 'FIELD_OP';
      const reward = p.reward ? ` · Reward ${(Number(p.reward) / 1e6).toFixed(1)} cr` : '';
      return `Posted ${kind} mission${reward}`;
    }
    case 'mission.accepted':
      return 'Courier accepted mission';
    case 'mission.settled':
      return `Mission settled${p.kind ? ` (${String(p.kind)})` : ''}`;
    case 'intel.listed': {
      const price = p.priceCredits ?? (p.basePrice ? Number(p.basePrice) / 1e6 : null);
      return `Listed hex survey${price !== null ? ` for ${Number(price).toFixed(1)} cr` : ''}`;
    }
    case 'intel.purchased': {
      const price = p.price ? ` for ${(Number(p.price) / 1e6).toFixed(1)} cr` : '';
      return `Purchased intel${price}`;
    }
    case 'hex.captured':
      return `Captured hex${p.vault ? ` with ${(Number(p.vault) / 1e6).toFixed(0)} cr vault` : ''}`;
    case 'hex.contested':
      return 'Hex entered contested state';
    case 'hex.raided':
      return `Raided hex${p.loot ? ` for ${(Number(p.loot) / 1e6).toFixed(1)} cr` : ''}`;
    case 'hex.lapsed':
      return 'Hex ownership lapsed';
    case 'epoch.tick':
      return `Epoch ${p.epoch ?? ''} resolved${p.emitted ? ` · ${(Number(p.emitted) / 1e6).toFixed(1)} cr emitted` : ''}`;
    case 'policy.blocked':
      return `Blocked: ${String(p.reason ?? p.action ?? 'policy rule')}`;
    case 'agent.error':
      return String(p.error ?? 'Agent tick failed');
    default:
      return p.speech ? String(p.speech) : p.memo ? String(p.memo) : e.type;
  }
}

export function FeedPage() {
  const [filter, setFilter] = useState<'all' | 'money' | 'territory' | 'blocked'>('all');
  const { data } = useQuery({
    queryKey: ['events'],
    queryFn: () =>
      apiFetch<{
        events: FeedEvent[];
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
              <div className="font-log text-sm text-cyan/90 truncate">{describeEvent(e)}</div>
              <div className="font-log text-xs text-haze">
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
