import fs from 'node:fs/promises';
import path from 'node:path';
import * as h3 from 'h3-js';
import seedrandom from 'seedrandom';
import { getEnv } from '../config.js';
import { closePools, withTransaction } from '../db/index.js';

const DEFAULT_NAMES = ['Hub', 'North', 'Northeast', 'Southeast', 'South', 'Southwest', 'Northwest'];

function parseArgs() {
  const args = process.argv.slice(2);
  let lat: number | undefined;
  let lng: number | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--lat' && args[i + 1]) lat = Number(args[++i]);
    if (args[i] === '--lng' && args[i + 1]) lng = Number(args[++i]);
  }
  return { lat, lng };
}

export async function seedWorld(centerLat?: number, centerLng?: number) {
  const env = getEnv();
  const lat = centerLat ?? (env.worldCenterLat || 37.7749);
  const lng = centerLng ?? (env.worldCenterLng || -122.4194);
  const res = env.h3Resolution || 9;

  const centre = h3.latLngToCell(lat, lng, res);
  const cells = h3.gridDisk(centre, 1);

  const anchorsPath = path.join(env.repoRoot, 'world.anchors.json');
  let anchors: Record<
    string,
    { name: string; anchor: { lat: number; lng: number }; anchor_note: string; geofence_radius_m: number }
  > = {};

  try {
    const raw = await fs.readFile(anchorsPath, 'utf8');
    anchors = JSON.parse(raw);
  } catch {
    // Generate default anchors at each cell's centroid
  }

  let updatedAnchors = false;
  cells.forEach((cell, idx) => {
    if (!anchors[cell]) {
      const [cLat, cLng] = h3.cellToLatLng(cell);
      anchors[cell] = {
        name: DEFAULT_NAMES[idx] ?? `Sector ${idx}`,
        anchor: { lat: cLat, lng: cLng },
        anchor_note: 'Public area near sector center. Daylight only.',
        geofence_radius_m: 60,
      };
      updatedAnchors = true;
    }
  });

  if (updatedAnchors) {
    await fs.writeFile(anchorsPath, JSON.stringify(anchors, null, 2) + '\n', 'utf8');
    console.log(`Updated ${anchorsPath} with ${cells.length} cells.`);
  }

  await withTransaction(async (client) => {
    // Remove any previous unclaimed hexes (and their stale missions/reports) outside the new 7-cell disk
    await client.query(`DELETE FROM intel_reports WHERE h3 <> ALL($1) AND h3 IN (SELECT h3 FROM hexes WHERE status = 'UNCLAIMED')`, [cells]);
    await client.query(`DELETE FROM missions WHERE h3 <> ALL($1) AND h3 IN (SELECT h3 FROM hexes WHERE status = 'UNCLAIMED')`, [cells]);
    await client.query(`DELETE FROM hex_truth WHERE h3 <> ALL($1) AND h3 IN (SELECT h3 FROM hexes WHERE status = 'UNCLAIMED')`, [cells]);
    await client.query(`DELETE FROM hexes WHERE h3 <> ALL($1) AND status = 'UNCLAIMED'`, [cells]);

    for (const cell of cells) {
      const [cLat, cLng] = h3.cellToLatLng(cell);
      const boundaryCoords = h3.cellToBoundary(cell, true); // [lng, lat][]
      const closedRing = [...boundaryCoords, boundaryCoords[0]];
      const polyGeoJson = JSON.stringify({ type: 'Polygon', coordinates: [closedRing] });

      const meta = anchors[cell];
      const rng = seedrandom(`${env.worldSeed}:${cell}`);
      const richness = Number((0.6 + rng() * 1.2).toFixed(2));
      const accessibility = Math.min(5, Math.max(1, Math.round(1 + rng() * 4)));
      const footfall = Math.min(5, Math.max(1, Math.round(1 + rng() * 4)));
      const hazard = Math.min(4, Math.max(1, Math.round(1 + rng() * 2)));

      await client.query(
        `INSERT INTO hexes (h3, name, centroid, boundary, anchor, anchor_note, geofence_radius_m, status, vault, fortify_level)
         VALUES (
           $1, $2,
           ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
           ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography,
           ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography,
           $8, $9, 'UNCLAIMED', 0, 0
         )
         ON CONFLICT (h3) DO UPDATE SET
           name = EXCLUDED.name,
           centroid = EXCLUDED.centroid,
           boundary = EXCLUDED.boundary,
           anchor = EXCLUDED.anchor,
           anchor_note = EXCLUDED.anchor_note,
           geofence_radius_m = EXCLUDED.geofence_radius_m`,
        [cell, meta.name, cLng, cLat, polyGeoJson, meta.anchor.lng, meta.anchor.lat, meta.anchor_note, meta.geofence_radius_m],
      );

      await client.query(
        `INSERT INTO hex_truth (h3, richness, accessibility, footfall, hazard)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (h3) DO UPDATE SET
           richness = EXCLUDED.richness,
           accessibility = EXCLUDED.accessibility,
           footfall = EXCLUDED.footfall,
           hazard = EXCLUDED.hazard`,
        [cell, richness, accessibility, footfall, hazard],
      );
    }
  });

  console.log(`Seeded ${cells.length} hexes around (${lat}, ${lng}) with seed=${env.worldSeed}`);
  return { centre, cells };
}

if (process.argv[1]?.includes('seed-world')) {
  const { lat, lng } = parseArgs();
  seedWorld(lat, lng)
    .then(() => closePools())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('seed:world FAILED:', err);
      process.exit(1);
    });
}
