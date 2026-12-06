import { Router } from 'express';
import { paymentMiddleware } from '@x402/express';
import {
  computeEffectivePrice,
  createSelfReportedIntel,
  createX402Server,
  getListingQuote,
  getPool,
  listIntel,
  settleIntelPurchase,
} from '@outpost/core';
import { JudgeIntelBodySchema, toCredits } from '@outpost/shared';

export const marketRouter = Router();

marketRouter.get('/listings', async (req, res) => {
  const rows = await getPool().query<{
    id: string;
    kind: string;
    seller_agent_id: string;
    seller_ens: string;
    seller_archetype: string;
    seller_rep: number;
    base_price: string;
    exclusive: boolean;
    state: string;
    held_by_agent_id: string | null;
    held_until: Date | null;
    observed_at: Date | null;
    h3: string | null;
    hex_name: string | null;
    quality: number | null;
    verified: boolean | null;
  }>(
    `SELECT l.id, l.kind, l.seller_agent_id, a.ens_name AS seller_ens, a.archetype AS seller_archetype,
            COALESCE(rep.accuracy_ema, 0.5) AS seller_rep,
            l.base_price::text, l.exclusive, l.state, l.held_by_agent_id, l.held_until,
            r.observed_at, r.h3, h.name AS hex_name, r.quality,
            (r.source = 'COURIER') AS verified
     FROM listings l
     JOIN agents a ON a.id = l.seller_agent_id
     LEFT JOIN intel_reports r ON r.id = l.report_id
     LEFT JOIN hexes h ON h.h3 = r.h3
     LEFT JOIN reputation rep ON rep.agent_id = a.id
     WHERE l.state IN ('ACTIVE','HELD')
     ORDER BY l.created_at DESC
     LIMIT 50`,
  );

  const listings = rows.rows.map((r) => {
    const isResale = r.exclusive && r.held_until !== null && r.held_until.getTime() < Date.now();
    const effective = computeEffectivePrice(BigInt(r.base_price), r.observed_at ?? new Date(), isResale);
    return {
      ...r,
      effective_price: effective.toString(),
      effective_credits: toCredits(effective),
      base_credits: toCredits(BigInt(r.base_price)),
      age_s: r.observed_at ? Math.round((Date.now() - r.observed_at.getTime()) / 1000) : 0,
    };
  });
  res.json({ listings });
});

marketRouter.get('/listings/:id', async (req, res) => {
  const quote = await getListingQuote(req.params.id);
  if (!quote) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Listing not found' } });
    return;
  }
  res.json({
    id: quote.id,
    seller_ens: quote.seller_ens,
    price: quote.effectivePrice.toString(),
    price_credits: toCredits(quote.effectivePrice),
    quote_expires_at: quote.quoteExpiresAt,
    state: quote.state,
  });
});

function extractListingId(ctx: any): string {
  const req = ctx?.adapter?.req;
  const fromParam = req?.params?.listingId;
  if (fromParam) return String(fromParam);
  const reqPath = String(ctx?.adapter?.getPath?.() ?? req?.originalUrl ?? req?.url ?? '');
  const match = reqPath.match(/\/intel\/([^/]+)\/buy/i);
  return match?.[1] ?? '';
}

export function buildX402IntelRouter() {
  const router = Router();
  const { resourceServer } = createX402Server();

  router.use(
    paymentMiddleware(
      {
        'POST /api/x402/intel/:listingId/buy': {
          accepts: [
            {
              scheme: 'exact',
              network: 'hedera:testnet',
              payTo: async (ctx) => {
                const listingId = extractListingId(ctx);
                const q = await getListingQuote(listingId);
                if (!q) throw new Error('Listing not found');
                return q.seller_hedera_id;
              },
              price: async (ctx) => {
                const listingId = extractListingId(ctx);
                const q = await getListingQuote(listingId);
                if (!q) throw new Error('Listing not found');
                return { amount: q.effectivePrice.toString(), asset: '0.0.0' };
              },
            },
          ],
          description: 'Purchase a hex intel report',
          mimeType: 'application/json',
        },
      },
      resourceServer,
    ),
  );

  router.post('/api/x402/intel/:listingId/buy', async (req, res) => {
    try {
      const buyerAgentId = String(req.headers['x-outpost-agent'] ?? '');
      if (!buyerAgentId) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'X-Outpost-Agent header required' } });
        return;
      }
      const quote = await getListingQuote(req.params.listingId);
      if (!quote) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Listing not found' } });
        return;
      }
      const result = await settleIntelPurchase({
        listingId: req.params.listingId,
        buyerAgentId,
        paidTinybars: quote.effectivePrice,
        hederaTxId: null,
        x402Settlement: null,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err instanceof Error ? err.message : 'Purchase failed' } });
    }
  });

  return router;
}

export const judgeRouter = Router();

judgeRouter.post('/intel', async (req, res) => {
  const parsed = JudgeIntelBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid judge intel payload', details: parsed.error.flatten() } });
    return;
  }
  // Use merchant01 or rogue01 as the guest seller proxy so x402 payTo resolves to a real Hedera account
  const sellerRes = await getPool().query<{ id: string; ens_name: string }>(
    `SELECT id, ens_name FROM agents WHERE state = 'ACTIVE' ORDER BY created_at ASC LIMIT 1`,
  );
  const seller = sellerRes.rows[0];
  if (!seller) {
    res.status(400).json({ error: { code: 'NOT_FOUND', message: 'No active seller agent available' } });
    return;
  }

  const { reportId } = await createSelfReportedIntel({
    agentId: seller.id,
    observerEns: 'judge.outpost.eth',
    h3: parsed.data.h3,
    richness: parsed.data.richness,
    accessibility: parsed.data.accessibility,
    footfall: parsed.data.footfall,
    hazard: parsed.data.hazard,
    vaultEstimate: parsed.data.vault_estimate,
    fortifyEstimate: parsed.data.fortify_estimate,
    note: parsed.data.note,
  });

  const { listingId } = await listIntel({
    sellerAgentId: seller.id,
    reportId,
    priceCredits: parsed.data.price,
  });

  res.status(201).json({ listingId, reportId });
});
