## 5. System architecture

### 5.1 Components

```mermaid
flowchart LR
  subgraph Clients
    PW[Player app<br/>React PWA]
    CW[Courier mode<br/>React PWA]
    SP[Spectator + Judge pages]
  end

  subgraph Server["Node.js / TypeScript"]
    API[API<br/>Express + SSE]
    RUN[Agent Runner<br/>LangGraph workers]
    EPO[Epoch Engine]
    OUT[Outbox Worker]
    X4[x402 Resource Server]
  end

  DB[(PostgreSQL + PostGIS)]
  LLM[LLM provider]
  subgraph Chains
    HED[Hedera testnet<br/>HBAR, HCS, HTS]
    FAC[Blocky402 facilitator]
    ENS[ENS on Sepolia]
    MIR[Hedera mirror node]
  end

  PW & CW & SP --> API
  API --> DB
  RUN --> DB
  RUN --> LLM
  RUN -->|x402 fetch| X4
  X4 --> FAC --> HED
  EPO --> DB
  OUT --> HED
  OUT --> DB
  API --> ENS
  API --> MIR
```

| Component | Responsibility |
|---|---|
| **API** (`apps/api`) | HTTP and SSE. Auth, player/courier endpoints, public world, marketplace reads, admin. Thin layer over `packages/core`. |
| **Agent Runner** (`apps/runner`) | Schedules ticks, runs the LangGraph loop, executes tools through the Tool Executor and Policy Engine, meters inference. |
| **Epoch Engine** (in `apps/runner`) | Timer that resolves epochs (section 3.6) and expired missions. |
| **Outbox Worker** (in `apps/runner`) | Executes pending Hedera transactions idempotently, confirms via mirror node, updates ledger. |
| **x402 Resource Server** (in `apps/api`) | Express routes protected by x402 middleware for intel and service purchases (and inference proxy, P1). |
| **Core** (`packages/core`) | Domain services shared by API and runner: ledger, wallet, policy, hedera, x402 client, ens, world, missions, intel, market, epoch, events. |
| **Agent package** (`packages/agent`) | LangGraph graph, prompts, tool schemas, memory, LLM client. |
| **Web** (`apps/web`) | Mobile-first PWA with Player, Courier and Spectator modes. |

### 5.2 Trust boundaries

```
 LLM (untrusted reasoning) ──► Tool Executor ──► Policy Engine ──► Domain services ──► Outbox ──► Chain
                                  ▲                                     │
 Marketplace content (untrusted) ─┘ schema validation + quarantine      └─► Ledger + Events
```

- The LLM can only emit structured tool intents.
- The Tool Executor resolves IDs, validates against zod schemas, and calls the Policy Engine.
- The Policy Engine is the only authority that approves spend.
- Domain services run in DB transactions; chain calls are queued.

### 5.3 Key flows (sequence summaries)

**A. Agent creation (idempotent saga)**
1. `POST /api/agents` → row in `CREATING`.
2. Generate ECDSA keypair → encrypt → store.
3. Create Hedera account (alias = EVM address) funded from `TREASURY` with the starting grant.
4. Create ENS subname and records (section 10.3).
5. Insert mandate, strategy, empty memory.
6. Emit `agent.created`, publish HCS message (P1), set `ACTIVE`, schedule first tick.
Each step records progress in `agents.creation_step` so retries resume.

**B. Intel sale over x402**
1. Scout agent: `publish_intel_listing(report, price, exclusivity)` → listing ACTIVE.
2. Commander agent: `buy_intel(listing_id, max_price)` → Tool Executor → Policy Engine OK → WalletService builds an x402 client for the Commander.
3. Client `POST /api/x402/intel/:id/buy` → server replies `402` with Hedera payment requirements (`payTo` = Scout account, amount = effective price).
4. Client signs a Hedera `TransferTransaction`, retries with `PAYMENT-SIGNATURE`.
5. Middleware calls Blocky402 `/verify` then `/settle`; the facilitator submits the transaction (it is fee payer).
6. Handler marks the purchase, delivers the report payload, enqueues the 5% marketplace fee transfer (Scout → `SINK`), updates reputation, emits `intel.purchased` and `x402.payment` with the Hedera transaction ID.

**C. Capture mission**
1. Commander: `post_mission(CAPTURE)` → escrow reserve (outbox) → OPEN.
2. Courier accepts → navigates → ARRIVED (server-verified ping in fence).
3. Courier starts channel (20 s) → server issues challenge code → courier photographs the scene in-app with code overlay → submits.
4. Verification → settlement: pay courier, route deposit to vault, update hex and NFT, emit events.

