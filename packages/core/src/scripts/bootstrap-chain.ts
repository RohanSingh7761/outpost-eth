import fs from 'node:fs/promises';
import path from 'node:path';
import { cr } from '@outpost/shared';
import { getEnv } from '../config.js';
import { createHcsTopic, createHederaAccount } from '../services/hedera.js';
import { generateAgentKeypair } from '../services/wallet.js';

async function main() {
  const env = getEnv();
  const envLocalPath = path.join(env.repoRoot, '.env.local');

  const lines: string[] = [];

  async function makePool(name: string, initialCredits: number) {
    const kp = generateAgentKeypair();
    const { accountId } = await createHederaAccount(kp.privateKey, cr(initialCredits));
    console.log(`Created ${name}: ${accountId} (${initialCredits} cr)`);
    lines.push(`HEDERA_${name}_ID=${accountId}`);
    if (name !== 'SINK') {
      lines.push(`HEDERA_${name}_KEY=${kp.privateKeyHex}`);
    }
  }

  if (!env.hederaTreasuryId) await makePool('TREASURY', 2000);
  if (!env.hederaEmissionPoolId) await makePool('EMISSION_POOL', 3000);
  if (!env.hederaEscrowId) await makePool('ESCROW', 200);
  if (!env.hederaVaultPoolId) await makePool('VAULT_POOL', 100);
  if (!env.hederaSinkId) await makePool('SINK', 10);

  if (!env.outpostEventsTopicId) {
    const topicId = await createHcsTopic('OUTPOST Events');
    console.log(`Created HCS topic: ${topicId}`);
    lines.push(`OUTPOST_EVENTS_TOPIC_ID=${topicId}`);
  }

  if (lines.length > 0) {
    let existing = '';
    try {
      existing = await fs.readFile(envLocalPath, 'utf8');
    } catch {
      existing = '';
    }
    const content = (existing ? existing.trimEnd() + '\n' : '') + lines.join('\n') + '\n';
    await fs.writeFile(envLocalPath, content, 'utf8');
    console.log(`Wrote ${lines.length} entries to .env.local`);
  } else {
    console.log('All pool accounts and topic already configured.');
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('bootstrap:chain FAILED:', err);
  process.exit(1);
});
