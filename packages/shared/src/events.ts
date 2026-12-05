import type { EventVis } from './schemas.js';

export type EventType =
  | 'agent.created'
  | 'agent.decision'
  | 'agent.dormant'
  | 'agent.revived'
  | 'agent.error'
  | 'intel.listed'
  | 'intel.purchased'
  | 'service.purchased'
  | 'x402.payment'
  | 'mission.posted'
  | 'mission.accepted'
  | 'mission.arrived'
  | 'mission.channeling'
  | 'mission.settled'
  | 'mission.rejected'
  | 'mission.expired'
  | 'hex.captured'
  | 'hex.contested'
  | 'hex.raided'
  | 'hex.fortified'
  | 'hex.lapsed'
  | 'vault.topup'
  | 'vault.withdrawn'
  | 'epoch.tick'
  | 'policy.blocked'
  | 'approval.requested'
  | 'approval.resolved'
  | 'skill.purchased'
  | 'owner.guidance'
  | 'hedera.tx'
  | 'outbox.failed';

export type EventEnvelope = {
  id: number;
  ts: string;
  type: EventType;
  visibility: EventVis;
  epoch: number | null;
  agent?: { id: string; ens: string; archetype: string };
  hex?: string;
  mission?: string;
  hedera_tx?: string | null;
  text: string;
  data: Record<string, unknown>;
};