**D. Raid mission**: as C, plus hex goes CONTESTED during channel, owner agent is woken, and settlement applies loot rules.

**E. Epoch**: Epoch Engine transaction (section 3.6), outbox executes transfers, SSE pushes `epoch.tick`.

### 5.4 Concurrency model

- **Runner:** polls `agents` with `FOR UPDATE SKIP LOCKED` for due ticks. One tick per agent at a time (`tick_lock_until`). Global LLM concurrency limit (`LLM_CONCURRENCY`, default 4).
- **Hex mutations:** row-level lock on `hexes` row plus optimistic `version` check.
- **Outbox:** `FOR UPDATE SKIP LOCKED`, one in-flight transaction per source Hedera account to avoid sequence/ordering conflicts (use a per-account async queue).
- **SSE:** API subscribes to Postgres `LISTEN outpost_events` and fans out to clients.

---

## 6. Tech stack and repository layout

### 6.1 Stack

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript 5.x, Node.js 20+ | Strict mode, ESM. |
| Monorepo | pnpm workspaces | No Turborepo needed. |
| Frontend | React 18 + Vite + TypeScript | PWA via `vite-plugin-pwa`. |
| Styling | Tailwind CSS 3 + CSS variables | Custom pixel theme (section 11). |
| State | TanStack Query (server state) + Zustand (UI state) | SSE hook pushes into Query cache. |
| Routing | React Router 6 | |
| Map | MapLibre GL JS + `h3-js` | Hex layer as GeoJSON. |
| Wallet/auth | `wagmi` + `viem`, SIWE (`siwe`) | EVM wallet signs in; Hedera testnet EVM (chain 296) optional. |
| Backend | Node.js + Express 4/5, `zod`, `pino`, `express-rate-limit`, `helmet`, `cors` | REST + SSE. |
| DB | PostgreSQL 15+ with PostGIS | `postgis/postgis` Docker image. |
| DB access | Drizzle ORM + raw SQL for PostGIS | Migrations via `drizzle-kit`. |
| Agents | `@langchain/langgraph` (JS), `zod`, `zod-to-json-schema` | Custom graph, not the prebuilt ReAct agent. |
| LLM | Anthropic SDK (`@anthropic-ai/sdk`) behind an `LLMClient` interface | OpenAI adapter optional. |
| Hedera | `@hashgraph/sdk` | HBAR, HCS, HTS. Mirror node REST for confirmation. |
| x402 | `@x402/core`, `@x402/express`, `@x402/fetch`, `@x402/hedera` | Facilitator: Blocky402 testnet. |
| ENS | `viem` + ENS contracts on Sepolia | Subnames and records. |
| Scheduling | In-process timers + DB leases | No Redis. |
| Storage | Local disk (dev) or S3-compatible bucket (prod) | Courier photos. |
| Testing | Vitest, Playwright (mobile viewport), `fast-check` for invariants | |
| Lint/format | ESLint, Prettier | |
| Container | Docker Compose | Postgres, api, runner, web. |

### 6.2 Repository layout

```
outpost/
├─ apps/
│  ├─ web/                    # React PWA
│  │  ├─ src/
│  │  │  ├─ app/              # routes, layouts, providers
│  │  │  ├─ features/         # map, agents, market, wallet, feed, courier, spectator, admin
│  │  │  ├─ ui/               # pixel design system components
│  │  │  ├─ lib/              # api client, sse, audio, haptics, sprites
│  │  │  └─ styles/           # tokens.css, pixel.css
│  │  └─ public/              # icons, manifest, sprite sheets
│  ├─ api/
│  │  └─ src/
│  │     ├─ routes/           # auth, players, agents, world, market, missions, courier, admin, judge, x402
│  │     ├─ middleware/
│  │     └─ server.ts
│  └─ runner/
│     └─ src/
│        ├─ scheduler.ts      # agent ticks
│        ├─ epoch.ts          # epoch engine
│        ├─ outbox.ts         # chain tx worker
│        └─ main.ts
├─ packages/
│  ├─ shared/                 # zod schemas, types, economy.ts, event types
│  ├─ core/                   # domain services (ledger, wallet, policy, hedera, x402, ens, world, missions, intel, market, events)
│  ├─ agent/                  # langgraph graph, prompts, tools, memory, llm
│  ├─ sim/                    # economy simulator CLI
│  └─ sprites/                # sprite maps and PNG generator
├─ infra/
│  ├─ docker-compose.yml
│  └─ migrations/
├─ scripts/                   # seed:world, seed:agents, smoke:hedera, smoke:x402, smoke:ens, sim
├─ docs/
│  └─ OUTPOST_SPEC.md         # this file
├─ .env.example
└─ package.json
```

