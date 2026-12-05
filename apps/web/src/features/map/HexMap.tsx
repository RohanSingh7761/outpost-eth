import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

export interface HexItem {
  h3: string;
  name: string;
  centroid: [number, number];
  boundary: { type: 'Polygon'; coordinates: number[][][] };
  status: 'UNCLAIMED' | 'OWNED' | 'CONTESTED';
  owner_agent_id: string | null;
  owner_ens: string | null;
  owner_archetype: string | null;
}

const ARCH_COLORS: Record<string, string> = {
  SCOUT: '#3CC8E8',
  COMMANDER: '#FF4F5E',
  MERCHANT: '#F5C542',
  GUARDIAN: '#52D273',
  ROGUE: '#C94BFF',
};

export function HexMap({
  hexes,
  selectedH3,
  onSelectHex,
}: {
  hexes: HexItem[];
  selectedH3: string | null;
  onSelectHex: (hex: HexItem) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const noBasemap = import.meta.env.VITE_BASEMAP === 'none';
    const styleUrl = import.meta.env.VITE_BASEMAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/dark';

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: noBasemap
        ? { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#14102B' } }] }
        : styleUrl,
      center: hexes[0]?.centroid ?? [-122.4194, 37.7749],
      zoom: 15,
      minZoom: 13,
      maxZoom: 18,
      pitchWithRotate: false,
      dragRotate: false,
      pixelRatio: 0.5,
    });

    map.on('load', () => {
      map.addSource('outpost-hexes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'hex-fill',
        type: 'fill',
        source: 'outpost-hexes',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', ['==', ['get', 'status'], 'UNCLAIMED'], 0.25, 0.45],
        },
      });

      map.addLayer({
        id: 'hex-line',
        type: 'line',
        source: 'outpost-hexes',
        paint: {
          'line-color': ['case', ['==', ['get', 'selected'], true], '#FFFFFF', ['get', 'lineColor']],
          'line-width': ['case', ['==', ['get', 'selected'], true], 4, 2.5],
        },
      });

      map.on('click', 'hex-fill', (e) => {
        const h3Id = e.features?.[0]?.properties?.h3;
        const found = hexes.find((h) => h.h3 === h3Id);
        if (found) onSelectHex(found);
      });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const updateData = () => {
      const src = map.getSource('outpost-hexes') as maplibregl.GeoJSONSource | undefined;
      if (!src) return;

      const features = hexes.map((h) => {
        const archColor = h.owner_archetype ? ARCH_COLORS[h.owner_archetype] ?? '#DDE8F0' : '#4B4180';
        const lineColor = h.status === 'CONTESTED' ? '#FF9A3C' : h.status === 'OWNED' ? archColor : '#4B4180';
        return {
          type: 'Feature' as const,
          properties: {
            h3: h.h3,
            name: h.name,
            status: h.status,
            color: archColor,
            lineColor,
            selected: h.h3 === selectedH3,
          },
          geometry: h.boundary,
        };
      });

      src.setData({ type: 'FeatureCollection', features });

      // Clear and re-render placeholder centroid markers
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];

      hexes.forEach((h) => {
        const el = document.createElement('div');
        el.className = 'px-1.5 py-0.5 text-xs font-display border-2 border-ink cursor-pointer select-none';
        el.style.backgroundColor = h.owner_archetype ? ARCH_COLORS[h.owner_archetype] ?? '#231C47' : '#231C47';
        el.style.color = h.owner_archetype ? '#14102B' : '#DDE8F0';
        el.textContent = h.owner_ens ? h.owner_ens.split('.')[0].slice(0, 6) : h.name.slice(0, 5);
        el.onclick = () => onSelectHex(h);

        const marker = new maplibregl.Marker({ element: el }).setLngLat(h.centroid).addTo(map);
        markersRef.current.push(marker);
      });

      if (hexes.length > 0 && !selectedH3) {
        const bounds = new maplibregl.LngLatBounds();
        hexes.forEach((h) => bounds.extend(h.centroid));
        map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });
      }
    };

    if (map.isStyleLoaded()) {
      updateData();
    } else {
      map.once('load', updateData);
    }
  }, [hexes, selectedH3, onSelectHex]);

  return <div ref={containerRef} className="w-full h-full min-h-[360px]" />;
}
