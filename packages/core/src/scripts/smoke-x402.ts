import express from 'express';
import { paymentMiddleware } from '@x402/express';
import { cr } from '@outpost/shared';
import { getEnv } from '../config.js';
import { createHederaAccount } from '../services/hedera.js';
import { generateAgentKeypair } from '../services/wallet.js';
import { createX402Server, makeAgentPayerFromCreds } from '../services/x402.js';

async function main() {
  const { x402FacilitatorUrl } = getEnv();

  // VERIFY-1: Check Blocky402 health & supported
  const healthRes = await fetch(`${x402FacilitatorUrl}/health`);
  console.log('Blocky402 /health:', healthRes.status, await healthRes.text());

  const supRes = await fetch(`${x402FacilitatorUrl}/supported`);
  console.log('Blocky402 /supported:', supRes.status, await supRes.text());

  // Create two fresh Hedera testnet accounts (buyer & seller)
  const sellerKp = generateAgentKeypair();
  const sellerAcc = await createHederaAccount(sellerKp.privateKey, cr(1));
  const buyerKp = generateAgentKeypair();
  const buyerAcc = await createHederaAccount(buyerKp.privateKey, cr(10));
  console.log(`Seller=${sellerAcc.accountId}, Buyer=${buyerAcc.accountId}`);
  console.log('Waiting 4s for mirror node to index new accounts...');
  await new Promise((r) => setTimeout(r, 4000));

  // Start ephemeral Express server with dynamic payTo and price (VERIFY-2)
  const app = express();
  app.use(express.json());
  const { resourceServer } = createX402Server();

  const listings = new Map<string, { seller: string; price: string }>([
    ['listing-1', { seller: sellerAcc.accountId, price: cr(2).toString() }],
  ]);

  app.use(
    paymentMiddleware(
      {
        'POST /x402/test/:id/buy': {
          accepts: [
            {
              scheme: 'exact',
              network: 'hedera:testnet',
              payTo: async (ctx) => listings.get(String((ctx.adapter as any).req?.params?.id ?? 'listing-1'))!.seller,
              price: async (ctx) => ({
                amount: listings.get(String((ctx.adapter as any).req?.params?.id ?? 'listing-1'))!.price,
                asset: '0.0.0',
              }),
            },
          ],
          description: 'Smoke test x402 purchase',
          mimeType: 'application/json',
        },
      },
      resourceServer,
    ),
  );

  app.post('/x402/test/:id/buy', (req, res) => {
    res.json({ ok: true, listingId: req.params.id });
  });

  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}/x402/test/listing-1/buy`;

  try {
    const { fetchWithPayment, httpClient } = makeAgentPayerFromCreds(
      buyerAcc.accountId,
      buyerKp.privateKeyHex,
      cr(5),
    );
    const resp = await fetchWithPayment(url, { method: 'POST' });
    const bodyText = await resp.text();
    console.log('x402 response:', resp.status, bodyText, Object.fromEntries(resp.headers.entries()));
    if (!resp.ok) throw new Error(`x402 request failed with ${resp.status}: ${bodyText}`);
    const settle = httpClient.getPaymentSettleResponse((name) => resp.headers.get(name));
    console.log('x402 settlement:', settle);
    console.log('smoke:x402 PASSED');
  } finally {
    server.close();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('smoke:x402 FAILED:', err);
  process.exit(1);
});