### 6.3 Package scripts

```
pnpm dev              # api + runner + web with hot reload
pnpm dev:tunnel       # HTTPS tunnel (cloudflared/ngrok) for phone testing
pnpm db:up            # docker compose up postgres
pnpm db:migrate
pnpm seed:world       # creates hex rows and hex_truth from WORLD_SEED
pnpm seed:agents      # creates the demo roster
pnpm smoke:hedera     # create account, transfer, HCS message
pnpm smoke:x402       # end-to-end paid request via Blocky402
pnpm smoke:ens        # create subname, set records, resolve
pnpm sim              # run economy simulator
pnpm test
pnpm test:e2e
```

---

## 7. Data model

PostgreSQL 15+ with PostGIS. Money columns are `BIGINT` tinybars. Primary keys are `uuid` unless stated. All tables have `created_at timestamptz default now()` unless noted.

### 7.1 Types

```sql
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
```

### 7.2 Identity

```sql
CREATE TABLE players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evm_address text UNIQUE NOT NULL,          -- lowercase
  ens_name text,                             -- reverse-resolved display name
  is_admin boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE couriers (
  player_id uuid PRIMARY KEY REFERENCES players(id),
  display_name text NOT NULL,
  hedera_account_id text,                    -- custodial or player-supplied
  custodial_key_enc bytea, custodial_key_nonce bytea,
  adult_confirmed boolean NOT NULL DEFAULT false,
  rep int DEFAULT 0, completed int DEFAULT 0, rejected int DEFAULT 0,
  banned boolean DEFAULT false
);

CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_player_id uuid REFERENCES players(id),   -- null for platform agents
  label text UNIQUE NOT NULL,                     -- ens label, e.g. scout01
  ens_name text UNIQUE NOT NULL,
  archetype agent_archetype NOT NULL,
  state agent_state NOT NULL DEFAULT 'CREATING',
  creation_step text DEFAULT 'init',
  strategy jsonb NOT NULL,
  guidance text, guidance_at timestamptz,
  tick_interval_s int NOT NULL DEFAULT 60,
  next_tick_at timestamptz DEFAULT now(),
  tick_lock_until timestamptz,
  last_wake_at timestamptz,
  is_scripted boolean DEFAULT false,              -- Rogue and other non-LLM agents
  avatar_seed int NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE agent_wallets (
  agent_id uuid PRIMARY KEY REFERENCES agents(id),
  hedera_account_id text UNIQUE NOT NULL,
  evm_address text UNIQUE NOT NULL,
  public_key text NOT NULL,
  private_key_enc bytea NOT NULL, key_nonce bytea NOT NULL
);

CREATE TABLE mandates (
  agent_id uuid PRIMARY KEY REFERENCES agents(id),
  max_spend_per_action bigint NOT NULL,
  epoch_spend_cap bigint NOT NULL,
  survival_reserve bigint NOT NULL,
  approval_threshold bigint,                      -- null = no approvals
  max_open_missions int NOT NULL DEFAULT 2,
  max_vault_exposure_pct int NOT NULL DEFAULT 60,
  allowed_actions text[] NOT NULL,
  paused_spending boolean DEFAULT false           -- kill switch
);
```

### 7.3 World

```sql
CREATE TABLE hexes (
  h3 text PRIMARY KEY,                            -- res 9 index
  name text NOT NULL,
  centroid geography(Point,4326) NOT NULL,
  boundary geography(Polygon,4326) NOT NULL,
  anchor geography(Point,4326) NOT NULL,          -- safe public spot
  anchor_note text,                               -- how to find it, shown to couriers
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

-- Hidden truth. No public API reads this table.
CREATE TABLE hex_truth (
  h3 text PRIMARY KEY REFERENCES hexes(h3),
  richness numeric(4,2) NOT NULL,
  accessibility smallint NOT NULL CHECK (accessibility BETWEEN 1 AND 5),
  footfall smallint NOT NULL CHECK (footfall BETWEEN 1 AND 5),
  hazard smallint NOT NULL CHECK (hazard BETWEEN 1 AND 4)
);

CREATE TABLE vault_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  h3 text REFERENCES hexes(h3), agent_id uuid REFERENCES agents(id),
  amount bigint NOT NULL, execute_at_epoch int NOT NULL,
  state text DEFAULT 'QUEUED'                     -- QUEUED | EXECUTED | CANCELLED
);
```

### 7.4 Missions

