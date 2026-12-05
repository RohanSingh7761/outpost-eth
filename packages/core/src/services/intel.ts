import type { PoolClient } from 'pg';
import seedrandom from 'seedrandom';
import { SurveyReportSchema, type SurveyReport } from '@outpost/shared';
import { getPool } from '../db/index.js';

function gaussian(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function clampInt(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(val)));
}

function vaultBandFromCredits(v: number | null): 'NONE' | 'LOW' | 'MID' | 'HIGH' | 'VERY_HIGH' {
  if (v === null || v <= 0) return 'NONE';
  if (v < 100) return 'LOW';
  if (v < 200) return 'MID';
  if (v < 400) return 'HIGH';
  return 'VERY_HIGH';
}

export async function generateSurveyForMission(
  missionId: string,
  h3: string,
  posterAgentId: string,
  photoHash: string | null,
  verificationConfidence: number,
  client: PoolClient,
): Promise<{ reportId: string; payload: SurveyReport }> {
  const agentRes = await client.query<{ ens_name: string }>('SELECT ens_name FROM agents WHERE id = $1', [posterAgentId]);
  const observerEns = agentRes.rows[0]?.ens_name ?? 'unknown';

  const skillRes = await client.query<{ level: number }>(
    `SELECT level FROM agent_skills WHERE agent_id = $1 AND skill = 'RECON'`,
    [posterAgentId],
  );
  const level = skillRes.rows[0]?.level ?? 0;

  const hexRes = await client.query<{
    status: string;
    owner_agent_id: string | null;
    owner_ens: string | null;
    vault: string;
    fortify_level: number;
    richness: string;
    accessibility: number;
    footfall: number;
    hazard: number;
  }>(
    `SELECT h.status, h.owner_agent_id, a.ens_name AS owner_ens, h.vault::text, h.fortify_level,
            t.richness::text, t.accessibility, t.footfall, t.hazard
     FROM hexes h
     JOIN hex_truth t ON t.h3 = h.h3
     LEFT JOIN agents a ON a.id = h.owner_agent_id
     WHERE h.h3 = $1`,
    [h3],
  );

  const row = hexRes.rows[0];
  if (!row) throw new Error(`Hex ${h3} not found for survey generation`);

  const rng = seedrandom(`survey:${missionId}`);
  const sigma = 0.25 / (1 + level);
  const exactProb = 0.6 + 0.1 * level;

  const richnessObs = Number(
    Math.min(2.0, Math.max(0.5, Number(row.richness) * (1 + gaussian(rng) * sigma))).toFixed(2),
  );

  const ownerPresent = row.status !== 'UNCLAIMED' && row.owner_agent_id !== null;
  const vaultCredits = Number(BigInt(row.vault)) / 1_000_000;
  const vaultEstimate = ownerPresent
    ? Math.max(0, Math.round(vaultCredits * (1 + gaussian(rng) * sigma)))
    : null;

  const noisyInt = (val: number, min: number, max: number) => {
    if (rng() < exactProb) return val;
    return clampInt(val + (rng() < 0.5 ? -1 : 1), min, max);
  };

  const fortifyEstimate = ownerPresent ? noisyInt(row.fortify_level, 0, 2) : null;
  const quality = Number(Math.min(1, Math.max(0, 0.5 + 0.15 * level + 0.25 * verificationConfidence)).toFixed(2));
  const observedAt = new Date().toISOString();

  const payload = SurveyReportSchema.parse({
    type: 'SURVEY',
    hex_id: h3,
    observed_at: observedAt,
    observer: observerEns,
    source: 'COURIER',
    verified: true,
    richness: richnessObs,
    accessibility: noisyInt(row.accessibility, 1, 5),
    footfall: noisyInt(row.footfall, 1, 5),
    hazard: noisyInt(row.hazard, 1, 5),
    owner_present: ownerPresent,
    owner_ens: row.owner_ens,
    vault_estimate: vaultEstimate,
    vault_band: vaultBandFromCredits(vaultEstimate),
    fortify_estimate: fortifyEstimate,
    quality,
    photo_hash: photoHash,
  });

  const ins = await client.query<{ id: string }>(
    `INSERT INTO intel_reports (owner_agent_id, origin_agent_id, source, mission_id, h3, payload, quality, observed_at)
     VALUES ($1, $1, 'COURIER', $2, $3, $4::jsonb, $5, $6)
     RETURNING id`,
    [posterAgentId, missionId, h3, JSON.stringify(payload), quality, observedAt],
  );

  return { reportId: ins.rows[0].id, payload };
}

export async function createSelfReportedIntel(params: {
  agentId: string;
  observerEns: string;
  h3: string;
  richness: number;
  accessibility: number;
  footfall: number;
  hazard: number;
  vaultEstimate: number | null;
  fortifyEstimate: number | null;
  note?: string;
}): Promise<{ reportId: string; payload: SurveyReport }> {
  const pool = getPool();
  const hexRes = await pool.query<{ owner_agent_id: string | null; owner_ens: string | null }>(
    `SELECT h.owner_agent_id, a.ens_name AS owner_ens
     FROM hexes h LEFT JOIN agents a ON a.id = h.owner_agent_id WHERE h.h3 = $1`,
    [params.h3],
  );
  const hex = hexRes.rows[0];
  const observedAt = new Date().toISOString();

  const payload = SurveyReportSchema.parse({
    type: 'SURVEY',
    hex_id: params.h3,
    observed_at: observedAt,
    observer: params.observerEns,
    source: 'SELF_REPORTED',
    verified: false,
    richness: params.richness,
    accessibility: params.accessibility,
    footfall: params.footfall,
    hazard: params.hazard,
    owner_present: Boolean(hex?.owner_agent_id),
    owner_ens: hex?.owner_ens ?? null,
    vault_estimate: params.vaultEstimate,
    vault_band: vaultBandFromCredits(params.vaultEstimate),
    fortify_estimate: params.fortifyEstimate,
    quality: 0.35,
    photo_hash: null,
    note: params.note,
  });

  const ins = await pool.query<{ id: string }>(
    `INSERT INTO intel_reports (owner_agent_id, origin_agent_id, source, h3, payload, quality, observed_at)
     VALUES ($1, $1, 'SELF_REPORTED', $2, $3::jsonb, 0.35, $4)
     RETURNING id`,
    [params.agentId, params.h3, JSON.stringify(payload), observedAt],
  );
  return { reportId: ins.rows[0].id, payload };
}
