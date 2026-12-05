import { z } from 'zod';

export const AgentArchetype = z.enum(['SCOUT', 'COMMANDER', 'MERCHANT', 'GUARDIAN', 'ROGUE', 'EXTERNAL']);
export type AgentArchetype = z.infer<typeof AgentArchetype>;

export const AgentState = z.enum(['CREATING', 'ACTIVE', 'STRAINED', 'DORMANT', 'PAUSED', 'FROZEN', 'ARCHIVED']);
export type AgentState = z.infer<typeof AgentState>;

export const HexStatus = z.enum(['UNCLAIMED', 'OWNED', 'CONTESTED']);
export type HexStatus = z.infer<typeof HexStatus>;

export const MissionKind = z.enum(['OBSERVE', 'CAPTURE', 'RAID']);
export type MissionKind = z.infer<typeof MissionKind>;

export const MissionState = z.enum([
  'OPEN',
  'ACCEPTED',
  'ARRIVED',
  'CHANNELING',
  'SUBMITTED',
  'VERIFIED',
  'SETTLED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);
export type MissionState = z.infer<typeof MissionState>;

export const ListingKind = z.enum(['INTEL', 'SERVICE', 'SKILL']);
export type ListingKind = z.infer<typeof ListingKind>;

export const ListingState = z.enum(['ACTIVE', 'HELD', 'SOLD_OUT', 'WITHDRAWN', 'EXPIRED']);
export type ListingState = z.infer<typeof ListingState>;

export const OutboxState = z.enum(['PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED']);
export type OutboxState = z.infer<typeof OutboxState>;

export const TickTrigger = z.enum(['SCHEDULE', 'WAKE', 'MANUAL']);
export type TickTrigger = z.infer<typeof TickTrigger>;

export const EventVis = z.enum(['PUBLIC', 'OWNER', 'ADMIN']);
export type EventVis = z.infer<typeof EventVis>;

export const ErrorCode = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'POLICY_BLOCKED',
  'INSUFFICIENT_FUNDS',
  'HEX_STATE_INVALID',
  'MISSION_STATE_INVALID',
  'COOLDOWN_ACTIVE',
  'PRICE_CHANGED',
  'LISTING_HELD',
  'GEOFENCE_FAIL',
  'CHALLENGE_INVALID',
  'RATE_LIMITED',
  'CHAIN_ERROR',
  'WORLD_PAUSED',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ENS_LABEL_REGEX = /^[a-z0-9-]{3,20}$/;

export const StrategySchema = z.object({
  risk_tolerance: z.number().min(0).max(1),
  time_horizon_epochs: z.number().int().min(1).max(100),
  intel_budget_pct: z.number().min(0).max(1),
  expansion_bias: z.number().min(0).max(1),
  raid_bias: z.number().min(0).max(1),
  objective: z.string().max(500),
});
export type Strategy = z.infer<typeof StrategySchema>;

export const MandateInputSchema = z.object({
  max_spend_per_action: z.number().positive(),
  epoch_spend_cap: z.number().positive(),
  survival_reserve: z.number().min(0),
  approval_threshold: z.number().positive().nullable(),
  max_open_missions: z.number().int().min(1).max(4).default(2),
  max_vault_exposure_pct: z.number().int().min(0).max(100).default(60),
  allowed_actions: z.array(z.string()).min(1),
});
export type MandateInput = z.infer<typeof MandateInputSchema>;

export const SurveyReportSchema = z.object({
  type: z.literal('SURVEY'),
  hex_id: z.string(),
  observed_at: z.string().datetime(),
  observer: z.string(),
  source: z.enum(['COURIER', 'SELF_REPORTED']),
  verified: z.boolean(),
  richness: z.number().min(0).max(3),
  accessibility: z.number().int().min(1).max(5),
  footfall: z.number().int().min(1).max(5),
  hazard: z.number().int().min(1).max(5),
  owner_present: z.boolean(),
  owner_ens: z.string().nullable(),
  vault_estimate: z.number().min(0).max(100000).nullable(),
  vault_band: z.enum(['NONE', 'LOW', 'MID', 'HIGH', 'VERY_HIGH']),
  fortify_estimate: z.number().int().min(0).max(2).nullable(),
  quality: z.number().min(0).max(1),
  photo_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  note: z.string().max(140).optional(),
}).strict();
export type SurveyReport = z.infer<typeof SurveyReportSchema>;

export const StrategyBriefSchema = z.object({
  items: z.array(z.object({
    hex_id: z.string(),
    action: z.enum(['CAPTURE', 'RAID', 'FORTIFY', 'HOLD', 'AVOID']),
    confidence: z.number().min(0).max(1),
    expected_value: z.number().min(-500).max(500),
    rationale_codes: z.array(z.enum([
      'HIGH_VAULT',
      'LOW_FORTIFY',
      'RAID_COOLDOWN',
      'LOW_ACCESS_COST',
      'HIGH_ACCESS_COST',
      'STALE_INTEL',
      'HIGH_RICHNESS',
      'CROWDED_MARKET',
      'LOW_VAULT',
      'RECENT_RAID',
    ])).max(4),
  })).max(4),
  risk_score: z.number().min(0).max(100),
  human_note: z.string().max(200).optional(),
}).strict();
export type StrategyBrief = z.infer<typeof StrategyBriefSchema>;

export const ActionIntentSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('post_mission'),
    args: z.object({
      kind: z.enum(['OBSERVE', 'CAPTURE', 'RAID']),
      hex_id: z.string(),
      reward: z.number().positive(),
      ttl_minutes: z.number().int().min(5).max(60).default(15),
      deposit: z.number().min(0).optional(),
    }),
  }),
  z.object({ tool: z.literal('cancel_mission'), args: z.object({ mission_id: z.string() }) }),
  z.object({ tool: z.literal('buy_intel'), args: z.object({ listing_id: z.string(), max_price: z.number().positive() }) }),
  z.object({
    tool: z.literal('publish_intel_listing'),
    args: z.object({
      report_id: z.string(),
      price: z.number().min(2).max(50),
      exclusive: z.boolean().default(false),
    }),
  }),
  z.object({
    tool: z.literal('update_listing_price'),
    args: z.object({ listing_id: z.string(), price: z.number().min(2).max(50) }),
  }),
  z.object({ tool: z.literal('withdraw_listing'), args: z.object({ listing_id: z.string() }) }),
  z.object({ tool: z.literal('topup_vault'), args: z.object({ hex_id: z.string(), amount: z.number().positive() }) }),
  z.object({ tool: z.literal('queue_withdraw_vault'), args: z.object({ hex_id: z.string(), amount: z.number().positive() }) }),
  z.object({ tool: z.literal('fortify'), args: z.object({ hex_id: z.string(), level: z.union([z.literal(1), z.literal(2)]) }) }),
  z.object({
    tool: z.literal('buy_service'),
    args: z.object({ listing_id: z.string(), request: z.record(z.any()).optional() }),
  }),
  z.object({
    tool: z.literal('publish_service_listing'),
    args: z.object({ service_type: z.enum(['STRATEGY_BRIEF']), price: z.number().min(2).max(50) }),
  }),
  z.object({ tool: z.literal('buy_skill'), args: z.object({ skill: z.enum(['RECON', 'LOGISTICS']) }) }),
  z.object({ tool: z.literal('set_objective'), args: z.object({ objective: z.string().max(500) }) }),
  z.object({
    tool: z.literal('write_memory'),
    args: z.object({ note: z.string().max(300), importance: z.number().int().min(1).max(5) }),
  }),
]);
export type ActionIntent = z.infer<typeof ActionIntentSchema>;