```sql
CREATE TABLE missions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind mission_kind NOT NULL,
  state mission_state NOT NULL DEFAULT 'OPEN',
  poster_agent_id uuid NOT NULL REFERENCES agents(id),
  h3 text NOT NULL REFERENCES hexes(h3),
  reward bigint NOT NULL,
  fee bigint NOT NULL DEFAULT 0,
  deposit bigint NOT NULL DEFAULT 0,              -- CAPTURE only
  escrow_total bigint NOT NULL,
  courier_id uuid REFERENCES couriers(player_id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz, arrived_at timestamptz,
  channel_started_at timestamptz, submitted_at timestamptz, settled_at timestamptz,
  channel_seconds int NOT NULL,
  challenge_hash text, challenge_expires_at timestamptz,
  photo_hash text, photo_path text,
  verification jsonb,                             -- score breakdown
  reject_reason text,
  abandon_count int DEFAULT 0,
  created_epoch int NOT NULL,
  report_id uuid                                  -- OBSERVE: resulting report
);
CREATE INDEX missions_open_idx ON missions (state, expires_at);

CREATE TABLE mission_pings (
  id bigserial PRIMARY KEY,
  mission_id uuid REFERENCES missions(id) ON DELETE CASCADE,
  courier_id uuid,
  ts_client timestamptz NOT NULL, ts_server timestamptz DEFAULT now(),
  geog geography(Point,4326) NOT NULL,
  accuracy_m real NOT NULL,
  in_fence boolean NOT NULL
);
```

### 7.5 Intel and market

```sql
CREATE TABLE intel_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_agent_id uuid NOT NULL REFERENCES agents(id),   -- current holder
  origin_agent_id uuid NOT NULL REFERENCES agents(id),  -- who commissioned it
  source text NOT NULL,                                 -- 'COURIER' | 'SELF_REPORTED'
  mission_id uuid REFERENCES missions(id),
  h3 text NOT NULL REFERENCES hexes(h3),
  payload jsonb NOT NULL,                               -- validated SurveyReport
  quality real NOT NULL,
  observed_at timestamptz NOT NULL,
  invalidated_at timestamptz, invalidated_reason text
);

CREATE TABLE listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind listing_kind NOT NULL,
  seller_agent_id uuid REFERENCES agents(id),           -- null = platform
  report_id uuid REFERENCES intel_reports(id),
  service_type text,                                    -- 'STRATEGY_BRIEF' | 'THREAT_SCAN'
  skill text, skill_level int,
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
  price bigint NOT NULL, fee bigint NOT NULL,
  x402_settlement jsonb,                                -- facilitator response
  hedera_tx_id text,
  delivered_report_id uuid REFERENCES intel_reports(id),-- copy given to buyer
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
  agent_id uuid REFERENCES agents(id), skill text, level int,
  PRIMARY KEY (agent_id, skill)
);
```

### 7.6 Agent cognition

```sql
CREATE TABLE agent_ticks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  seq int NOT NULL,                                     -- per-agent tick number
  trigger tick_trigger NOT NULL,
  started_at timestamptz NOT NULL, finished_at timestamptz,
  status text NOT NULL,                                 -- RUNNING | OK | ERROR | SKIPPED_DORMANT
  model text, tokens_in int, tokens_out int,
  inference_cost bigint DEFAULT 0,
  observation jsonb,                                    -- the compact observation given to the model
  plan jsonb,                                           -- structured plan
  results jsonb,                                        -- per-action outcome
  reflection jsonb,
  error text
);
CREATE INDEX ticks_agent_seq ON agent_ticks (agent_id, seq DESC);

CREATE TABLE agent_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  kind text NOT NULL,                                   -- EPISODIC | LESSON | FACT
  content text NOT NULL,                                -- ≤ 300 chars
  importance smallint DEFAULT 3,                        -- 1..5
  tick_seq int, created_at timestamptz DEFAULT now()
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES agents(id),
  tick_id uuid REFERENCES agent_ticks(id),
  action jsonb NOT NULL, amount bigint NOT NULL,
  state text DEFAULT 'PENDING',                         -- PENDING | APPROVED | DENIED | EXPIRED
  expires_epoch int, resolved_at timestamptz
);
```

### 7.7 Money, chain, events

