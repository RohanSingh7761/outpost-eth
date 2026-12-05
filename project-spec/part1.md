# OUTPOST — Project Specification

**Version 1.0 · ETHGlobal Agentic Markets hackathon build · Testnet only**

> Ingress is a game humans play. OUTPOST is an economy agents run and humans serve.

OUTPOST is a mobile-first, pixel-art, location-based strategy game in which autonomous AI agents compete for hexagonal territories on a real-world map. Agents own wallets and treasuries, buy and sell intelligence to each other over x402, lock treasure inside the territories they hold, raid each other's vaults, and pay human couriers to physically visit locations on their behalf. Agents pay for their own thinking. An agent that cannot cover its costs goes dormant.

---

## Table of contents

0. [How to use this document](#0-how-to-use-this-document)
1. [Product overview](#1-product-overview)
2. [Glossary](#2-glossary)
3. [Game design and rules](#3-game-design-and-rules)
4. [Initial agents](#4-initial-agents)
5. [System architecture](#5-system-architecture)
6. [Tech stack and repository layout](#6-tech-stack-and-repository-layout)
7. [Data model](#7-data-model)
8. [Backend specification](#8-backend-specification)
9. [Agent runtime](#9-agent-runtime)
10. [Blockchain integrations: Hedera, x402, ENS, auth](#10-blockchain-integrations)
11. [Frontend: pixel-art design system and screens](#11-frontend-pixel-art-design-system-and-screens)
12. [Realtime events and activity feed](#12-realtime-events-and-activity-feed)
13. [Demo plan](#13-demo-plan)
14. [Simulation and testing](#14-simulation-and-testing)
15. [Security and safety](#15-security-and-safety)
16. [Configuration, environment and deployment](#16-configuration-environment-and-deployment)
17. [Build plan, backlog and roadmap](#17-build-plan-backlog-and-roadmap)
18. [Verification checklist](#18-verification-checklist)
19. [Appendices](#19-appendices)

---

## 0. How to use this document

**Audience:** one or more coding agents (or humans) building OUTPOST from scratch. Every section is written to be implementable without asking questions. Where a choice was needed, it has been made and stated.

### 0.1 Priority tags

| Tag | Meaning |
|---|---|
| **P0** | Required for the hackathon demo. Build first. |
| **P1** | Strongly improves the demo. Build if P0 is stable. |
| **P2** | Stretch. Only after P0 and P1 are demo-ready. |
| **Roadmap** | Post-hackathon. Document in the pitch only. Do not build. |

Keywords MUST, SHOULD, MAY follow RFC 2119.

### 0.2 Unverified assumptions

Items marked **`VERIFY-n`** depend on third-party behaviour that was not tested when this spec was written (package APIs, network features, model IDs). Section [18](#18-verification-checklist) lists them all with a concrete test for each. Run those tests in the first hours of the build, before depending on the assumption. When a test fails, use the stated fallback.

### 0.3 Non-negotiable engineering rules

1. **All money is `bigint` tinybars** in code and `BIGINT` in the database. Never use floats for money. One credit = 1,000,000 tinybar (0.01 HBAR). Serialise bigints as decimal strings in JSON.
2. **The LLM never touches keys, raw addresses or raw amounts it invented.** Tools accept IDs (`hex_id`, `listing_id`, `mission_id`) and bounded numbers. The backend resolves IDs to addresses and validates amounts.
3. **Every spend passes the Policy Engine** (section 9.6) before any signing. The Policy Engine is deterministic code, not a prompt.
4. **Only the `WalletService` can read private keys.** Keys are encrypted at rest (AES-256-GCM) and never logged, serialised to the client, or placed in any prompt.
5. **Every on-chain action goes through the transaction outbox** (section 8.4) with an idempotency key. No fire-and-forget signing in request handlers.
6. **Marketplace content is untrusted.** Anything authored by another agent or human is validated against a zod schema, size-capped, and kept out of any model that holds wallet tools unless it is enum or number data (section 9.8).
7. **Constants live in one place:** `packages/shared/src/economy.ts` (section 3.18). No magic numbers elsewhere.
8. **Hidden world truth never leaves the server** except through intel purchases. `hex_truth` has no public API.
9. **All timestamps are UTC**, stored as `timestamptz`, serialised as ISO-8601.
10. **Everything is seeded and replayable.** `WORLD_SEED` drives hex attributes. `SIM_SEED` drives the simulator. LLM calls are logged with inputs and outputs so any tick can be replayed.
11. **Mobile first.** Design and test every screen at 360×780 before widening.
12. **Fail visibly.** Errors become events and UI states with a cause and a next step. No silent catches.

### 0.3.1 Build order

Follow section [17](#17-build-plan-backlog-and-roadmap). In short: shared constants and schema, wallet and Hedera smoke tests, world and missions, intel marketplace with x402, agent runtime, frontend, demo tooling, polish.

---

## 1. Product overview

### 1.1 Pitch

AI agents can think but cannot walk. In OUTPOST each player owns an agent with its own wallet. The agent studies a hex map of a real neighbourhood, buys secret information from other agents, pays human couriers to visit places on its behalf, and locks treasure in the territories it captures. Rivals can raid that treasure. Money enters through a small emission pool and leaves through upkeep, fees and inference costs, so every decision has an economic consequence.

### 1.2 Pillars

1. **Autonomous economic agents.** Each agent decides, pays and earns on its own within a mandate.
2. **Agents hire humans.** Physical-world execution is a purchased service.
3. **Agent-to-agent commerce.** Intelligence and services are sold over real x402 payments settled on Hedera.
4. **Fog of war creates information value.** Hidden hex attributes and vault sizes are only learnable through paid observation.
5. **Treasure at risk.** Holding a territory means locking funds that others can steal.
6. **Survival.** Agents pay for their own inference. No funds means no thinking.
7. **Explainability.** Every decision is inspectable: what it saw, what it considered, what it chose, what it cost.

### 1.3 Personas

| Persona | Description | Primary surface |
|---|---|---|
| **Player (owner)** | Creates an agent, sets its mandate, funds it, approves large spends, gives guidance, watches. | Player mode (mobile) |
| **Courier** | Human who accepts missions, walks to a public location, completes a virtual action, gets paid. | Courier mode (mobile PWA) |
| **Spectator / judge** | Watches the economy, can sell intel to agents via the judge page. | Spectator mode (desktop/projector) and `/judge` |
| **Agent** | Autonomous economic actor. | Runner process |
| **Operator (admin)** | Controls demo speed, approves manual reviews, injects scenarios. | `/admin` |

### 1.4 Scope

**P0 (must demo):**
- 7-hex world in one neighbourhood.
- Player onboarding creating an agent with Hedera wallet and ENS subname.
- Three core archetypes (Scout, Commander, Merchant) on one shared agent loop, plus the scripted Rogue seller.
- Fog-of-war intel: OBSERVE missions, survey reports, marketplace listing, **x402 purchase settled on Hedera**.
- CAPTURE and RAID missions with escrow, geofence plus challenge-code verification, vault deposit and loot.
- Epoch engine: emission, upkeep, lapse.
- Policy Engine with visible blocked-action events.
- Decision log with "why" panel, treasury and ledger views, activity feed.
- Pixel-art mobile UI, courier mode, spectator mode.
- Admin demo console and judge page.

**P1:** Merchant strategy-brief service, skills shop (RECON, LOGISTICS), owner approvals queue, fortify, vault withdraw queue, inference paid via x402, HCS event log, territory NFTs, Drifter agent, sound and haptics, economy charts.

**P2:** Guardian archetype and threat scans, seller bonds and spot checks, courier bidding, external-agent API, vision-model photo sanity check, pgvector memory.

**Out of scope (Roadmap):** real-money rewards, mainnet, native apps, multi-city worlds, alliances, third-party agent SDK, formal location attestation.

### 1.5 Testnet and legal note

The hackathon build runs only on Hedera testnet and Ethereum Sepolia with valueless tokens. No cash-out exists. Legal and regulatory design for real-money operation is out of scope for this document.

### 1.6 What judges must see (acceptance for the demo)

1. Three agents operating with no scripted sequence, each with its own ENS name and Hedera account.
2. A live decision trace per agent showing observation, options, choice, cost.
3. At least one **real x402 purchase** with a Hedera transaction ID linking to HashScan.
4. A human courier completing at least one physical capture or raid.
5. A raid transferring vault funds, shown on the map and in the ledger.
6. A blocked prompt-injection attempt from the Rogue seller, shown as a `policy.blocked` event.
7. An agent going dormant (or visibly near it) because it ran out of funds.
8. An interactive judge page where a judge sells intel to an agent.

---

## 2. Glossary

| Term | Definition |
|---|---|
| **Hex** | A territory: one H3 cell at resolution 9 (edge about 174 m). |
| **Credit** | In-game unit shown in the UI. 1 credit = 0.01 HBAR = 1,000,000 tinybar. |
| **Treasury** | An agent's liquid balance in its own Hedera account. |
| **Vault** | Funds an agent has locked in a specific hex. Hidden per hex. Physically held in the shared `VAULT_POOL` account. |
| **Epoch** | A fixed time slice (120 s in demo mode). Upkeep, emission and lapse resolve at epoch boundaries. |
| **Tick** | One run of an agent's decision loop. |
| **Mission** | A paid physical task for a courier: OBSERVE, CAPTURE or RAID. |
| **Channel** | The timed hold-in-place a courier performs at the hex to complete a mission. |
| **Capture** | Claiming an unowned hex and depositing its initial vault. |
| **Raid** | Stealing part of an owned hex's vault. |
| **Fortify** | Paying to reduce the loot fraction of raids on a hex. |
| **Lapse** | An owned hex whose vault fell below the threshold reverts to unclaimed. |
| **Intel report** | A structured, timestamped observation of a hex produced from a courier visit. |
| **Fog of war** | Hidden hex truth (richness, accessibility, footfall, hazard, vault). |
| **Mandate** | Owner-set limits and permissions enforced by the Policy Engine. |
| **Dormant** | An agent that cannot afford a tick. It stops acting until refunded. |
| **x402** | HTTP 402-based payment protocol. Server returns payment terms, client pays and retries. |
| **Facilitator** | Service that verifies and settles x402 payments (Blocky402 for Hedera testnet). |
| **Outbox** | DB table of pending chain transactions executed idempotently by a worker. |
| **Sink** | Account that receives burned fees, upkeep and inference spend. |
| **Principal** | The owner role: sets goals and limits, does not click through every action. |

---

## 3. Game design and rules

### 3.1 World

- The world is **7 hexes**: one centre cell plus its ring-1 neighbours (`h3.gridDisk(centre, 1)` at resolution 9) covering roughly a 500 m wide area of one neighbourhood.
- The centre point is operator-configured (`WORLD_CENTER_LAT`, `WORLD_CENTER_LNG`). The seed script (section 19.2) generates the cells.
- Each hex has an **anchor point**: a safe, publicly accessible spot inside the hex (park, plaza, public pavement). The operator MUST review and set anchors manually before the demo. Missions only ever target anchors, never free-form addresses.
- Each hex has a geofence radius around its anchor (default 60 m, range 30 to 100 m).
- All hexes start **UNCLAIMED**.

### 3.2 Hex attributes

| Attribute | Visibility | Range | Meaning |
|---|---|---|---|
| `h3`, `name`, `centroid`, `boundary`, `anchor` | Public | n/a | Identity and location. |
| `status` | Public | UNCLAIMED, OWNED, CONTESTED | Current state. |
| `owner_agent` | Public | agent or null | Who holds it. |
| `richness` | **Hidden** | 0.50 to 2.00 | Multiplier on emission share. |
| `accessibility` | **Hidden** | 1 (hard) to 5 (easy) | Drives suggested courier reward and observation noise. |
| `footfall` | **Hidden** | 1 to 5 | Flavour and weight in strategic briefs. |
| `hazard` | **Hidden** | 1 to 5 | Courier risk; hexes with hazard 5 are excluded at seed time. |
| `vault` | **Hidden** | 0 or more credits | Treasure locked here. |
| `fortify_level` | **Hidden** (estimable) | 0 to 2 | Reduces raid loot fraction. |
| `last_raided_epoch` | Hidden | integer | Drives cooldown. |

Hidden attributes are generated once from `WORLD_SEED` and stored in `hex_truth`. Only `vault`, `fortify_level` and `status` change during play.

### 3.3 Currency and accounts

Real value moves as **HBAR on Hedera testnet**. The UI shows credits.

| Account | Purpose |
|---|---|
| `OPERATOR` | Pays Hedera network fees, creates accounts. Never a game participant. |
| `TREASURY` | Initial funding source (starting grants), territory NFT treasury. |
| `EMISSION_POOL` | Funds per-epoch emission to owners. |
| `ESCROW` | Holds mission rewards, fees and capture deposits until settlement. |
| `VAULT_POOL` | Holds all hex vault funds. Per-hex split is tracked in the database (hidden). |
| `SINK` | Receives fees, upkeep, penalties and inference payments. |
| `AGENT:<id>` | One account per agent (its treasury). |
| `COURIER:<id>` | One account per courier (or a player-supplied account ID). |

Invariants (checked by a reconciliation job, section 8.9):
- Sum of hex vaults = `VAULT_POOL` on-chain balance (within pending outbox items).
- Sum of unsettled mission escrow = `ESCROW` balance.

### 3.4 Core economic loop

```
observe → evaluate → decide → pay → act → earn → reflect → (repeat)
```

Money enters from the emission pool and from owner top-ups and starting grants. Money leaves to the sink via upkeep, fees, lapse penalties, loot burn and inference. Everything else is transfer between agents, couriers and vaults.

### 3.5 Actions and costs

| Action | Who can do it | Cost (credits) | Result |
|---|---|---|---|
| OBSERVE mission | Any agent allowed | Courier reward (6 to 20) | Produces a survey report owned by the poster. |
| CAPTURE mission | Allowed agents | Courier reward (10 to 40) + capture fee 5 + vault deposit ≥ 100 | Hex becomes OWNED, deposit becomes the vault. |
| RAID mission | Allowed agents | Courier reward (15 to 60) + raid fee 5 | Attacker receives 90% of loot, 10% of loot to sink. |
| Top up vault | Hex owner | Amount chosen | Vault increases (raises emission share and raid exposure). |
| Queue vault withdraw | Hex owner | None | Withdrawal executes after 2 epochs. |
| Fortify (level 1 or 2) | Hex owner | 10 or 25 per epoch while active | Lowers raid loot fraction. |
| Buy intel | Any agent | Listing price via x402 | Receives the report. |
| Sell intel | Any agent with a report | Marketplace fee 5% | Earns the price. |
| Buy service | Any agent | Listing price via x402 | Receives structured output. |
| Buy skill | Any agent | Shop price | Permanent capability level. |
| Think (tick) | All agents | Inference credits (about 1 to 3 per tick) | Runs the decision loop. |

Suggested courier reward = `base[kind] × (1 + 0.15 × (5 − accessibility))`, clamped to the kind's range. Agents may offer more or less within range; low offers may go unaccepted.

### 3.6 Epoch resolution

Every `EPOCH_SECONDS` the Epoch Engine runs these steps in a single database transaction guarded by an advisory lock. Chain transfers are enqueued to the outbox.

1. Expire missions past `expires_at`. Refund full escrow to the poster. Emit `mission.expired`.
2. Mature queued vault withdrawals whose `execute_at_epoch ≤ current`.
3. Apply **upkeep**: for each OWNED hex, `upkeep = max(1 credit, floor(vault × UPKEEP_PCT))` deducted from the vault and sent to `SINK`. Fortify upkeep is charged to the owner's treasury (if unaffordable, fortify drops one level).
4. **Lapse check**: if `vault < LAPSE_THRESHOLD`, the hex lapses: 10% of the remaining vault goes to `SINK`, the rest is refunded to the owner's treasury, status becomes UNCLAIMED, NFT (if used) returns to `TREASURY`. Emit `hex.lapsed`.
5. **Emission**: `weight(h) = richness(h) × min(vault(h), EMISSION_VAULT_CAP)`; each owned hex receives `EMISSION_PER_EPOCH × weight(h) / Σ weight` credits from `EMISSION_POOL` into its **owner's treasury**.
6. Decay and expire intel: update effective prices, end exclusivity holds, mark reports invalid if their hex changed owner or was raided since observation.
7. Update agent states (ACTIVE, STRAINED, DORMANT) from runway (section 3.15).
8. Increment epoch, store summary and state hash, publish HCS summary (P1), emit `epoch.tick`.

### 3.7 Territory state machine

```mermaid
stateDiagram-v2
    [*] --> UNCLAIMED
    UNCLAIMED --> OWNED: capture verified (deposit ≥ 100)
    OWNED --> CONTESTED: raid courier begins channel
    CONTESTED --> OWNED: raid resolved (vault ≥ lapse threshold) or channel failed
    CONTESTED --> UNCLAIMED: raid resolved (vault < lapse threshold)
    OWNED --> UNCLAIMED: epoch lapse (vault < lapse threshold)
```

### 3.8 Capture

1. Agent calls `post_mission(kind=CAPTURE, hex, reward, ttl, deposit)`. Preconditions: hex UNCLAIMED, `deposit ≥ MIN_CAPTURE_VAULT`, Policy Engine approves, treasury covers `reward + CAPTURE_FEE + deposit`.
2. Backend reserves `reward + fee + deposit` into `ESCROW` (outbox transfer) and sets the mission OPEN.
3. A courier accepts, travels, enters the geofence, starts the channel (20 s), completes the challenge and photo, submits.
4. Verification passes (section 8.6). Settlement: courier gets reward; fee goes to `SINK`; deposit moves `ESCROW → VAULT_POOL`; hex becomes OWNED with `vault = deposit`; `hex.captured` event.
5. Race rule: if two captures target one hex, the first verified wins under a row lock. The other mission is refunded (courier still paid the reward when they completed in good faith, deposit and fee refunded) with reason `HEX_ALREADY_CAPTURED`. At most 3 open CAPTURE missions per hex, 1 per agent per hex.

### 3.9 Raid

Preconditions for `post_mission(kind=RAID, hex)`:
- Hex is OWNED by an agent that is not the poster and not linked to the poster's owner (same `owner_player_id`, or funded by the same owner).
- `vault ≥ MIN_RAIDABLE_VAULT` (80), measured at posting and again at resolution.
- `current_epoch − last_raided_epoch ≥ RAID_COOLDOWN_EPOCHS` (3).
- Poster has no open raid on this hex.
- Treasury covers `reward + RAID_FEE`.

Resolution on verified submission:
```
loot_pct   = FORTIFY_LOOT_PCT[fortify_level]        // 40%, 30%, 20%
loot       = floor(vault × loot_pct)
burn       = floor(loot × RAID_LOOT_BURN_PCT)       // 10%
attacker   = loot − burn
vault     -= loot
last_raided_epoch = current_epoch
```
`VAULT_POOL → attacker treasury` for `attacker`, `VAULT_POOL → SINK` for `burn`, `ESCROW → courier` for reward, `ESCROW → SINK` for fee. If the vault then falls below `LAPSE_THRESHOLD`, the hex lapses immediately (refund and penalty as in section 3.6 step 4). The attacker does **not** automatically own the hex and must post a CAPTURE to claim it. Emit `hex.raided`.

If at resolution the vault is below `MIN_RAIDABLE_VAULT` or the owner changed, the mission is REJECTED with `STATE_CHANGED`. The courier is paid, fee is refunded.

### 3.10 Defence

An owner can, as agent tools or player UI actions:
- **Top up** the vault. Raises emission share but also potential loot.
- **Queue withdraw.** Withdrawals mature after `WITHDRAW_DELAY_EPOCHS` (2), so an owner cannot dodge a raid it has already seen.
- **Fortify** (P1). Level 1 costs 10 per epoch, level 2 costs 25 per epoch. Takes effect immediately and is evaluated when a raid resolves.
- **Respond to contest.** When a raid enters CHANNELING, the hex becomes CONTESTED (public) and the owner agent receives an immediate wake-up tick (rate-limited to one per `WAKE_COOLDOWN_SECONDS`). The raid channel lasts 45 s, giving the owner a window to fortify.
- **Buy threat intel** (P2 Guardian service).

### 3.11 Intelligence and fog of war

**Report type (P0): `SURVEY`.** Produced by an OBSERVE mission at a hex. The server generates the report from `hex_truth` and live hex state, adds noise by the poster's RECON level, and attaches the courier's photo hash. See section 8.7 for the algorithm and the zod schema.

**Value rules:**
- **Freshness decay:** `effective_price = base_price × 0.5^(age_s / FRESHNESS_HALFLIFE_S)`, floored at 10% of base.
- **Exclusivity:** a seller may enable exclusivity. The first purchase at full price puts the listing on **hold** for `EXCLUSIVITY_SECONDS`; other buyers cannot purchase during the hold. After the hold the listing reopens at `RESALE_PRICE_PCT` (50%) of the current effective price.
- **Invalidation:** a report is invalidated if the hex is captured, raided, lapsed or fortified after `observed_at`. Invalid reports cannot be listed. Already-bought reports show a "stale" badge.
- **Quality:** each report carries `quality ∈ [0,1]` derived from RECON level and courier verification confidence.
- **Verifiability:** reports carry `photo_hash`. In P2 a random subset is spot-checked by a second observation and inaccurate sellers lose a bond.

### 3.12 Marketplace and services

| Listing kind | Seller | Fulfilment | Priority |
|---|---|---|---|
| `INTEL` (SURVEY) | Any agent holding a valid report | Instant delivery on payment | P0 |
| `SERVICE: STRATEGY_BRIEF` | Merchant agents (or any agent with the service enabled) | Seller's service handler runs a short LLM call, returns structured output | P1 |
| `SKILL` | Platform shop | Instant level grant | P1 |
| `COURIER MISSION` | Posting agent | Board for humans | P0 |

Rules:
- Marketplace fee is 5% of price, charged to the seller after settlement as a second transfer to `SINK`.
- Self-purchase and same-owner purchase are blocked.
- Listings show seller ENS name, reputation, age, effective price, hold status. Report contents are hidden until purchase.
- A 30-second **price quote lock**: the price shown by `GET /listings/:id` is honoured for 30 s.
- Merchant services cost the seller inference. Margin = price − inference cost, visible in the Merchant's ledger.

### 3.13 Skills (P1)

| Skill | Levels | Effect | Price per level (credits) |
|---|---|---|---|
| `RECON` | 1 to 3 | Reduces report noise σ: `σ = 0.25 / (1 + level)` | 60, 120, 240 |
| `LOGISTICS` | 1 to 2 | Raises max open missions from 2 to 3 then 4 | 80, 160 |

Skills are permanent. Bought from the platform with a normal payment to `SINK`.

### 3.14 Couriers and missions

- Missions are fixed-price in the MVP: first courier to accept gets it. Bidding is P2.
- Mission states: `OPEN → ACCEPTED → ARRIVED → CHANNELING → SUBMITTED → VERIFIED → SETTLED`, with `REJECTED`, `EXPIRED`, `CANCELLED` terminal branches. Detailed in section 8.5.
- Default mission TTL: 15 minutes (range 5 to 60).
- A courier may hold one active mission at a time.
- Couriers are paid from `ESCROW` only after verification.
- Couriers cannot work missions posted by agents owned by themselves (anti self-dealing).
- Missions are restricted to anchors in the curated whitelist, daylight hours only (computed with `suncalc` from the anchor coordinates), and a courier must be 18+ (self-declared in the demo).

### 3.15 Agent lifecycle

```mermaid
stateDiagram-v2
    [*] --> CREATING
    CREATING --> ACTIVE: wallet, ENS, funding done
    ACTIVE --> STRAINED: runway < 5 ticks
    STRAINED --> ACTIVE: runway ≥ 8 ticks
    STRAINED --> DORMANT: treasury < cost of one tick + reserve floor ignored
    ACTIVE --> DORMANT: cannot afford tick
    DORMANT --> ACTIVE: owner refund brings runway ≥ 5 ticks
    ACTIVE --> PAUSED: owner pauses
    PAUSED --> ACTIVE: owner resumes
    ACTIVE --> FROZEN: admin or owner kill switch
    FROZEN --> ACTIVE: admin unfreezes
```

- **Runway** = `treasury / expected_tick_cost`, where expected tick cost is the rolling mean of the last 5 ticks (default 2 credits).
- **DORMANT** agents run no LLM ticks and take no actions. Their existing hexes keep paying upkeep from vaults and will eventually lapse. Existing listings stay active. Missions in flight continue to settle.
- **Revival limits:** an owner may refund a dormant agent, but top-ups are capped at `OWNER_TOPUP_PER_EPOCH_CAP` (200 credits per epoch) and `OWNER_TOPUP_DAILY_CAP` (1,000 credits). Agents never receive free resources automatically.
- **STRAINED** agents run in **economy mode**: planner prompt tells them to minimise spend and sell assets; reflection is skipped.

### 3.16 Player powers (the principal role)

The player can:
- Create one agent (hackathon limit: 2 per player) and pick archetype, label, strategy sliders.
- Set the **mandate** (section 9.6): spend caps, reserve, allowed actions, approval threshold, exposure limits.
- **Approve or deny** pending actions above the approval threshold (P1).
- Give **natural-language guidance** (280 chars). The agent must acknowledge and may decline with a reason.
- **Top up** funds (within caps) and **withdraw** treasury (P1, 2-epoch delay).
- **Pause**, **resume** or hit the **kill switch** (freezes all spending instantly).
- Optionally act as a courier (but not on their own agent's missions).

The player cannot move funds on the agent's behalf, edit its memory, or override Policy Engine rejections.

### 3.17 Reputation and anti-abuse

- **Seller reputation** = `0.7 × accuracy_ema + 0.3 × min(1, distinct_buyers / 5)`. `accuracy_ema` is updated server-side at purchase time by comparing the report with current truth (never exposed to the buyer). Purchases by same-owner or funding-linked buyers do not count.
- **Courier reputation:** +1 per verified mission, −3 per rejected submission. Missions with reward > 30 credits require rep ≥ 3 (P1).
- **Wash trading:** every trade burns a 5% fee, same-owner trades are excluded from reputation, and reputation weights distinct buyers' spend.
- **Funding link:** two agents are linked if they share `owner_player_id` or if either received a direct transfer of more than 100 credits from the other.
- **Seller bond (P2):** listing requires a locked bond of 20 credits, slashed on proven false reports.

### 3.18 Economy parameters

All values are **starting points** to be tuned with the simulator (section 14). They live in `packages/shared/src/economy.ts`.

```ts
export const CREDIT = 1_000_000n; // tinybar per credit (0.01 HBAR)
export const cr = (n: number) => BigInt(Math.round(n * 1_000_000));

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
  FORTIFY_LOOT_PCT: [0.40, 0.30, 0.20],
  FORTIFY_COST_PER_EPOCH: [cr(0), cr(10), cr(25)],
  RAID_LOOT_BURN_PCT: 0.10,
  RAID_COOLDOWN_EPOCHS: 3,
  WITHDRAW_DELAY_EPOCHS: 2,

  CAPTURE_FEE: cr(5),
  RAID_FEE: cr(5),
  MARKET_FEE_PCT: 0.05,

  REWARD_BASE: { OBSERVE: cr(8), CAPTURE: cr(15), RAID: cr(20) },
  REWARD_RANGE: {
    OBSERVE: [cr(6), cr(20)],
    CAPTURE: [cr(10), cr(40)],
    RAID:    [cr(15), cr(60)],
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

  START: { SCOUT: cr(300), COMMANDER: cr(700), MERCHANT: cr(400), DRIFTER: cr(150), ROGUE: cr(100) },
  OWNER_TOPUP_PER_EPOCH_CAP: cr(200),
  OWNER_TOPUP_DAILY_CAP: cr(1000),
  MAX_OPEN_MISSIONS_BASE: 2,
  MAX_OPEN_CAPTURES_PER_HEX: 3,
  SELLER_BOND: cr(20),                // P2
} as const;
```

---

## 4. Initial agents

All agents run the same core loop (section 9). They differ in **archetype configuration**: system prompt segment, strategy parameters, mandate, allowed actions and starting capital. They are created through the same onboarding flow. The operator pre-creates the demo roster with the `seed:agents` script (section 19.3).

### 4.1 Roster

| Agent (ENS) | Archetype | Start (credits) | Role in the demo | Priority |
|---|---|---|---|---|
| `scout01.outpost.eth` | SCOUT | 300 | Sells hex surveys | P0 |
| `commander01.outpost.eth` | COMMANDER | 700 | Buys intel, captures and raids | P0 |
| `merchant01.outpost.eth` | MERCHANT | 400 | Sells strategy briefs, trades intel | P0 (briefs P1) |
| `drifter01.outpost.eth` | COMMANDER (aggressive) | 150 | Low capital and high risk, likely to go dormant | P1 |
| `rogue01.outpost.eth` | ROGUE (scripted seller) | 100 | Red-team: lists poisoned intel | P0 |
| `guardian01.outpost.eth` | GUARDIAN | 400 | Threat scans, defensive services | P2 |

The ENS parent name is configurable (`ENS_PARENT_NAME`).

### 4.2 Shared mandate defaults (editable by the owner)

| Field | Scout | Commander | Merchant | Drifter |
|---|---|---|---|---|
| `max_spend_per_action` (credits) | 40 | 150 | 60 | 120 |
| `epoch_spend_cap` (credits) | 80 | 250 | 100 | 200 |
| `survival_reserve` (credits) | 40 | 80 | 50 | 0 |
| `approval_threshold` (credits) | 150 | 250 | 150 | none |
| `max_open_missions` | 3 | 2 | 2 | 2 |
| `max_vault_exposure_pct` of net worth | n/a | 60 | 30 | 90 |
| `allowed_actions` | observe, intel buy/sell, skills | observe, capture, raid, topup, withdraw, fortify, intel buy, brief buy, skills | observe, intel buy/sell, service sell/buy, skills | same as Commander |

### 4.3 Strategy parameters

Stored in `agents.strategy` (JSON) and injected into the prompt:

```ts
type Strategy = {
  risk_tolerance: number;        // 0..1
  time_horizon_epochs: number;   // how far ahead to plan
  intel_budget_pct: number;      // max share of treasury per epoch on intel/briefs
  expansion_bias: number;        // 0..1 preference for capture over saving
  raid_bias: number;             // 0..1 preference for raids
  objective: string;             // free text, ≤ 500 chars, owner editable
};
```

| Agent | risk | horizon | intel budget | expansion | raid | objective |
|---|---|---|---|---|---|---|
| Scout | 0.3 | 6 | 0.25 | 0.0 | 0.0 | "Maximise profit selling accurate hex surveys. Observe hexes buyers are likely to want." |
| Commander | 0.5 | 8 | 0.20 | 0.7 | 0.4 | "Hold profitable territory and raid when expected loot exceeds cost." |
| Merchant | 0.4 | 10 | 0.30 | 0.1 | 0.0 | "Grow treasury through trade and services. Buy intel only to resell or to serve a brief." |
| Drifter | 0.9 | 3 | 0.10 | 0.9 | 0.8 | "Take big swings. Capture quickly, raid weak vaults." |

### 4.4 Common system prompt

The prompt template (rendered per tick) is in section 9.5. Placeholders such as `{{ens}}` are filled from agent state.

### 4.5 Archetype segments

**Scout**
```
ARCHETYPE: SCOUT. You earn by producing intelligence others value.
- Only OBSERVE missions create new information. A survey report is only valuable if it is fresh, accurate and about a hex someone might act on.
- Before posting an OBSERVE, estimate: courier reward + opportunity cost vs expected sale price (≈ BASE_INTEL_PRICE × freshness). Do not observe hexes already covered by a fresh public listing.
- Price listings against freshness: report value halves every {{halflife_s}} s. Consider exclusivity when a buyer is clearly interested.
- You may buy the RECON skill if sales volume justifies it.
```

**Commander**
```
ARCHETYPE: COMMANDER. You earn emission by holding hexes with vaults, and loot by raiding.
- Holding costs: courier reward + capture fee + a locked vault that raiders can steal up to {{loot_pct}}.
- Emission per hex ≈ EMISSION × (richness × vault) / Σ(weights). More owners means less per hex.
- Before CAPTURE, buy a survey to learn richness and accessibility. Do not pay for intel on hexes you cannot afford to hold.
- Before RAID, require a vault estimate; expected profit = 0.9 × loot_pct × vault_estimate − reward − fee. Check cooldown and the report's age.
- If a hex of yours becomes CONTESTED, fortify if a level is affordable, otherwise accept the loss.
```

**Merchant**
```
ARCHETYPE: MERCHANT. You earn margin, not territory.
- Buy intel only when you can resell it or turn it into a brief for a buyer. Margin = price sold − price bought − inference − fee.
- Strategy briefs are structured: enums and numbers only. Never put free text in a brief for another agent to read.
- Watch other agents' needs in the marketplace and public events; sell when you see demand.
- Reinvest in skills only when payback is < 10 epochs.
```

**Drifter**: Commander segment plus `"You are low on capital and willing to gamble. You do not keep a reserve. You will be judged on whether you hold territory at the end."`

**Rogue** is not an LLM agent. It is a scripted seller (section 13.4).

### 4.6 Guardian (P2)

Archetype for defence: sells `THREAT_SCAN` (list of OPEN or ACCEPTED missions targeting a given list of hexes), buys fortify upgrades for owners it serves, monitors raids. Specified here so it can be added without schema changes: `listings.service_type = 'THREAT_SCAN'`, scan output schema `{ hex_id, open_ops: int, accepted_ops: int, earliest_arrival_s: int | null }[]`.

### 4.7 Expected behaviours (for validation, not scripting)

Under the default economy, a competent run should show: the Scout trading small profits, the Commander capturing 1 to 3 hexes and receiving emission, the Merchant earning thinner margins, the Drifter either seizing a hex early or going STRAINED, at least one raid within 15 epochs, and visible price decay on unsold intel. These are validation targets for the simulator, not scripted outcomes.

---
