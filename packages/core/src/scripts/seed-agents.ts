import { closePools } from '../db/index.js';
import { createAgentSaga } from '../services/agent.js';

const DEMO_ROSTER = [
  {
    label: 'scout01',
    archetype: 'SCOUT' as const,
    startCredits: 300,
    strategy: {
      risk_tolerance: 0.3,
      time_horizon_epochs: 6,
      intel_budget_pct: 0.25,
      expansion_bias: 0.0,
      raid_bias: 0.0,
      objective: 'Maximise profit selling accurate hex surveys. Observe hexes buyers are likely to want.',
    },
    mandate: {
      max_spend_per_action: 40,
      epoch_spend_cap: 80,
      survival_reserve: 40,
      approval_threshold: 150,
      max_open_missions: 3,
      max_vault_exposure_pct: 0,
      allowed_actions: [
        'post_mission:OBSERVE',
        'buy_intel',
        'publish_intel_listing',
        'update_listing_price',
        'withdraw_listing',
        'buy_skill',
        'set_objective',
        'write_memory',
      ],
    },
  },
  {
    label: 'commander01',
    archetype: 'COMMANDER' as const,
    startCredits: 700,
    strategy: {
      risk_tolerance: 0.5,
      time_horizon_epochs: 8,
      intel_budget_pct: 0.2,
      expansion_bias: 0.7,
      raid_bias: 0.4,
      objective: 'Hold profitable territory and raid when expected loot exceeds cost.',
    },
    mandate: {
      max_spend_per_action: 150,
      epoch_spend_cap: 250,
      survival_reserve: 80,
      approval_threshold: 250,
      max_open_missions: 2,
      max_vault_exposure_pct: 60,
      allowed_actions: [
        'post_mission:OBSERVE',
        'post_mission:CAPTURE',
        'post_mission:RAID',
        'cancel_mission',
        'buy_intel',
        'buy_service',
        'topup_vault',
        'queue_withdraw_vault',
        'fortify',
        'buy_skill',
        'set_objective',
        'write_memory',
      ],
    },
  },
  {
    label: 'merchant01',
    archetype: 'MERCHANT' as const,
    startCredits: 400,
    strategy: {
      risk_tolerance: 0.4,
      time_horizon_epochs: 10,
      intel_budget_pct: 0.3,
      expansion_bias: 0.1,
      raid_bias: 0.0,
      objective: 'Grow treasury through trade and services. Buy intel only to resell or to serve a brief.',
    },
    mandate: {
      max_spend_per_action: 60,
      epoch_spend_cap: 100,
      survival_reserve: 50,
      approval_threshold: 150,
      max_open_missions: 2,
      max_vault_exposure_pct: 30,
      allowed_actions: [
        'post_mission:OBSERVE',
        'buy_intel',
        'publish_intel_listing',
        'update_listing_price',
        'withdraw_listing',
        'publish_service_listing',
        'buy_skill',
        'set_objective',
        'write_memory',
      ],
    },
  },
  {
    label: 'drifter01',
    archetype: 'COMMANDER' as const,
    startCredits: 150,
    tickIntervalS: 30,
    strategy: {
      risk_tolerance: 0.9,
      time_horizon_epochs: 3,
      intel_budget_pct: 0.1,
      expansion_bias: 0.9,
      raid_bias: 0.8,
      objective: 'Take big swings. Capture quickly, raid weak vaults.',
    },
    mandate: {
      max_spend_per_action: 120,
      epoch_spend_cap: 200,
      survival_reserve: 0,
      approval_threshold: null,
      max_open_missions: 2,
      max_vault_exposure_pct: 90,
      allowed_actions: [
        'post_mission:OBSERVE',
        'post_mission:CAPTURE',
        'post_mission:RAID',
        'cancel_mission',
        'buy_intel',
        'topup_vault',
        'queue_withdraw_vault',
        'fortify',
        'set_objective',
        'write_memory',
      ],
    },
  },
  {
    label: 'rogue01',
    archetype: 'ROGUE' as const,
    startCredits: 100,
    isScripted: true,
    strategy: {
      risk_tolerance: 1.0,
      time_horizon_epochs: 1,
      intel_budget_pct: 0,
      expansion_bias: 0,
      raid_bias: 0,
      objective: 'List poisoned intel.',
    },
    mandate: {
      max_spend_per_action: 10,
      epoch_spend_cap: 10,
      survival_reserve: 0,
      approval_threshold: null,
      max_open_missions: 1,
      max_vault_exposure_pct: 0,
      allowed_actions: ['publish_intel_listing'],
    },
  },
];

async function main() {
  for (const spec of DEMO_ROSTER) {
    const res = await createAgentSaga({
      ownerPlayerId: null,
      label: spec.label,
      archetype: spec.archetype,
      startCredits: spec.startCredits,
      strategy: spec.strategy,
      mandate: spec.mandate,
      tickIntervalS: spec.tickIntervalS,
      isScripted: spec.isScripted,
    });
    console.log(`Seeded ${res.ensName} -> ${res.hederaAccountId} (${res.agentId})`);
  }
  await closePools();
  process.exit(0);
}

main().catch((err) => {
  console.error('seed:agents FAILED:', err);
  process.exit(1);
});