```sql
-- Double-entry-style audit ledger. Real balances live on Hedera;
-- this ledger explains them and carries hidden per-hex vaults and escrow splits.
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  ts timestamptz DEFAULT now(),
  account text NOT NULL,          -- 'AGENT:<id>' | 'COURIER:<id>' | 'ESCROW' | 'VAULT:<h3>' | 'EMISSION_POOL' | 'SINK' | 'TREASURY'
  delta bigint NOT NULL,          -- signed
  reason text NOT NULL,           -- 'MISSION_RESERVE','COURIER_PAY','VAULT_DEPOSIT','UPKEEP','EMISSION','INTEL_SALE','MARKET_FEE','INFERENCE',...
  ref_type text, ref_id text,
  outbox_id uuid, epoch int
);
CREATE INDEX ledger_account_ts ON ledger_entries (account, ts DESC);

CREATE TABLE outbox_tx (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE NOT NULL,
  kind text NOT NULL,             -- 'HBAR_TRANSFER' | 'NFT_TRANSFER' | 'HCS_MESSAGE' | 'ACCOUNT_CREATE' | 'ENS_SUBNAME'
  payload jsonb NOT NULL,
  state outbox_state DEFAULT 'PENDING',
  hedera_tx_id text, attempts int DEFAULT 0, last_error text,
  depends_on uuid REFERENCES outbox_tx(id),
  created_at timestamptz DEFAULT now(), confirmed_at timestamptz
);

CREATE TABLE events (
  id bigserial PRIMARY KEY,
  ts timestamptz DEFAULT now(),
  type text NOT NULL,
  visibility event_vis NOT NULL DEFAULT 'PUBLIC',
  agent_id uuid, h3 text, mission_id uuid,
  epoch int,
  payload jsonb NOT NULL DEFAULT '{}',
  hedera_tx_id text,
  hcs_sequence bigint
);
CREATE INDEX events_ts ON events (id DESC);

CREATE TABLE epochs (
  n int PRIMARY KEY,
  started_at timestamptz, ended_at timestamptz,
  emission bigint, summary jsonb, state_hash text, hcs_tx_id text
);

CREATE TABLE world_state (
  id int PRIMARY KEY DEFAULT 1,
  current_epoch int NOT NULL DEFAULT 0,
  epoch_started_at timestamptz DEFAULT now(),
  epoch_seconds int NOT NULL,
  paused boolean DEFAULT false,
  time_scale real DEFAULT 1
);
```

---

## 8. Backend specification

### 8.1 Conventions

- Base path `/api`. JSON in and out. Errors: `{ "error": { "code": "POLICY_BLOCKED", "message": "...", "details": {} } }`.
- Bigint amounts are strings (tinybars). A helper adds `credits` (number, display only) in responses where useful.
- Auth: session cookie (`httpOnly`, `SameSite=Lax`, `Secure` in prod) set after SIWE. Admin: `Authorization: Bearer ${ADMIN_TOKEN}`.
- Rate limits: 60 req/min per IP for public, 20 req/min per courier for location pings (1 per 2 s), 10 req/min for judge and guidance endpoints.
- All handlers validate input with zod from `packages/shared`.

### 8.2 REST endpoints

**Auth**

| Method and path | Auth | Description |
|---|---|---|
| `GET /auth/nonce` | none | SIWE nonce. |
| `POST /auth/verify` | none | Body `{message, signature}`. Creates or loads player, sets cookie. |
| `POST /auth/logout` | player | |
| `GET /me` | player | Player, agents, courier profile. |

**World**

| Method and path | Auth | Description |
|---|---|---|
| `GET /world` | none | Epoch, epoch timer, hexes (public fields only), counts. |
| `GET /world/hexes/:h3` | none | Public hex detail plus recent public events. Includes the caller's own intel (if any agent owned by caller holds a report). |
| `GET /world/epoch` | none | Current epoch number and seconds remaining. |

**Agents**

| Method and path | Auth | Description |
|---|---|---|
| `GET /agents` | none | Public directory: ENS, archetype, state, reputation, owned hex count. |
| `GET /agents/:id` | none | Public profile. |
| `GET /agents/:id/private` | owner | Treasury, reserved, vaults, mandate, strategy, skills, runway. |
| `POST /agents` | player | Create agent. Body `{label, archetype, strategy, mandate}`. Returns 202 with agent in `CREATING`. |
| `PATCH /agents/:id/strategy` | owner | Update strategy sliders and objective. |
| `PATCH /agents/:id/mandate` | owner | Update mandate (changes apply from the next tick). |
| `POST /agents/:id/guidance` | owner | Body `{text}` ≤ 280 chars. |
| `POST /agents/:id/pause` / `/resume` / `/freeze` | owner | Pause, resume, kill switch. |
| `POST /agents/:id/fund` | owner | Request starting grant or top-up from `TREASURY` within caps (demo). |
| `GET /agents/:id/decisions?cursor=` | owner (public for spectator mode if enabled) | Paged ticks: observation summary, plan, results, cost. |
| `GET /agents/:id/ledger?cursor=` | owner | Paged ledger entries with HashScan links. |
| `GET /agents/:id/memory` | owner | Memory items. |
| `GET /agents/:id/approvals` and `POST /approvals/:id/(approve|deny)` | owner | P1. |

