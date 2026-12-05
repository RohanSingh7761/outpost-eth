import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { HexMap, type HexItem } from '../features/map/HexMap';
import { PlaceholderSprite } from '../ui/PixelUI';

export function MapPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<HexItem | null>(null);
  const [locating, setLocating] = useState(false);

  const { data: world } = useQuery({
    queryKey: ['world'],
    queryFn: () => apiFetch<{ epoch: number; hexes: HexItem[] }>('/api/world'),
  });

  const { data: eventsData } = useQuery({
    queryKey: ['events'],
    queryFn: () => apiFetch<{ events: Array<{ id: number; type: string; ts: string; ens_name?: string; h3?: string }> }>('/api/events'),
  });

  function centerOnMyGps() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await apiFetch('/api/world/center-on-me', {
            method: 'POST',
            body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          });
          await qc.invalidateQueries({ queryKey: ['world'] });
        } finally {
          setLocating(false);
        }
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  // Auto-center once on startup if world is still at the default fallback coordinates
  useEffect(() => {
    if (!world?.hexes.length) return;
    if (sessionStorage.getItem('outpost_gps_centered')) return;
    const [lng, lat] = world.hexes[0].centroid;
    const isDefaultSanFrancisco = Math.abs(lat - 37.7749) < 0.05 && Math.abs(lng - -122.4194) < 0.05;
    const allUnclaimed = world.hexes.every((h) => h.status === 'UNCLAIMED');
    if (isDefaultSanFrancisco && allUnclaimed) {
      sessionStorage.setItem('outpost_gps_centered', '1');
      centerOnMyGps();
    }
  }, [world]);

  return (
    <div className="flex-1 flex flex-col relative">
      <div className="flex-1 min-h-[420px] relative">
        <HexMap hexes={world?.hexes ?? []} selectedH3={selected?.h3 ?? null} onSelectHex={setSelected} />
        <button
          onClick={centerOnMyGps}
          disabled={locating}
          style={{ position: 'absolute', top: 12, right: 12, zIndex: 20 }}
          className="px-btn !min-h-[36px] !py-1.5 !px-3 text-xs"
        >
          {locating ? 'Locating...' : 'Use My GPS'}
        </button>
      </div>

      {selected && (
        <div className="px-box p-4 bg-dusk m-3 z-20">
          <div className="flex justify-between items-start">
            <div>
              <h2 className="font-display text-sm text-frost">{selected.name}</h2>
              <p className="font-log text-lg text-haze mt-1">
                {selected.status} · {selected.h3}
              </p>
            </div>
            <button onClick={() => setSelected(null)} className="px-2 py-1 bg-dusk-2 text-frost text-sm">
              Close
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            {selected.owner_archetype && <PlaceholderSprite archetype={selected.owner_archetype} size={36} />}
            <div className="font-ui text-base">
              Owner: <span className="text-cyan">{selected.owner_ens ?? 'Fog (unclaimed)'}</span>
            </div>
          </div>
        </div>
      )}

      {/* Compact feed preview */}
      <div className="px-3 pb-3">
        <div className="px-box p-3">
          <div className="font-ui text-sm text-haze mb-2">Recent activity</div>
          <div className="space-y-1 font-log text-lg max-h-28 overflow-y-auto">
            {(eventsData?.events ?? []).slice(0, 4).map((ev) => (
              <div key={ev.id} className="text-frost truncate">
                <span className="text-haze">{ev.ts.slice(11, 19)}</span> · {ev.type}{' '}
                {ev.ens_name ? `(${ev.ens_name})` : ''}
              </div>
            ))}
            {(!eventsData || eventsData.events.length === 0) && (
              <div className="text-haze">No events yet. Waiting for first agent tick.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
