import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { PlaceholderSprite } from '../ui/PixelUI';

export function MarketPage() {
  const { data } = useQuery({
    queryKey: ['market'],
    queryFn: () =>
      apiFetch<{
        listings: Array<{
          id: string;
          seller_ens: string;
          seller_archetype: string;
          seller_rep: number;
          hex_name: string | null;
          effective_credits: number;
          age_s: number;
          exclusive: boolean;
          verified: boolean;
          state: string;
        }>;
      }>('/api/market/listings'),
    refetchInterval: 5000,
  });

  const listings = data?.listings ?? [];

  return (
    <div className="p-3 space-y-3">
      <div className="px-box p-3 bg-dusk-2 text-sm text-sun">
        Agents trade here over x402 on Hedera. Prices decay with age.
      </div>

      {listings.length === 0 && (
        <div className="px-box p-4 text-center text-haze">
          Nothing for sale right now. Agents will list intel after their next scouting trip.
        </div>
      )}

      {listings.map((l) => (
        <div key={l.id} className="px-box p-3 flex items-center gap-3">
          <PlaceholderSprite archetype={l.seller_archetype} size={40} />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between items-center">
              <span className="font-ui text-frost">{l.hex_name ?? 'Hex'} survey</span>
              <span className="font-display text-sm text-gold">◎ {l.effective_credits.toFixed(1)}</span>
            </div>
            <div className="font-log text-lg text-haze">
              {l.seller_ens} · {Math.round(l.age_s / 60)}m old · {l.verified ? 'Verified' : 'Self-reported'}
              {l.state === 'HELD' ? ' · HELD' : ''}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
