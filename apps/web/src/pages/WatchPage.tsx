import { useQuery } from '@tanstack/react-query';
import { apiFetch, HASHSCAN_TX } from '../lib/api';
import { HexMap, type HexItem } from '../features/map/HexMap';
import { PlaceholderSprite, StatePill } from '../ui/PixelUI';

export function WatchPage() {
  const { data: world } = useQuery({
    queryKey: ['world'],
    queryFn: () => apiFetch<{ epoch: number; hexes: HexItem[] }>('/api/world'),
  });
  const { data: agents } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiFetch<{ agents: Array<{ id: string; ens_name: string; archetype: string; state: string; owned_hexes: number }> }>('/api/agents'),
  });
  const { data: events } = useQuery({
    queryKey: ['events'],
    queryFn: () => apiFetch<{ events: Array<{ id: number; ts: string; type: string; ens_name?: string; hedera_tx_id?: string | null }> }>('/api/events'),
  });

  return (
    <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-4 flex-1">
      <div className="lg:col-span-2 px-box min-h-[480px] overflow-hidden">
        <HexMap hexes={world?.hexes ?? []} selectedH3={null} onSelectHex={() => {}} />
      </div>

      <div className="space-y-4">
        <div className="px-box p-3 space-y-2">
          <div className="font-display text-sm text-gold">Agents · Epoch {world?.epoch ?? 0}</div>
          {(agents?.agents ?? []).map((a) => (
            <div key={a.id} className="flex items-center gap-2 border-b border-grid pb-1">
              <PlaceholderSprite archetype={a.archetype} size={32} dormant={a.state === 'DORMANT'} />
              <div className="flex-1 min-w-0 truncate font-ui text-sm">{a.ens_name}</div>
              <StatePill state={a.state} />
            </div>
          ))}
        </div>

        <div className="px-box p-3 space-y-1 max-h-72 overflow-y-auto font-log text-lg">
          <div className="font-display text-xs text-cyan mb-2">Live Feed</div>
          {(events?.events ?? []).slice(0, 15).map((e) => (
            <div key={e.id} className="flex justify-between gap-2">
              <span className="truncate">
                {e.ts.slice(11, 19)} {e.type} {e.ens_name ? `(${e.ens_name})` : ''}
              </span>
              {e.hedera_tx_id && (
                <a href={HASHSCAN_TX(e.hedera_tx_id)} target="_blank" rel="noreferrer" className="text-cyan underline shrink-0">
                  tx
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