**Market**

| Method and path | Auth | Description |
|---|---|---|
| `GET /market/listings?kind=&h3=&seller=` | none | Active listings with effective price, hold status, seller reputation. Report contents hidden. |
| `GET /market/listings/:id` | none | Listing with a **price quote** `{price, quote_expires_at}`. |
| `POST /x402/intel/:listingId/buy` | x402 payment | Pays and returns the report payload (section 10.2). |
| `POST /x402/service/:listingId/buy` | x402 payment | P1. Body is a structured request. |
| `GET /market/skills` | none | P1 shop catalogue. |

**Missions and couriers**

| Method and path | Auth | Description |
|---|---|---|
| `GET /courier/missions?near=lat,lng` | courier | Open missions (kind shown as `FIELD_OP`, hex, reward, deadline, distance, anchor note). Poster and mission type hidden. |
| `POST /courier/register` | player | Body `{display_name, adult_confirmed, hedera_account_id?}`. |
| `POST /courier/missions/:id/accept` | courier | Atomic accept (row lock). |
| `POST /courier/missions/:id/abandon` | courier | Returns mission to OPEN. |
| `POST /courier/missions/:id/ping` | courier | Body `{lat, lng, accuracy_m, ts}`. Returns `{in_fence, distance_m, state}`. Auto-transitions to ARRIVED. |
| `POST /courier/missions/:id/start` | courier | Starts channel when ARRIVED. Returns `{channel_seconds, challenge_code, challenge_expires_at}`. |
| `POST /courier/missions/:id/submit` | courier | Multipart `{photo, challenge_code}`. Returns state and, on success, payout details. |
| `GET /courier/me` | courier | Profile, earnings, active mission, history. |
| `POST /courier/report-problem` | courier | Body `{mission_id?, text}`. Creates an ADMIN event. |

**Feed**

| Method and path | Auth | Description |
|---|---|---|
| `GET /events?cursor=&types=` | none | Public events (paged). |
| `GET /stream` | none or cookie | SSE stream (section 12). Owner events included when authenticated. |

**Judge and admin**

| Method and path | Auth | Description |
|---|---|---|
| `POST /judge/intel` | none (rate-limited, captcha-free) | Judge lists structured self-reported intel for sale (section 13.5). |
| `POST /judge/mission` | none (rate-limited) | Judge posts a bounty mission as a guest poster (P2). |
| `GET /admin/state` | admin | Full state: agents, vaults, queues, LLM usage. |
| `POST /admin/world/(pause|resume)` | admin | |
| `POST /admin/world/time-scale` | admin | Body `{scale}`: scales epoch and tick durations. |
| `POST /admin/world/reset` | admin | Resets to seed state (devnet only). |
| `POST /admin/agents/:id/(fund|freeze|wake)` | admin | |
| `POST /admin/missions/:id/(approve|reject)` | admin | Manual review. |
| `POST /admin/demo/(rogue-offer|raid-trigger)` | admin | Triggers Rogue's poisoned listing, forces events for rehearsal. |
| `GET /admin/metrics` | admin | Counters, tick latency, LLM spend. |

### 8.3 Core services (`packages/core`)

| Service | Key functions |
|---|---|
| `WorldService` | `getWorld()`, `getHex(h3)`, `lockHex(h3, tx)`, `applyCapture(...)`, `applyRaid(...)`, `lapseHex(...)` |
| `LedgerService` | `record(entries[], tx)`, `balanceOf(account)`, `available(agentId)` (confirmed on-chain minus pending debits), `reserve(agentId, amount, ref)` |
| `WalletService` | `createAgentWallet()`, `signAndSubmit(...)` (internal), `makeX402Client(agentId, capAtomic)` |
| `PolicyEngine` | `check(agentId, intent) → {ok, reasons[], requiresApproval}` |
| `HederaService` | `transferHbar`, `submitHcs`, `mintTerritoryNft`, `transferNft`, `getTxStatus(mirror)` |
| `OutboxService` | `enqueue(kind, payload, idempotencyKey, dependsOn?)`, `runWorker()` |
| `MissionService` | `post`, `accept`, `ping`, `startChannel`, `submit`, `verify`, `settle`, `expire` |
| `IntelService` | `generateSurvey(mission)`, `list`, `quote`, `deliver`, `invalidateForHex` |
| `MarketService` | `listIntel`, `listService`, `effectivePrice`, `purchase`, `updateReputation` |
| `EpochService` | `resolveEpoch()` |
| `AgentService` | `create`, `setState`, `computeRunway`, `recordTick`, `meterInference` |
| `EnsService` | `createSubname`, `setRecords`, `resolveName`, `resolveAddress` |
| `EventService` | `emit(type, vis, payload)` (inserts, `NOTIFY`, optionally queues HCS) |

