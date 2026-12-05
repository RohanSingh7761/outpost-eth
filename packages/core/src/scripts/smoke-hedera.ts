import { cr } from '@outpost/shared';
import { getEnv } from '../config.js';
import {
  createHcsTopic,
  createHederaAccount,
  getMirrorAccountBalanceTinybars,
  getMirrorTxStatus,
  submitHcsMessage,
  transferHbar,
} from '../services/hedera.js';
import { generateAgentKeypair } from '../services/wallet.js';

async function main() {
  const env = getEnv();
  console.log(`Operator: ${env.hederaOperatorId} (${env.hederaNetwork})`);

  const opBal = await getMirrorAccountBalanceTinybars(env.hederaOperatorId);
  console.log(`Operator mirror balance: ${Number(opBal) / 1e8} HBAR`);

  // 1. Create ECDSA account with EVM alias (VERIFY-4)
  const kp = generateAgentKeypair();
  const created = await createHederaAccount(kp.privateKey, cr(2)); // 2 credits = 0.02 HBAR
  console.log(`Created account ${created.accountId}, evm=${created.evmAddress}, tx=${created.txId}`);

  // 2. Transfer 1 credit back to operator
  const xfer = await transferHbar({
    fromAccountId: created.accountId,
    fromPrivateKey: kp.privateKeyHex,
    toAccountId: env.hederaOperatorId,
    tinybars: cr(1),
    memo: 'OP:SMOKE_HEDERA',
  });
  console.log(`Transfer tx=${xfer.txId}, status=${xfer.status}`);

  // 3. Create HCS topic & submit message (VERIFY-10)
  const topicId = env.outpostEventsTopicId || (await createHcsTopic('OUTPOST Smoke Test'));
  const msg = JSON.stringify({ v: 1, t: 'smoke.test', ts: new Date().toISOString() });
  const hcs = await submitHcsMessage(topicId, msg);
  console.log(`HCS topic=${topicId}, seq=${hcs.sequence}, tx=${hcs.txId}`);

  // 4. Mirror node check (wait briefly for mirror propagation)
  await new Promise((r) => setTimeout(r, 3500));
  const mirror = await getMirrorTxStatus(xfer.txId);
  console.log('Mirror tx check:', mirror);
  console.log('smoke:hedera PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('smoke:hedera FAILED:', err);
  process.exit(1);
});