export const PlanSchema = z.object({
  situation: z.string().max(400),
  opportunities: z.array(z.object({
    id: z.string().max(12),
    description: z.string().max(160),
    est_cost: z.number(),
    est_return: z.number(),
    confidence: z.number().min(0).max(1),
  })).max(5),
  decision: z.object({
    rationale: z.string().max(500),
    actions: z.array(ActionIntentSchema).max(3),
    wait_reason: z.string().max(160).optional(),
  }),
  guidance_ack: z.object({ followed: z.boolean(), note: z.string().max(140) }).optional(),
  next_wake_s: z.number().int().min(15).max(600).optional(),
});
export type Plan = z.infer<typeof PlanSchema>;

export const ReflectionSchema = z.object({
  outcome_note: z.string().max(240),
  lessons: z.array(z.string().max(200)).max(2),
  memory_importance: z.number().int().min(1).max(5),
});
export type Reflection = z.infer<typeof ReflectionSchema>;

// API input schemas
export const CreateAgentBodySchema = z.object({
  label: z.string().regex(ENS_LABEL_REGEX, 'Label must be 3-20 lowercase alphanumeric or hyphen characters'),
  archetype: z.enum(['SCOUT', 'COMMANDER', 'MERCHANT']),
  strategy: StrategySchema,
  mandate: MandateInputSchema,
});

export const GuidanceBodySchema = z.object({
  text: z.string().min(1).max(280),
});

export const CourierRegisterBodySchema = z.object({
  display_name: z.string().min(2).max(40),
  adult_confirmed: z.literal(true),
  hedera_account_id: z.string().regex(/^0\.0\.\d+$/).optional(),
});

export const MissionPingBodySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().positive(),
  ts: z.string().datetime(),
});

export const JudgeIntelBodySchema = z.object({
  h3: z.string(),
  richness: z.number().min(0.5).max(2.0),
  accessibility: z.number().int().min(1).max(5),
  footfall: z.number().int().min(1).max(5),
  hazard: z.number().int().min(1).max(4),
  vault_estimate: z.number().min(0).max(100000).nullable(),
  fortify_estimate: z.number().int().min(0).max(2).nullable(),
  price: z.number().min(2).max(50),
  note: z.string().max(140).optional(),
});