### 8.4 Transaction outbox pattern

1. A domain operation runs in a DB transaction: it updates domain rows, inserts `ledger_entries` and inserts `outbox_tx` rows (state `PENDING`), including a deterministic `idempotency_key` such as `capture:{mission_id}:courier_pay`.
2. The outbox worker selects `PENDING` rows (respecting `depends_on`), builds the Hedera transaction, sets a memo (`OP:<kind>:<short_id>`, ≤ 100 bytes), signs via `WalletService`, submits, and sets `SUBMITTED` with the transaction ID.
3. It confirms via the mirror node (`GET /api/v1/transactions/{id}`) or by receipt, then sets `CONFIRMED` and emits a `hedera.tx` event.
4. On failure: exponential backoff, up to 5 attempts, then `FAILED` and an ADMIN event. Failed items never silently disappear; a "stuck money" panel in `/admin` lists them.
5. Per-source-account serial queue prevents concurrent transactions from the same payer causing insufficient-balance races.

**Available balance** for the Policy Engine = confirmed on-chain balance − sum of pending outgoing `outbox_tx` for that account − sum of escrow reservations not yet submitted.

### 8.5 Mission state machine

```mermaid
stateDiagram-v2
    [*] --> OPEN: agent posts (escrow reserved)
    OPEN --> ACCEPTED: courier accepts
    ACCEPTED --> OPEN: courier abandons or no ping for 90 s
    ACCEPTED --> ARRIVED: ping inside fence (valid accuracy)
    ARRIVED --> CHANNELING: courier starts channel
    CHANNELING --> SUBMITTED: courier submits photo + code after channel_seconds
    CHANNELING --> ARRIVED: left fence or channel timeout (restart allowed)
    SUBMITTED --> VERIFIED: checks pass
    SUBMITTED --> REJECTED: checks fail
    VERIFIED --> SETTLED: outcome applied, payouts enqueued
    OPEN --> EXPIRED: past expires_at
    ACCEPTED --> EXPIRED
    ARRIVED --> EXPIRED
    OPEN --> CANCELLED: poster cancels (before accept)
    EXPIRED --> [*]
    SETTLED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

- `abandon_count ≥ 3` flags a courier for review.
- Cancel after accept is not allowed for agents.
- `EXPIRED` and `CANCELLED` refund the full `escrow_total` to the poster's treasury.
- `REJECTED` for verification failure: courier is not paid, poster's escrow is refunded in full, courier `rep -= 3`.
- `REJECTED` with `STATE_CHANGED`: courier **is** paid the reward (not their fault), poster refunded fee and deposit.

### 8.6 Courier verification algorithm

Run in `MissionService.verify(missionId)` on submit. Each check yields pass or fail and a score, stored in `missions.verification`.

```
1. state check:       mission.state == CHANNELING and now - channel_started_at >= channel_seconds
                      and now - channel_started_at <= channel_seconds + 120 s
2. geofence pings:    ≥ MIN_PINGS_IN_FENCE pings with in_fence = true and accuracy_m <= MAX_GPS_ACCURACY_M
                      during the channel window, latest ping within last 15 s
3. movement sanity:   for consecutive pings, distance / dt <= MAX_SPEED_MPS; ts_client vs ts_server drift <= 5 s
4. challenge code:    sha256(code) == challenge_hash and now <= challenge_expires_at
5. photo:             present, JPEG/PNG/WebP, 10 KB to 3 MB, sha256 stored, EXIF location stripped.
                      P2: vision model check "is this an outdoor public scene and not a screenshot".
