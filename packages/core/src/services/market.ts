import { cr, ECON, SurveyReportSchema } from '@outpost/shared';
import { getPool, withTransaction } from '../db/index.js';
import { areAgentsLinked } from './agent.js';
import { emitEvent } from './events.js';
import { recordLedgerEntries } from './ledger.js';
import { enqueueOutbox } from './outbox.js';

export function computeEffectivePrice(
  basePriceTinybars: bigint,
  observedAt: Date,
  isResaleAfterHold = false,
): bigint {
  const ageS = Math.max(0, (Date.now() - observedAt.getTime()) / 1000);
  const decay = Math.pow(0.5, ageS / ECON.FRESHNESS_HALFLIFE_S);
  const floor = Number(basePriceTinybars) * ECON.PRICE_FLOOR_PCT;
  let price = Math.max(floor, Number(basePriceTinybars) * decay);
  if (isResaleAfterHold) {
    price *= ECON.RESALE_PRICE_PCT;
  }
  const rounded = BigInt(Math.max(1_000_000, Math.round(price))); // min 1 credit
  return rounded;
}

export async function listIntel(params: {
  sellerAgentId: string;
  reportId: string;
  priceCredits: number;
  exclusive?: boolean;
}) {
  const basePrice = cr(params.priceCredits);
  return withTransaction(async (client) => {
    const repRes = await client.query<{
      id: string;
      owner_agent_id: string;
      h3: string;
      invalidated_at: Date | null;
    }>('SELECT id, owner_agent_id, h3, invalidated_at FROM intel_reports WHERE id = $1 FOR UPDATE', [
      params.reportId,
    ]);
    const report = repRes.rows[0];
    if (!report || report.owner_agent_id !== params.sellerAgentId) {
      throw new Error('Report not owned by seller');
    }
    if (report.invalidated_at) {
      throw new Error('Cannot list invalidated report');
    }

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM listings WHERE report_id = $1 AND state IN ('ACTIVE','HELD')`,
      [params.reportId],
    );
    if (existing.rows.length > 0) {
      throw new Error('Report already listed');
    }

    const ins = await client.query<{ id: string }>(
      `INSERT INTO listings (kind, seller_agent_id, report_id, base_price, exclusive, state)
       VALUES ('INTEL', $1, $2, $3, $4, 'ACTIVE')
       RETURNING id`,
      [params.sellerAgentId, params.reportId, basePrice.toString(), params.exclusive ?? false],
    );

    const listingId = ins.rows[0].id;
    await emitEvent(
      {
        type: 'intel.listed',
        visibility: 'PUBLIC',
        agentId: params.sellerAgentId,
        h3: report.h3,
        payload: { listingId, priceCredits: params.priceCredits, exclusive: params.exclusive ?? false },
      },
      client,
    );
    return { listingId };
  });
}

export async function getListingQuote(listingId: string) {
  const res = await getPool().query<{
    id: string;
    kind: string;
    seller_agent_id: string;
    seller_hedera_id: string;
    seller_ens: string;
    report_id: string;
    base_price: string;
    exclusive: boolean;
    state: string;
    held_by_agent_id: string | null;
    held_until: Date | null;
    observed_at: Date;
    h3: string;
    quality: number;
    seller_rep: number;
  }>(
    `SELECT l.id, l.kind, l.seller_agent_id, aw.hedera_account_id AS seller_hedera_id, a.ens_name AS seller_ens,
            l.report_id, l.base_price::text, l.exclusive, l.state, l.held_by_agent_id, l.held_until,
            r.observed_at, r.h3, r.quality, COALESCE(rep.accuracy_ema, 0.5) AS seller_rep
     FROM listings l
     JOIN agents a ON a.id = l.seller_agent_id
     JOIN agent_wallets aw ON aw.agent_id = a.id
     JOIN intel_reports r ON r.id = l.report_id
     LEFT JOIN reputation rep ON rep.agent_id = a.id
     WHERE l.id = $1`,
    [listingId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const isResale = row.exclusive && row.held_until !== null && row.held_until.getTime() < Date.now();
  const effectivePrice = computeEffectivePrice(BigInt(row.base_price), row.observed_at, isResale);
  const quoteExpiresAt = new Date(Date.now() + ECON.QUOTE_LOCK_SECONDS * 1000).toISOString();

  return {
    ...row,
    effectivePrice,
    quoteExpiresAt,
  };
}

export async function settleIntelPurchase(params: {
  listingId: string;
  buyerAgentId: string;
  paidTinybars: bigint;
  hederaTxId: string | null;
  x402Settlement: Record<string, unknown> | null;
}) {
  if (await areAgentsLinked(params.buyerAgentId, '')) {
    // checked below once sellerAgentId is known
  }

  return withTransaction(async (client) => {
    const lockRes = await client.query<{
      id: string;
      seller_agent_id: string;
      report_id: string;
      base_price: string;
      exclusive: boolean;
      state: string;
      held_by_agent_id: string | null;
      held_until: Date | null;
      h3: string;
      origin_agent_id: string;
      source: string;
      payload: unknown;
      quality: number;
      observed_at: Date;
    }>(
      `SELECT l.id, l.seller_agent_id, l.report_id, l.base_price::text, l.exclusive, l.state,
              l.held_by_agent_id, l.held_until,
              r.h3, r.origin_agent_id, r.source, r.payload, r.quality, r.observed_at
       FROM listings l
       JOIN intel_reports r ON r.id = l.report_id
       WHERE l.id = $1
       FOR UPDATE OF l`,
      [params.listingId],
    );

    const row = lockRes.rows[0];
    if (!row) throw new Error('Listing not found');
    if (row.seller_agent_id === params.buyerAgentId) throw new Error('Self-purchase blocked');
    if (await areAgentsLinked(params.buyerAgentId, row.seller_agent_id)) {
      throw new Error('Same-owner purchase blocked');
    }

    const now = Date.now();
    if (row.state === 'HELD' && row.held_until && row.held_until.getTime() > now && row.held_by_agent_id !== params.buyerAgentId) {
      throw new Error('LISTING_HELD');
    }
    if (row.state !== 'ACTIVE' && row.state !== 'HELD') {
      throw new Error('Listing is not available');
    }

    const fee = (params.paidTinybars * BigInt(Math.round(ECON.MARKET_FEE_PCT * 100))) / 100n;

    if (row.exclusive && row.held_by_agent_id === null) {
      const heldUntil = new Date(now + ECON.EXCLUSIVITY_SECONDS * 1000);
      await client.query(
        `UPDATE listings SET state = 'HELD', held_by_agent_id = $2, held_until = $3 WHERE id = $1`,
        [row.id, params.buyerAgentId, heldUntil],
      );
    } else if (row.exclusive) {
      await client.query(`UPDATE listings SET state = 'SOLD_OUT' WHERE id = $1`, [row.id]);
    }

    // Validate & strip note before delivering to buyer agent
    const parsed = SurveyReportSchema.parse(row.payload);
    const { note: _stripped, ...cleanReport } = parsed;

    const copyIns = await client.query<{ id: string }>(
      `INSERT INTO intel_reports (owner_agent_id, origin_agent_id, source, h3, payload, quality, observed_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       RETURNING id`,
      [
        params.buyerAgentId,
        row.origin_agent_id,
        row.source,
        row.h3,
        JSON.stringify(cleanReport),
        row.quality,
        row.observed_at,
      ],
    );
    const deliveredReportId = copyIns.rows[0].id;

    const purchIns = await client.query<{ id: string }>(
      `INSERT INTO purchases (listing_id, buyer_agent_id, seller_agent_id, price, fee, x402_settlement, hedera_tx_id, delivered_report_id, delivered_payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb)
       RETURNING id`,
      [
        row.id,
        params.buyerAgentId,
        row.seller_agent_id,
        params.paidTinybars.toString(),
        fee.toString(),
        JSON.stringify(params.x402Settlement ?? {}),
        params.hederaTxId,
        deliveredReportId,
        JSON.stringify(cleanReport),
      ],
    );
    const purchaseId = purchIns.rows[0].id;

    // Ledger + 5% marketplace fee outbox transfer (seller -> SINK)
    await recordLedgerEntries(
      [
        { account: `AGENT:${params.buyerAgentId}`, delta: -params.paidTinybars, reason: 'INTEL_BUY', refType: 'purchase', refId: purchaseId },
        { account: `AGENT:${row.seller_agent_id}`, delta: params.paidTinybars - fee, reason: 'INTEL_SALE', refType: 'purchase', refId: purchaseId },
        { account: 'SINK', delta: fee, reason: 'MARKET_FEE', refType: 'purchase', refId: purchaseId },
      ],
      client,
    );

    if (fee > 0n) {
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `purchase:${purchaseId}:fee`,
          payload: {
            fromAgentId: row.seller_agent_id,
            toPool: 'SINK',
            tinybars: fee.toString(),
            memo: `OP:FEE:${purchaseId.slice(0, 8)}`,
          },
        },
        client,
      );
    }

    // Update seller reputation against truth
    const truthRes = await client.query<{ richness: string; accessibility: number }>(
      'SELECT richness::text, accessibility FROM hex_truth WHERE h3 = $1',
      [row.h3],
    );
    const truth = truthRes.rows[0];
    let accuracy = 0.5;
    if (truth) {
      const errRich = Math.abs(cleanReport.richness - Number(truth.richness)) / 1.5;
      const errAcc = Math.abs(cleanReport.accessibility - truth.accessibility) / 4;
      accuracy = Math.max(0, Math.min(1, 1 - (errRich + errAcc) / 2));
    }

    const distinctRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(DISTINCT buyer_agent_id)::text AS cnt FROM purchases WHERE seller_agent_id = $1`,
      [row.seller_agent_id],
    );
    const distinctBuyers = Number(distinctRes.rows[0]?.cnt ?? 1);

    await client.query(
      `UPDATE reputation
       SET accuracy_ema = 0.8 * accuracy_ema + 0.2 * $2,
           distinct_buyers = $3,
           sales = sales + 1,
           updated_at = now()
       WHERE agent_id = $1`,
      [row.seller_agent_id, accuracy, distinctBuyers],
    );

    await emitEvent(
      {
        type: 'intel.purchased',
        visibility: 'PUBLIC',
        agentId: params.buyerAgentId,
        h3: row.h3,
        hederaTxId: params.hederaTxId,
        payload: { purchaseId, listingId: row.id, sellerId: row.seller_agent_id, price: params.paidTinybars.toString() },
      },
      client,
    );

    await emitEvent(
      {
        type: 'x402.payment',
        visibility: 'PUBLIC',
        agentId: params.buyerAgentId,
        hederaTxId: params.hederaTxId,
        payload: { purchaseId, amount: params.paidTinybars.toString(), sellerId: row.seller_agent_id },
      },
      client,
    );

    return { purchaseId, report: cleanReport };
  });
}
