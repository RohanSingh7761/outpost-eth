import { wrapFetchWithPayment } from '@x402/fetch';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { ExactHederaScheme as ExactHederaClientScheme } from '@x402/hedera/exact/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactHederaScheme as ExactHederaServerScheme } from '@x402/hedera/exact/server';
import { getEnv } from '../config.js';
import { getAgentWalletCredentials } from './wallet.js';

export function makeAgentPayerFromCreds(
  hederaAccountId: string,
  privateKeyHex: string,
  capTinybars: bigint,
) {
  const network = getEnv().x402Network as `hedera:${string}`;
  const signer = createClientHederaSigner(hederaAccountId, PrivateKey.fromStringECDSA(privateKeyHex), { network });
  const client = new x402Client()
    .register('hedera:*', new ExactHederaClientScheme(signer))
    .setSpendControls({
      allowedAssets: [
        {
          network,
          asset: '0.0.0',
          maxAmountPerPayment: capTinybars.toString(),
        },
      ],
    });
  return {
    fetchWithPayment: wrapFetchWithPayment(fetch, client),
    httpClient: new x402HTTPClient(client),
  };
}

export async function makeAgentPayer(agentId: string, capTinybars: bigint) {
  const creds = await getAgentWalletCredentials(agentId);
  return makeAgentPayerFromCreds(creds.hederaAccountId, creds.privateKeyHex, capTinybars);
}

export function createX402Server() {
  const { x402FacilitatorUrl } = getEnv();
  const facilitator = new HTTPFacilitatorClient({ url: x402FacilitatorUrl });
  const resourceServer = new x402ResourceServer(facilitator).register(
    'hedera:*',
    new ExactHederaServerScheme({
      defaultAssets: {
        'hedera:testnet': { asset: '0.0.0', decimals: 8 },
      },
    }),
  );
  return { facilitator, resourceServer };
}