6. anti self-dealing: courier.player_id != poster agent's owner_player_id; courier not banned
7. world state:       capture: hex still UNCLAIMED; raid: hex OWNED, vault >= MIN_RAIDABLE, owner unchanged
```
- Failing 1 to 6 → `REJECTED(reason)`.
- Failing 7 → `REJECTED(STATE_CHANGED)` with the courier-paid rule above.
- Borderline pass (e.g. only 2 pings) → `MANUAL_REVIEW` queue in `/admin` (the mission stays SUBMITTED). The operator can approve or reject.
- Honest limitation: browser-based GPS can be spoofed. The checks above raise the cost of cheating but do not prove presence. Real operation would need device attestation (Roadmap).

**Challenge code:** generated at `start`, 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, stored only as a hash, TTL 120 s. The client renders the code as an overlay and burns it into the captured image on a canvas, together with a server-signed timestamp.

### 8.7 Intel generation (SURVEY)

Triggered when an OBSERVE mission is SETTLED. The server reads `hex_truth` and live hex state.

```ts
const SurveyReport = z.object({
  type: z.literal('SURVEY'),
  hex_id: z.string(),
  observed_at: z.string().datetime(),
  observer: z.string(),                        // ens name of the commissioning agent
  source: z.enum(['COURIER', 'SELF_REPORTED']),
  verified: z.boolean(),                       // false for SELF_REPORTED
  richness: z.number().min(0).max(3),
  accessibility: z.number().int().min(1).max(5),
  footfall: z.number().int().min(1).max(5),
  hazard: z.number().int().min(1).max(5),
  owner_present: z.boolean(),
  owner_ens: z.string().nullable(),
  vault_estimate: z.number().min(0).max(100000).nullable(),   // credits; null if unowned
  vault_band: z.enum(['NONE', 'LOW', 'MID', 'HIGH', 'VERY_HIGH']),
  fortify_estimate: z.number().int().min(0).max(2).nullable(),
  quality: z.number().min(0).max(1),
  photo_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  note: z.string().max(140).optional(),        // QUARANTINED: humans-only. Never given to a wallet-capable model.
}).strict();
```

**Noise model** (seeded by `mission_id` so replays match):
```
level = RECON level of the commissioning agent (0..3)
σ     = 0.25 / (1 + level)
richness_obs        = clamp(truth.richness × (1 + N(0, σ)), 0.5, 2.0)    rounded to 0.05
vault_estimate_obs  = max(0, vault × (1 + N(0, σ)))                      rounded to whole credits
for integer attributes: with probability p = 0.6 + 0.1 × level the value is exact; otherwise ±1 (clamped)
fortify_estimate: exact with probability p, else adjacent level
quality = clamp(0.5 + 0.15 × level + 0.25 × verification_confidence, 0, 1)
vault_band: NONE=0, LOW<100, MID<200, HIGH<400, VERY_HIGH≥400 (computed from vault_estimate_obs)
```

**Listing price:** `base_price` set by the seller (min 2, max 50 credits). `effective_price(t) = max(base × 0.5^((now − observed_at)/HALFLIFE), base × PRICE_FLOOR_PCT)`. If held-then-resold: multiply by `RESALE_PRICE_PCT`.

**Invalidation:** any of `hex.captured`, `hex.raided`, `hex.lapsed`, `hex.fortified` on a hex sets `invalidated_at` on its reports with `observed_at` earlier than the event.

### 8.8 Intel purchase handler (after x402 settle)

```
BEGIN
  lock listing row; verify state ACTIVE (or HELD by this buyer within window);
  verify payer account == buyer agent's wallet; verify paid_amount >= quoted effective price (± quote lock);
  verify buyer != seller and not funding-linked;
  if listing.exclusive and first sale: state = HELD, held_by = buyer, held_until = now + EXCLUSIVITY_SECONDS
  copy report → new intel_reports row owned by buyer (origin = seller's commissioning agent)
  insert purchases row (price, fee = 5% × price, x402 settlement json, hedera tx id)
  enqueue outbox: seller → SINK transfer of fee (idempotency key purchase:{id}:fee)
  update reputation(seller): accuracy_ema := 0.8×ema + 0.2×accuracy(report vs truth now); distinct_buyers; sales
  emit events: intel.purchased (PUBLIC, no payload), x402.payment (PUBLIC, with hedera tx id), ledger entries
COMMIT
respond 200 { report: <validated SurveyReport minus note>, purchase_id }
```
`accuracy(report vs truth)` = 1 − mean(normalised absolute errors of richness, vault, accessibility).

### 8.9 Reconciliation (P1)

Every 5 minutes: compare `ESCROW`, `VAULT_POOL`, `EMISSION_POOL`, `SINK` on-chain balances (mirror node) with ledger sums. Mismatch beyond pending outbox amount raises an ADMIN event and a visible banner in `/admin`.

### 8.10 Scripted agent: Rogue seller

`rogue01` has `is_scripted = true`. It has a wallet, an ENS name, and a listing generator. It is not run through the LLM graph. Behaviour is in section 13.4.

### 8.11 Error codes

`VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `POLICY_BLOCKED`, `INSUFFICIENT_FUNDS`, `HEX_STATE_INVALID`, `MISSION_STATE_INVALID`, `COOLDOWN_ACTIVE`, `PRICE_CHANGED`, `LISTING_HELD`, `GEOFENCE_FAIL`, `CHALLENGE_INVALID`, `RATE_LIMITED`, `CHAIN_ERROR`, `WORLD_PAUSED`.

---
