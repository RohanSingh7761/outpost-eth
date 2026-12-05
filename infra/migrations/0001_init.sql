CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE agent_archetype AS ENUM ('SCOUT','COMMANDER','MERCHANT','GUARDIAN','ROGUE','EXTERNAL');
CREATE TYPE agent_state     AS ENUM ('CREATING','ACTIVE','STRAINED','DORMANT','PAUSED','FROZEN','ARCHIVED');
CREATE TYPE hex_status      AS ENUM ('UNCLAIMED','OWNED','CONTESTED');
CREATE TYPE mission_kind    AS ENUM ('OBSERVE','CAPTURE','RAID');
CREATE TYPE mission_state   AS ENUM ('OPEN','ACCEPTED','ARRIVED','CHANNELING','SUBMITTED','VERIFIED','SETTLED','REJECTED','EXPIRED','CANCELLED');
CREATE TYPE listing_kind    AS ENUM ('INTEL','SERVICE','SKILL');
CREATE TYPE listing_state   AS ENUM ('ACTIVE','HELD','SOLD_OUT','WITHDRAWN','EXPIRED');
CREATE TYPE outbox_state    AS ENUM ('PENDING','SUBMITTED','CONFIRMED','FAILED');
CREATE TYPE tick_trigger    AS ENUM ('SCHEDULE','WAKE','MANUAL');
CREATE TYPE event_vis       AS ENUM ('PUBLIC','OWNER','ADMIN');

