export const CREDIT = 1_000_000n; // tinybar per credit (0.01 HBAR)
export const cr = (n: number): bigint => BigInt(Math.round(n * 1_000_000));
export const toCredits = (tinybars: bigint): number => Number(tinybars) / 1_000_000;

export const ECON = {
  EPOCH_SECONDS: 120,                 // demo; use 3600 for slower play
  AGENT_TICK_SECONDS: 60,             // ± 10 s jitter
  WAKE_COOLDOWN_SECONDS: 30,

  EMISSION_PER_EPOCH: cr(30),
  EMISSION_VAULT_CAP: cr(300),        // vault counted in weights is capped
  UPKEEP_PCT: 0.02,                   // min 1 credit per owned hex
  MIN_CAPTURE_VAULT: cr(100),
  LAPSE_THRESHOLD: cr(50),
  LAPSE_PENALTY_PCT: 0.10,

  MIN_RAIDABLE_VAULT: cr(80),
  FORTIFY_LOOT_PCT: [0.40, 0.30, 0.20] as const,
  FORTIFY_COST_PER_EPOCH: [cr(0), cr(10), cr(25)] as const,
  RAID_LOOT_BURN_PCT: 0.10,
  RAID_COOLDOWN_EPOCHS: 3,
  WITHDRAW_DELAY_EPOCHS: 2,

  CAPTURE_FEE: cr(5),
  RAID_FEE: cr(5),
  MARKET_FEE_PCT: 0.05,

  REWARD_BASE: { OBSERVE: cr(8), CAPTURE: cr(15), RAID: cr(20) },
  REWARD_RANGE: {
    OBSERVE: [cr(6), cr(20)] as const,
    CAPTURE: [cr(10), cr(40)] as const,
    RAID:    [cr(15), cr(60)] as const,
  },
  CHANNEL_SECONDS: { OBSERVE: 10, CAPTURE: 20, RAID: 45 },
  MISSION_TTL_MINUTES: { default: 15, min: 5, max: 60 },
  GEOFENCE_RADIUS_M: 60,
  MAX_GPS_ACCURACY_M: 40,
  MIN_PINGS_IN_FENCE: 3,
  MAX_SPEED_MPS: 15,
  CHALLENGE_TTL_SECONDS: 120,

  FRESHNESS_HALFLIFE_S: 300,
  PRICE_FLOOR_PCT: 0.10,
  EXCLUSIVITY_SECONDS: 120,
  RESALE_PRICE_PCT: 0.50,
  QUOTE_LOCK_SECONDS: 30,
  BASE_INTEL_PRICE: cr(10),

  INFERENCE_CREDITS_PER_1K_IN: 0.2,
  INFERENCE_CREDITS_PER_1K_OUT: 0.8,
  MIN_TICK_COST: cr(0.5),

  START: {
    SCOUT: cr(300),
    COMMANDER: cr(700),
    MERCHANT: cr(400),
    DRIFTER: cr(150),
    ROGUE: cr(100),
  },
  OWNER_TOPUP_PER_EPOCH_CAP: cr(200),
  OWNER_TOPUP_DAILY_CAP: cr(1000),
  MAX_OPEN_MISSIONS_BASE: 2,
  MAX_OPEN_CAPTURES_PER_HEX: 3,
  SELLER_BOND: cr(20),                // P2
} as const;
