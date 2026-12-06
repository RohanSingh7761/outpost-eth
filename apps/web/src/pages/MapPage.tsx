import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { HexMap, type HexItem } from '../features/map/HexMap';
import { PxSprite, StatePill } from '../ui/PixelUI';

function formatAgentEvent(ev: { type: string; ens_name?: string; payload?: Record<string, unknown> }): string {
  const name = ev.ens_name ? ev.ens_name.split('.')[0] : 'Agent';
  switch (ev.type) {
    case 'agent.decision':
      return `${name}: ${String(ev.payload?.summary || 'thinking')}`;
    case 'mission.posted':
      return `${name} posted a ${String(ev.payload?.kind || 'field')} op`;
    case 'intel.listed':
      return `${name} listed intel (${String(ev.payload?.priceCredits ?? '')}cr)`;
    case 'intel.purchased':
      return `${name} bought intel via x402`;
    case 'hex.captured':
      return `${name} captured a hex!`;
    case 'hex.raided':
      return `${name} raided a hex!`;
    case 'hex.contested':
      return `Raid underway!`;
    case 'policy.blocked':
      return `${name} action blocked by policy`;
    case 'hedera.tx':
      return `Hedera tx confirmed`;
    case 'epoch.tick':
      return `Epoch resolved`;
    default:
      return `${name} · ${ev.type}`;
  }
}

export function MapPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<HexItem | null>(null);
  const [locating, setLocating] = useState(false);
  const [myLocation, setMyLocation] = useState<[number, number] | null>(null);

  const { data: world } = useQuery({
    queryKey: ['world'],
    queryFn: () => apiFetch<{ epoch: number; hexes: HexItem[] }>('/api/world'),
  });

  const { data: agentsData } = useQuery({
    queryKey: ['agents'],
    queryFn: () =>
      apiFetch<{
        agents: Array<{ id: string; ens_name: string; archetype: string; state: string; owned_hexes: number }>;
      }>('/api/agents'),
    refetchInterval: 8000,
  });

  const { data: eventsData } = useQuery({
    queryKey: ['events'],
    queryFn: () =>
      apiFetch<{
        events: Array<{ id: number; type: string; ts: string; ens_name?: string; payload?: Record<string, unknown> }>;
      }>('/api/events'),
    refetchInterval: 4000,
  });

  function centerOnMyGps() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setMyLocation([pos.coords.longitude, pos.coords.latitude]);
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

  useEffect(() => {
    if (!navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => setMyLocation([pos.coords.longitude, pos.coords.latitude]),
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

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

  const latestBanner = (eventsData?.events ?? []).find((e) => e.type !== 'agent.created');
  const agents = agentsData?.agents ?? [];

  return (
    <div className="w-full h-[calc(100vh-120px)] min-h-[560px] flex flex-col relative">
      <div className="w-full h-full relative">
        <HexMap
          hexes={world?.hexes ?? []}
          selectedH3={selected?.h3 ?? null}
          onSelectHex={setSelected}
          userLocation={myLocation}
        />

        {/* Live Agent Notification Pill */}
        {latestBanner && (
          <div
            style={{ position: 'absolute', top: 12, left: 12, right: 112, zIndex: 20 }}
            className="px-box !m-0 px-3 py-2 bg-dusk/95 flex items-center gap-2"
          >
            <span className="inline-block w-2 h-2 bg-moss blink shrink-0" />
            <span className="font-log text-lg text-sun truncate">{formatAgentEvent(latestBanner)}</span>
          </div>
        )}

        {/* GPS Recenter Button */}
        <button
          onClick={centerOnMyGps}
          disabled={locating}
          style={{ position: 'absolute', top: 12, right: 12, zIndex: 20 }}
          className="px-btn !m-0 !min-h-[36px] !py-1.5 !px-3 text-xs"
        >
          {locating ? 'Locating...' : 'Use My GPS'}
        </button>

        {/* Floating Agent Status Strip */}
        {agents.length > 0 && !selected && (
          <div
            style={{ position: 'absolute', bottom: 12, left: 12, right: 12, zIndex: 20 }}
            className="flex gap-2 overflow-x-auto pb-1"
          >
            {agents.map((ag) => (
              <Link
                key={ag.id}
                to={`/agents/${ag.id}`}
                className="px-box !m-0 px-2.5 py-1.5 bg-dusk/95 flex items-center gap-2 shrink-0"
              >
                <PxSprite archetype={ag.archetype} size={28} dormant={ag.state === 'DORMANT'} />
                <div>
                  <div className="font-ui text-xs text-frost">{ag.ens_name.split('.')[0]}</div>
                  <div className="flex items-center gap-1">
                    <StatePill state={ag.state} />
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Selected Hex Bottom Sheet */}
      {selected && (
        <div
          style={{ position: 'absolute', bottom: 12, left: 12, right: 12, zIndex: 25 }}
          className="px-box !m-0 p-4 bg-dusk"
        >
          <div className="flex justify-between items-start">
            <div>
              <h2 className="font-display text-sm text-gold">Sector #{selected.h3.slice(-6).toUpperCase()}</h2>
              <p className="font-log text-lg text-haze mt-1">
                {selected.status} · {selected.h3}
              </p>
            </div>
            <button onClick={() => setSelected(null)} className="px-2 py-1 bg-dusk-2 text-frost text-sm">
              Close
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            {selected.owner_archetype && <PxSprite archetype={selected.owner_archetype} size={36} />}
            <div className="font-ui text-base">
              Owner: <span className="text-cyan">{selected.owner_ens ?? 'Fog (unclaimed)'}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