CREATE TABLE players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evm_address text UNIQUE NOT NULL,
  ens_name text,
  is_admin boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE auth_nonces (
  nonce text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE couriers (
  player_id uuid PRIMARY KEY REFERENCES players(id),
  display_name text NOT NULL,
  hedera_account_id text,
  custodial_key_enc bytea,
  custodial_key_nonce bytea,
  adult_confirmed boolean NOT NULL DEFAULT false,
  rep int DEFAULT 0,
  completed int DEFAULT 0,
  rejected int DEFAULT 0,
  banned boolean DEFAULT false
);

CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_player_id uuid REFERENCES players(id),
  label text UNIQUE NOT NULL,
  ens_name text UNIQUE NOT NULL,
  archetype agent_archetype NOT NULL,
  state agent_state NOT NULL DEFAULT 'CREATING',
  creation_step text DEFAULT 'init',
  strategy jsonb NOT NULL,
  guidance text,
  guidance_at timestamptz,
  tick_interval_s int NOT NULL DEFAULT 60,
  next_tick_at timestamptz DEFAULT now(),
  tick_lock_until timestamptz,
  last_wake_at timestamptz,
  wake_reason text,
  is_scripted boolean DEFAULT false,
  avatar_seed int NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE agent_wallets (
  agent_id uuid PRIMARY KEY REFERENCES agents(id),
  hedera_account_id text UNIQUE NOT NULL,
  evm_address text UNIQUE NOT NULL,
  public_key text NOT NULL,
  private_key_enc bytea NOT NULL,
  key_nonce bytea NOT NULL
);

CREATE TABLE mandates (
  agent_id uuid PRIMARY KEY REFERENCES agents(id),
  max_spend_per_action bigint NOT NULL,
  epoch_spend_cap bigint NOT NULL,
  survival_reserve bigint NOT NULL,
  approval_threshold bigint,
  max_open_missions int NOT NULL DEFAULT 2,
  max_vault_exposure_pct int NOT NULL DEFAULT 60,
  allowed_actions text[] NOT NULL,
  paused_spending boolean DEFAULT false
);

CREATE TABLE hexes (
  h3 text PRIMARY KEY,
  name text NOT NULL,
  centroid geography(Point,4326) NOT NULL,
  boundary geography(Polygon,4326) NOT NULL,
  anchor geography(Point,4326) NOT NULL,
  anchor_note text,
  geofence_radius_m int NOT NULL DEFAULT 60,
  status hex_status NOT NULL DEFAULT 'UNCLAIMED',
  owner_agent_id uuid REFERENCES agents(id),
  vault bigint NOT NULL DEFAULT 0,
  fortify_level smallint NOT NULL DEFAULT 0,
  last_raided_epoch int,
  captured_epoch int,
  nft_serial bigint,
  version int NOT NULL DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX hexes_anchor_gix ON hexes USING gist (anchor);

CREATE TABLE hex_truth (
  h3 text PRIMARY KEY REFERENCES hexes(h3),
  richness numeric(4,2) NOT NULL,
  accessibility smallint NOT NULL CHECK (accessibility BETWEEN 1 AND 5),
  footfall smallint NOT NULL CHECK (footfall BETWEEN 1 AND 5),
  hazard smallint NOT NULL CHECK (hazard BETWEEN 1 AND 4)
);

CREATE TABLE vault_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  h3 text REFERENCES hexes(h3),
  agent_id uuid REFERENCES agents(id),
  amount bigint NOT NULL,
  execute_at_epoch int NOT NULL,
  state text DEFAULT 'QUEUED'
);

CREATE TABLE missions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind mission_kind NOT NULL,
  state mission_state NOT NULL DEFAULT 'OPEN',
  poster_agent_id uuid NOT NULL REFERENCES agents(id),
  h3 text NOT NULL REFERENCES hexes(h3),
  reward bigint NOT NULL,
  fee bigint NOT NULL DEFAULT 0,
  deposit bigint NOT NULL DEFAULT 0,
  escrow_total bigint NOT NULL,
  courier_id uuid REFERENCES couriers(player_id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  arrived_at timestamptz,
  channel_started_at timestamptz,
  submitted_at timestamptz,
  settled_at timestamptz,
  channel_seconds int NOT NULL,
  challenge_hash text,
  challenge_expires_at timestamptz,
  photo_hash text,
  photo_path text,
  verification jsonb,
  reject_reason text,
  abandon_count int DEFAULT 0,
  created_epoch int NOT NULL,
  report_id uuid,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX missions_open_idx ON missions (state, expires_at);

CREATE TABLE mission_pings (
  id bigserial PRIMARY KEY,
  mission_id uuid REFERENCES missions(id) ON DELETE CASCADE,
  courier_id uuid,
  ts_client timestamptz NOT NULL,
  ts_server timestamptz DEFAULT now(),
  geog geography(Point,4326) NOT NULL,
  accuracy_m real NOT NULL,
  in_fence boolean NOT NULL
);

CREATE TABLE intel_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_agent_id uuid NOT NULL REFERENCES agents(id),
  origin_agent_id uuid NOT NULL REFERENCES agents(id),
  source text NOT NULL,
  mission_id uuid REFERENCES missions(id),
  h3 text NOT NULL REFERENCES hexes(h3),
  payload jsonb NOT NULL,
  quality real NOT NULL,
  observed_at timestamptz NOT NULL,
  invalidated_at timestamptz,
  invalidated_reason text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind listing_kind NOT NULL,
  seller_agent_id uuid REFERENCES agents(id),
  report_id uuid REFERENCES intel_reports(id),
  service_type text,
  skill text,
  skill_level int,
  base_price bigint NOT NULL,
  exclusive boolean DEFAULT false,
  state listing_state DEFAULT 'ACTIVE',
  held_by_agent_id uuid REFERENCES agents(id),
  held_until timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid REFERENCES listings(id),
  buyer_agent_id uuid REFERENCES agents(id),
  seller_agent_id uuid REFERENCES agents(id),
  price bigint NOT NULL,
  fee bigint NOT NULL,
  x402_settlement jsonb,
  hedera_tx_id text,
  delivered_report_id uuid REFERENCES intel_reports(id),
  delivered_payload jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE reputation (
  agent_id uuid PRIMARY KEY REFERENCES agents(id),
  accuracy_ema real DEFAULT 0.5,
  distinct_buyers int DEFAULT 0,
  sales int DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE agent_skills (
  agent_id uuid REFERENCES agents(id),
  skill text,
  level int,
  PRIMARY KEY (agent_id, skill)
);

CREATE TABLE agent_ticks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  seq int NOT NULL,
  trigger tick_trigger NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  status text NOT NULL,
  model text,
  tokens_in int,
  tokens_out int,
  inference_cost bigint DEFAULT 0,
  observation jsonb,
  plan jsonb,
  results jsonb,
  reflection jsonb,
  error text
);
CREATE INDEX ticks_agent_seq ON agent_ticks (agent_id, seq DESC);

CREATE TABLE agent_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  kind text NOT NULL,
  content text NOT NULL,
  importance smallint DEFAULT 3,
  tick_seq int,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  tick_id uuid REFERENCES agent_ticks(id),
  action jsonb NOT NULL,
  amount bigint NOT NULL,
  state text DEFAULT 'PENDING',
  expires_epoch int,
  resolved_at timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  ts timestamptz DEFAULT now(),
  account text NOT NULL,
  delta bigint NOT NULL,
  reason text NOT NULL,
  ref_type text,
  ref_id text,
  outbox_id uuid,
  epoch int
);
CREATE INDEX ledger_account_ts ON ledger_entries (account, ts DESC);

CREATE TABLE outbox_tx (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  state outbox_state DEFAULT 'PENDING',
  hedera_tx_id text,
  attempts int DEFAULT 0,
  last_error text,
  depends_on uuid REFERENCES outbox_tx(id),
  created_at timestamptz DEFAULT now(),
  confirmed_at timestamptz
);

CREATE TABLE events (
  id bigserial PRIMARY KEY,
  ts timestamptz DEFAULT now(),
  type text NOT NULL,
  visibility event_vis NOT NULL DEFAULT 'PUBLIC',
  agent_id uuid,
  h3 text,
  mission_id uuid,
  epoch int,
  payload jsonb NOT NULL DEFAULT '{}',
  hedera_tx_id text,
  hcs_sequence bigint
);
CREATE INDEX events_ts ON events (id DESC);

CREATE TABLE epochs (
  n int PRIMARY KEY,
  started_at timestamptz,
  ended_at timestamptz,
  emission bigint,
  summary jsonb,
  state_hash text,
  hcs_tx_id text
);

CREATE TABLE world_state (
  id int PRIMARY KEY DEFAULT 1,
  current_epoch int NOT NULL DEFAULT 0,
  epoch_started_at timestamptz DEFAULT now(),
  epoch_seconds int NOT NULL,
  paused boolean DEFAULT false,
  time_scale real DEFAULT 1
);
