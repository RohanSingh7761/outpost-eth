import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as h3 from 'h3-js';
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

function hexIdLabel(cell: string): string {
  return `#${cell.slice(-6).toUpperCase()}`;
}

export function HexMap({
  hexes,
  selectedH3,
  onSelectHex,
  userLocation,
}: {
  hexes: HexItem[];
  selectedH3: string | null;
  onSelectHex: (hex: HexItem) => void;
  userLocation?: [number, number] | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const hexesRef = useRef<HexItem[]>(hexes);
  const selectedRef = useRef<string | null>(selectedH3);
  const onSelectRef = useRef(onSelectHex);
  const centeredOnceRef = useRef(false);

  hexesRef.current = hexes;
  selectedRef.current = selectedH3;
  onSelectRef.current = onSelectHex;

  const renderViewportHexes = () => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource('outpost-hexes') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const res = 8;
    const bounds = map.getBounds();
    const pad = 0.004;
    const n = Math.min(85, bounds.getNorth() + pad);
    const s = Math.max(-85, bounds.getSouth() - pad);
    const e = bounds.getEast() + pad;
    const w = bounds.getWest() - pad;

    let viewportCells: string[] = [];
    try {
      viewportCells = h3.polygonToCells(
        [
          [
            [n, w],
            [n, e],
            [s, e],
            [s, w],
            [n, w],
          ],
        ],
        res,
      );
    } catch {
      viewportCells = [];
    }

    if (viewportCells.length > 200) {
      viewportCells = viewportCells.slice(0, 200);
    }

    // Map active DB hexes onto their cell at the current display resolution
    const activeByCell = new Map<string, HexItem>();
    for (const ah of hexesRef.current) {
      const ahRes = h3.getResolution(ah.h3);
      const displayCell = ahRes === res ? ah.h3 : ahRes > res ? h3.cellToParent(ah.h3, res) : ah.h3;
      const existing = activeByCell.get(displayCell);
      if (!existing || (existing.status === 'UNCLAIMED' && ah.status !== 'UNCLAIMED')) {
        activeByCell.set(displayCell, ah);
      }
    }

    const visibleHexMap = new Map<string, HexItem>();
    const features = viewportCells.map((cell) => {
      const active = activeByCell.get(cell);
      const boundaryCoords = h3.cellToBoundary(cell, true);
      const closedRing = [...boundaryCoords, boundaryCoords[0]];
      const [cLat, cLng] = h3.cellToLatLng(cell);
      const status = active?.status ?? 'UNCLAIMED';
      const ownerArch = active?.owner_archetype ?? null;
      const archColor = ownerArch ? ARCH_COLORS[ownerArch] ?? '#EDEFF2' : '#3B4454';
      const lineColor = status === 'CONTESTED' ? '#FB923C' : status === 'OWNED' ? archColor : '#3B4454';
      const pattern =
        status !== 'UNCLAIMED' && ownerArch && ownerArch in ARCH_COLORS ? `dither-${ownerArch}` : 'dither-fog';

      const hexObj: HexItem = active
        ? { ...active, h3: active.h3 }
        : {
            h3: cell,
            name: hexIdLabel(cell),
            centroid: [cLng, cLat],
            boundary: { type: 'Polygon', coordinates: [closedRing] },
            status: 'UNCLAIMED',
            owner_agent_id: null,
            owner_ens: null,
            owner_archetype: null,
          };

      visibleHexMap.set(cell, hexObj);

      return {
        type: 'Feature' as const,
        properties: {
          cell,
          h3: hexObj.h3,
          status,
          pattern,
          lineColor,
          selected: hexObj.h3 === selectedRef.current || cell === selectedRef.current,
        },
        geometry: { type: 'Polygon' as const, coordinates: [closedRing] },
      };
    });

    src.setData({ type: 'FeatureCollection', features });
    (map as unknown as { _visibleHexMap?: Map<string, HexItem> })._visibleHexMap = visibleHexMap;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    // Only render sprite markers for owned/contested hexes currently in viewport (no text labels)
    for (const hexObj of visibleHexMap.values()) {
      if (!hexObj.owner_archetype) continue;
      const el = document.createElement('div');
      el.className = 'flex flex-col items-center cursor-pointer select-none';
      el.onclick = () => onSelectRef.current(hexObj);

      const row = document.createElement('div');
      row.className = 'flex items-end gap-0.5';

      const spriteCanvas = document.createElement('canvas');
      const key = (hexObj.owner_archetype in ACCENT ? hexObj.owner_archetype : 'SCOUT') as ArchetypeSprite;
      drawSpriteCanvas(spriteCanvas, spriteRows(key), ACCENT[key], 3);
      row.appendChild(spriteCanvas);

      const iconCanvas = document.createElement('canvas');
      drawSpriteCanvas(
        iconCanvas,
        [...(hexObj.status === 'CONTESTED' ? ICONS.sword : ICONS.flag)],
        '#FB923C',
        2,
      );
      row.appendChild(iconCanvas);
      el.appendChild(row);

      const marker = new maplibregl.Marker({ element: el }).setLngLat(hexObj.centroid).addTo(map);
      markersRef.current.push(marker);
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const noBasemap = import.meta.env.VITE_BASEMAP === 'none';
    const rasterStyle: maplibregl.StyleSpecification = noBasemap
      ? { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0B0D10' } }] }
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
                'raster-brightness-max': 0.72,
                'raster-saturation': -0.4,
                'raster-contrast': 0.15,
              },
            },
          ],
        };

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: rasterStyle,
      center: hexes[0]?.centroid ?? [73.1203, 18.9863],
      zoom: 14.2,
      minZoom: 12.5,
      maxZoom: 17,
      pitchWithRotate: false,
      dragRotate: false,
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);

    map.on('load', () => {
      map.addImage('dither-fog', makeDitherImageData('#2F3744', 95));
      for (const [arch, col] of Object.entries(ARCH_COLORS)) {
        map.addImage(`dither-${arch}`, makeDitherImageData(col, 155));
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
          'line-color': ['case', ['==', ['get', 'selected'], true], '#F2B84B', ['get', 'lineColor']],
          'line-width': ['case', ['==', ['get', 'selected'], true], 3.5, 2],
        },
      });

      map.on('click', 'hex-fill', (e) => {
        const cell = e.features?.[0]?.properties?.cell as string | undefined;
        const visibleMap = (map as unknown as { _visibleHexMap?: Map<string, HexItem> })._visibleHexMap;
        const found = cell ? visibleMap?.get(cell) : undefined;
        if (found) onSelectRef.current(found);
      });

      map.on('mouseenter', 'hex-fill', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'hex-fill', () => {
        map.getCanvas().style.cursor = '';
      });

      map.on('moveend', renderViewportHexes);
      map.on('zoomend', renderViewportHexes);
      renderViewportHexes();
    });

    mapRef.current = map;
    return () => {
      ro.disconnect();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!userLocation) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }

    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.title = 'Your current location';
      el.className = 'relative flex items-center justify-center pointer-events-none';
      el.style.width = '24px';
      el.style.height = '24px';
      el.innerHTML = `
        <span style="position:absolute;inset:2px;background:rgba(56,189,248,0.35);transform:rotate(45deg);" class="animate-ping"></span>
        <span style="position:relative;width:12px;height:12px;background:#38BDF8;border:2px solid #FFFFFF;box-shadow:0 0 10px #38BDF8;transform:rotate(45deg);"></span>
      `;
      userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat(userLocation).addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLocation);
    }
  }, [userLocation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (hexes.length > 0 && !centeredOnceRef.current) {
      centeredOnceRef.current = true;
      map.jumpTo({ center: hexes[0].centroid, zoom: 14.2 });
    }

    if (map.isStyleLoaded()) {
      renderViewportHexes();
    }
  }, [hexes, selectedH3]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
