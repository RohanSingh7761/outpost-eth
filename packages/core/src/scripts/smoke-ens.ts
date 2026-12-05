import { getEnv } from '../config.js';
import { createEnsSubname, resolveEnsName, resolveEnsText } from '../services/ens.js';

async function main() {
  const env = getEnv();
  console.log(`ENS Parent: ${env.ensParentName}`);
  const testLabel = `smoke-${Date.now().toString().slice(-4)}`;
  const res = await createEnsSubname({
    label: testLabel,
    agentEvmAddress: '0x000000000000000000000000000000000000dEaD',
    textRecords: {
      'com.outpost.archetype': 'SCOUT',
      description: 'OUTPOST smoke test',
    },
  });
  console.log('Created ENS subname:', res);
  if (!res.fallback) {
    const addr = await resolveEnsName(res.ensName);
    const arch = await resolveEnsText(res.ensName, 'com.outpost.archetype');
    console.log('Resolved:', { addr, arch });
  }
}

main().catch((err) => {
  console.error('smoke:ens FAILED:', err);
  process.exit(1);
});
