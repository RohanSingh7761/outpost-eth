import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ACCENT, drawSpriteCanvas, ICONS, spriteRows, type ArchetypeSprite } from '@outpost/sprites';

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

function makeDitherImageData(hex: string, alpha = 150): ImageData {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const data = new Uint8ClampedArray(8 * 8 * 4);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const on = ((Math.floor(x / 2) + Math.floor(y / 2)) % 2) === 0;
      const idx = (y * 8 + x) * 4;
      if (on) {
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = alpha;
      }
    }
  }
  return new ImageData(data, 8, 8);
}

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
    const rasterStyle: maplibregl.StyleSpecification = noBasemap
      ? { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#14102B' } }] }
      : {
          version: 8,
          sources: {
            osm: {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution: '© OpenStreetMap contributors',
            },
          },
          layers: [
            {
              id: 'osm-tiles',
              type: 'raster',
              source: 'osm',
              paint: {
                'raster-brightness-max': 0.78,
                'raster-saturation': -0.35,
                'raster-contrast': 0.15,
              },
            },
          ],
        };

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: rasterStyle,
      center: hexes[0]?.centroid ?? [73.1203, 18.9863],
      zoom: 15,
      minZoom: 13,
      maxZoom: 18,
      pitchWithRotate: false,
      dragRotate: false,
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);

    map.on('load', () => {
      map.addImage('dither-fog', makeDitherImageData('#4B4180', 110));
      for (const [arch, col] of Object.entries(ARCH_COLORS)) {
        map.addImage(`dither-${arch}`, makeDitherImageData(col, 150));
      }

      map.addSource('outpost-hexes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'hex-fill',
        type: 'fill',
        source: 'outpost-hexes',
        paint: {
          'fill-pattern': ['get', 'pattern'],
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
      ro.disconnect();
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
        const pattern =
          h.status !== 'UNCLAIMED' && h.owner_archetype && h.owner_archetype in ARCH_COLORS
            ? `dither-${h.owner_archetype}`
            : 'dither-fog';
        return {
          type: 'Feature' as const,
          properties: {
            h3: h.h3,
            name: h.name,
            status: h.status,
            pattern,
            lineColor,
            selected: h.h3 === selectedH3,
          },
          geometry: h.boundary,
        };
      });

      src.setData({ type: 'FeatureCollection', features });

      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];

      hexes.forEach((h) => {
        const el = document.createElement('div');
        el.className = 'flex flex-col items-center cursor-pointer select-none';
        el.onclick = () => onSelectHex(h);

        if (h.owner_archetype) {
          const row = document.createElement('div');
          row.className = 'flex items-end gap-0.5';

          const spriteCanvas = document.createElement('canvas');
          const key = (h.owner_archetype in ACCENT ? h.owner_archetype : 'SCOUT') as ArchetypeSprite;
          drawSpriteCanvas(spriteCanvas, spriteRows(key), ACCENT[key], 3);
          row.appendChild(spriteCanvas);

          const iconCanvas = document.createElement('canvas');
          drawSpriteCanvas(
            iconCanvas,
            [...(h.status === 'CONTESTED' ? ICONS.sword : ICONS.flag)],
            '#FF9A3C',
            2,
          );
          row.appendChild(iconCanvas);
          el.appendChild(row);
        } else {
          const tag = document.createElement('div');
          tag.className = 'px-1.5 py-0.5 bg-dusk border-2 border-grid text-xs font-ui text-frost';
          tag.textContent = h.name;
          el.appendChild(tag);
        }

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

  return <div ref={containerRef} className="w-full h-[440px] md:h-full md:min-h-[480px]" />;
}
