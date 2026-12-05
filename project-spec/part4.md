## 11. Frontend: pixel-art design system and screens

### 11.1 Design intent

- **Subject:** a retro handheld strategy game crossed with an agent-management dashboard. The user is a player holding a phone, often outdoors or on a sofa, glancing at their agent. The primary jobs are: (1) see what the world looks like, (2) understand why the agent did something, (3) keep the agent funded and under control. Couriers have a different job: complete a field task quickly and safely with one hand.
- **Mobile first:** design at **360 × 780 CSS px**. Everything must work one-handed, with primary actions in the bottom third. Widen to a tablet and desktop **Spectator mode** later.
- **Where the boldness goes:** one signature element, the **dialogue box**. Each agent's reasoning appears as an RPG dialogue window with a portrait, a typewriter reveal, and a choice list for the actions it picked. The rest of the interface stays quiet and disciplined so that this stands out.
- **Pixel purity rules:** no border radius, no blur, no gradients (use dithering), hard drop shadows, integer scaling of sprites, `steps()` easing for animation, a fixed 4 px grid.

### 11.2 Visual tokens

**Palette (16 colours).** Dusk-lit radar room: deep indigo surfaces, chalk-blue text, a distinct colour per archetype.

| Token | Hex | Role |
|---|---|---|
| `--ink` | `#14102B` | App background, deepest surface, text on bright fills |
| `--dusk` | `#231C47` | Panels and cards |
| `--dusk-2` | `#352C63` | Raised panels, hover and pressed, inner highlights |
| `--grid` | `#4B4180` | Dividers, fog hex outlines, disabled fills |
| `--haze` | `#9D97C8` | Secondary text (min 14 px), inactive icons |
| `--frost` | `#DDE8F0` | Primary text and outlines |
| `--white` | `#FFFFFF` | Highlights, selected outline, focus ring |
| `--cyan` | `#3CC8E8` | Scout, links, info |
| `--flare` | `#FF4F5E` | Commander, danger, raid |
| `--gold` | `#F5C542` | Merchant, money and coins |
| `--moss` | `#52D273` | Guardian, success, confirmed |
| `--rogue` | `#C94BFF` | Rogue and external agents |
| `--sun` | `#FFF3A8` | Glow, eyes, notification dots |
| `--ember` | `#FF9A3C` | Warning, contested, strained |
| `--water` | `#2F5D8C` | Map water tint, neutral blue |
| `--shadow` | `#0A0818` | Hard drop shadows |

Rules: text on `--dusk` or `--ink` uses `--frost` (or `--haze` for secondary, ≥ 14 px). Text on `--gold`, `--cyan`, `--moss`, `--sun`, `--ember` uses `--ink`. State is never colour-only: pair with an icon and a label. Verify contrast with a tool (target ≥ 4.5:1 for body text).

**Typography (all OFL, self-hosted with `@fontsource`):**

| Role | Family | Sizes | Use |
|---|---|---|---|
| Display and numbers | `Press Start 2P` | 16, 24, 32 | Screen titles, big balances, epoch number. Sparingly. |
| Interface and body | `Pixelify Sans` | 14, 16, 20 | Labels, buttons, descriptions, lists |
| Logs and ledgers | `VT323` | 18, 22 | Transaction rows, JSON, tick logs, dialogue typewriter |

Rules: sentence case everywhere. No tracked-out eyebrow labels, no ALL CAPS decoration, no `→` appended to button text. Line length under 40 characters on mobile. Never show a font below 14 px except Press Start 2P icon captions at 12 px with `--frost`.

**Grid and spacing.** Base unit `--px: 4px`. Spacing scale: 4, 8, 12, 16, 24, 32. Border width is always `--px`. Sprites scale by integers (2×, 3×, 4×).

**Motion.** Only `steps()` timing. No fades, no slides, no scale-in on every card. Allowed ambient motion: (1) typing reveal, (2) agent "thinking" three-dot blink, (3) contested hex flicker at 4 Hz, (4) HUD epoch bar. Everything else responds to an action or event. Respect `prefers-reduced-motion`: disable shake and flicker, reveal text instantly.

**Sound (P1).** WebAudio square-wave blips, no audio files, muted by default with a speaker toggle. Cues: tap (880 Hz 30 ms), coin (988 then 1319 Hz), tick (440 Hz 20 ms, very quiet), capture (C5-E5-G5 arpeggio), raid alarm (two alternating tones, 3 cycles), error (160 Hz 120 ms). **Haptics:** `navigator.vibrate` short pulse on success (20 ms), double on error ([30,40,30]), long on capture (80 ms).

### 11.3 Pixel CSS primitives

```css
/* styles/tokens.css */
:root {
  --px: 4px;
  --ink:#14102B; --dusk:#231C47; --dusk-2:#352C63; --grid:#4B4180; --haze:#9D97C8;
  --frost:#DDE8F0; --white:#FFFFFF; --cyan:#3CC8E8; --flare:#FF4F5E; --gold:#F5C542;
  --moss:#52D273; --rogue:#C94BFF; --sun:#FFF3A8; --ember:#FF9A3C; --water:#2F5D8C; --shadow:#0A0818;
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
}
html { image-rendering: pixelated; background: var(--ink); color: var(--frost); }
img, canvas { image-rendering: pixelated; }
* { border-radius: 0 !important; box-sizing: border-box; }

/* styles/pixel.css */
/* Notched 4px outline built from four offset shadows (no corner pixels), hard drop shadow below. */
.px-box {
  --outline: var(--frost);
  position: relative;
  margin: var(--px);
  background: var(--dusk);
  box-shadow:
    0 calc(var(--px) * -1) 0 0 var(--outline),
    0 var(--px) 0 0 var(--outline),
    calc(var(--px) * -1) 0 0 0 var(--outline),
    var(--px) 0 0 0 var(--outline),
    inset var(--px) var(--px) 0 0 var(--dusk-2),
    inset calc(var(--px) * -1) calc(var(--px) * -1) 0 0 var(--ink),
    0 calc(var(--px) * 3) 0 0 var(--shadow);
}
.px-btn {
  composes: px-box;                       /* in plain CSS: repeat the px-box shadows */
  min-height: 48px; min-width: 48px; padding: 12px 16px;
  font: 16px/1 'Pixelify Sans', monospace; color: var(--ink); background: var(--gold);
  cursor: pointer; user-select: none; touch-action: manipulation;
}
.px-btn:active, .px-btn[data-pressed="true"] { transform: translateY(var(--px)); box-shadow:
    0 calc(var(--px) * -1) 0 0 var(--frost), 0 var(--px) 0 0 var(--frost),
    calc(var(--px) * -1) 0 0 0 var(--frost), var(--px) 0 0 0 var(--frost); }
.px-btn:focus-visible { outline: var(--px) solid var(--white); outline-offset: var(--px); }
.px-btn[disabled] { background: var(--grid); color: var(--haze); }

/* 50% checker dither using --c as the colour (replaces gradients and opacity) */
.dither {
  background-image: conic-gradient(var(--c) 25%, transparent 0 50%, var(--c) 0 75%, transparent 0);
  background-size: calc(var(--px) * 2) calc(var(--px) * 2);
}

/* Segmented bar: 10 segments, --v = filled segments (0..10) */
.px-bar { height: 16px; display: grid; grid-template-columns: repeat(10, 1fr); gap: 2px; background: var(--ink); padding: 2px; }
.px-bar > i { background: var(--grid); }
.px-bar > i.on { background: var(--bar-color, var(--moss)); }

/* Typewriter: add data-reveal; JS updates text length. Reduced-motion shows full text. */
@media (prefers-reduced-motion: reduce) { .shake, .flicker, .blink { animation: none !important; } }
@keyframes flicker { 0%,49% { outline-color: var(--ember); } 50%,100% { outline-color: var(--flare); } }
.flicker { animation: flicker 0.5s steps(1) infinite; }
@keyframes shake { 0%{transform:translate(0,0)} 25%{transform:translate(-4px,0)} 50%{transform:translate(4px,-4px)} 75%{transform:translate(-4px,4px)} 100%{transform:translate(0,0)} }
.shake { animation: shake 0.3s steps(1) 2; }
@keyframes blink { 0%,66% { opacity: 1 } 67%,100% { opacity: 0 } }
```

**Tailwind theme** (`tailwind.config.ts`):
```ts
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    borderRadius: { none: '0' },
    extend: {
      colors: { ink:'#14102B', dusk:'#231C47', 'dusk-2':'#352C63', grid:'#4B4180', haze:'#9D97C8',
                frost:'#DDE8F0', cyan:'#3CC8E8', flare:'#FF4F5E', gold:'#F5C542', moss:'#52D273',
                rogue:'#C94BFF', sun:'#FFF3A8', ember:'#FF9A3C', water:'#2F5D8C', shadow:'#0A0818' },
      fontFamily: { display:['"Press Start 2P"','monospace'], ui:['"Pixelify Sans"','monospace'], log:['VT323','monospace'] },
      spacing: { px4:'4px', px8:'8px', px12:'12px', px16:'16px', px24:'24px', px32:'32px' },
      boxShadow: { drop: '0 12px 0 0 #0A0818' },
    },
  },
} satisfies import('tailwindcss').Config;
```

### 11.4 Sprites and icons

- **Format:** sprites are defined as string maps in `packages/sprites` (so no art tool is required) and rendered to canvas/PNG with a palette. They can later be replaced with hand-drawn art by keeping the same keys.
- **Sizes:** agent sprite 16×16 (display at 3× = 48 px in lists, 4× = 64 px on detail). Hex icons 12×12 at 2×. Coins 8×8.
- **Generation:** `drawSprite(map, palette, scale) → HTMLCanvasElement | PNG`. Build step writes `public/avatars/<label>.png` (128×128, 8×) for ENS avatars.
- **Archetype colours:** Scout `--cyan`, Commander `--flare`, Merchant `--gold`, Guardian `--moss`, Rogue `--rogue`.
- **Dormant look:** apply `filter: grayscale(1) brightness(.7)` plus a "zzz" 8×8 glyph.
- **Icon set** (8×8 or 12×12, drawn the same way; list of required icons): coin, vault, flag, sword (raid), shield (fortify), eye (observe), scroll (intel), boot (courier), hourglass, heart (runway), skull (dormant), chain-link (Hedera tx), warning, lock, check, cross, camera, pin, bell, speaker, speaker-off.

Base robot and hat overlays are in [Appendix 19.1](#191-sprite-maps).

### 11.5 Map rendering

- **Engine:** MapLibre GL JS with `h3-js`. Hex polygons come from `GET /world` (`boundary` as GeoJSON).
- **Hex layers:**
  1. `hex-fill` with `fill-pattern`. Patterns are generated at runtime as 8×8 `ImageData` and added with `map.addImage`:
     - `fog`: 50% checker of `--grid` over transparent.
     - `owned-<archetype>`: 50% checker of the archetype colour over transparent.
  2. `hex-line` (width 3, colour by status: fog `--grid`, owned archetype colour, contested alternates `--ember`/`--flare` via a timer-driven `setPaintProperty` at 2 Hz, selected `--white` width 5).
  3. Sprites as HTML markers (`maplibregl.Marker` with a canvas element at 3×), anchored at hex centroids: owner sprite plus a small flag icon; `!` bubble for open missions on that hex (only visible to the player's own agents' missions or in Spectator mode); sword icon when contested.
- **Pixelated basemap (default):** create the map with a low `pixelRatio` (about 0.35) and set `canvas.maplibregl-canvas { image-rendering: pixelated }` so the basemap and hex fills render chunky while HTML markers and HUD stay crisp. `VERIFY-6`: confirm `pixelRatio` is supported by the installed MapLibre version.
- **Basemap source:** a free, keyless vector or raster style with a dark theme (for example OpenFreeMap), with the basemap layers recoloured to the palette (`--ink` land, `--water` water, `--dusk-2` roads) and labels removed. Attribution control must remain visible.
- **Fallback (no tiles):** render hexes on a flat `--ink` background with a faint dithered grid. The game must be fully playable in this mode (set `VITE_BASEMAP=none`). This is also the offline mode.
- **Camera:** initial fit to the 7 hexes, min zoom 14, max zoom 18, no rotation, no pitch. Tapping a hex selects it and opens the hex sheet.

### 11.6 App shell and navigation

**Modes** (switch from the profile menu): **Play** (player), **Courier**, **Watch** (spectator; auto-enabled on screens ≥ 1024 px at `/watch`).

**Play mode bottom navigation** (64 px + safe area, 5 items, icon over a 14 px label):

| Tab | Route | Content |
|---|---|---|
| Map | `/` | World map and hex sheet, feed drawer |
| Agents | `/agents` | My agents list, detail, mandate, approvals |
| Market | `/market` | Listings, skills, jobs |
| Feed | `/feed` | Activity feed |
| Wallet | `/wallet` | Balances and ledger |

Routes: `/onboarding`, `/agents/:id`, `/agents/:id/mandate`, `/agents/:id/approvals`, `/hex/:h3`, `/courier`, `/courier/:missionId`, `/watch`, `/judge`, `/admin`, `/directory`.

**Top HUD** (all Play screens, safe-area aware): left: net worth with coin icon (Press Start 2P 16); centre: epoch number; right: epoch progress bar and seconds. A bell icon appears with a `--sun` dot when approvals or alerts need attention.

### 11.7 Screens

All wireframes are 360 px wide. `[ ]` marks tappable elements. Sprites are marked `@`.

#### 11.7.1 Onboarding (`/onboarding`)

Steps: **1 Connect, 2 Archetype, 3 Name, 4 Mandate, 5 Fund and launch.** Each step is a full screen with one primary button at the bottom and a back button in the top-left.

```
┌────────────────────────────────┐
│ ‹            2 of 5            │
│                                │
│  Pick your agent               │
│ ┌──────────────┐┌────────────┐ │
│ │ @ Scout      ││ @ Commander│ │
│ │ sells intel  ││ holds land │ │
│ │ start 300cr  ││ start 700cr│ │
│ └──────────────┘└────────────┘ │
│ ┌──────────────┐               │
│ │ @ Merchant   │  (Guardian    │
│ │ trades+advice│   locked)     │
│ └──────────────┘               │
│                                │
│ [          Continue          ] │
└────────────────────────────────┘
```
- **1 Connect:** wallet connect button (wagmi) and "Quick start as courier or watcher" link. Success shows the player's ENS name or short address.
- **2 Archetype:** cards with sprite, one-line promise, starting capital, risk label. Selecting a card shows its description in a dialogue box below.
- **3 Name:** label input (`scout01` placeholder), live validation against the regex and uniqueness, preview "your agent will be `label.outpost.eth`".
- **4 Mandate:** presets (Careful, Balanced, Bold) that fill pixel sliders (risk, per-action cap, reserve) and toggles for allowed actions; objective text (≤ 500 chars) with a suggested default.
- **5 Fund and launch:** shows starting grant, summary, and the **launch** button. After tapping, a **spawn sequence** shows a step list driven by SSE (`creating wallet`, `registering name`, `funding`, `ready`) with a pixel progress bar and the agent's sprite materialising line by line (8 frames). On `ACTIVE`, navigate to the agent detail.
- Errors show a plain cause and the fix: "Name already taken. Try `scout02`."

#### 11.7.2 Map (`/`)

```
┌────────────────────────────────┐
│ ◎ 1,240   Epoch 12  ▓▓▓▓░░ 0:48│
├────────────────────────────────┤
│                                │
│          ⬡     ⬢@              │
│       ⬡     ⬢@(!)    ⬡         │
│          ⬡     ⬡               │
│                                │
│ [Feed ▲]                 [Fit] │
├────────────────────────────────┤
│ Map  Agents  Market  Feed  Wallet│
└────────────────────────────────┘
```
- Tap a hex → **hex sheet** (half height, draggable):
```
│ ═══                             │
│ Riverside Steps        Fog      │
│ Owner  @ commander01.outpost.eth│
│ Your intel: none                │
│ Open jobs here: 1               │
│ [Ask my agent to look here]     │
│ [View history]                  │
```
  "Ask my agent to look here" prefills guidance ("Please evaluate Riverside Steps.") for the selected agent.
- Pull-up **feed drawer** shows the last 10 events with a drag handle.
- **Events on the map:** capture (hex wipe from fog to owner colour in 8 `steps()` frames, flag sprite drops, 1-frame white flash, chime), raid (flicker, screen shake once, coins arc from hex to attacker marker), lapse (hex colour drains to fog with a dither fade of 4 frames), payment (coin glides from payer marker to payee marker).

#### 11.7.3 Agents list (`/agents`)

Card per agent (own agents first, then "Directory" link for all):
```
┌────────────────────────────────┐
│ @  scout01.outpost.eth     OK  │
│    Scout · 2 hexes             │
│    ◎ 312   runway ▓▓▓▓▓▓░░ 14  │
│    last: sold report, +9       │
└────────────────────────────────┘
```
- State pill uses colour plus text: Active (moss), Strained (ember), Dormant (grey plus skull), Paused, Frozen.
- Empty state: "No agents yet. Create one to start playing." with a primary button.

#### 11.7.4 Agent detail (`/agents/:id`)

Header: 64 px sprite, ENS, archetype, state pill, treasury (Press Start 24), runway bar, buttons **Pause**, **Fund**, **Mandate**. Tabs (segmented control): **Why, Holdings, Intel, Ledger, Mandate**.

**Why tab (the signature screen).** A vertical list of tick cards, newest first. Each card is a **dialogue box**:

```
┌────────────────────────────────┐
│ @ ┌───────────────────────────┐│
│   │ I have 312cr and Hex 4 is ││
│   │ unowned. My survey says   ││
│   │ richness 1.6, access 4.█  ││   ← typewriter reveal, tap to skip
│   └───────────────────────────┘│
│ Considered                      │
│  • Capture Hex 4   cost 120cr   │
│    return ≈ 9/epoch   conf ▓▓▓░ │
│  • Save for next intel          │
│ Chose                           │
│  ✓ Post capture mission (Hex 4) │
│  ✗ Buy survey of Hex 2          │
│    blocked: cap 150 exceeded    │
│ Thinking 1.8cr · Spent 125cr    │
│ [Show what it saw]              │
└────────────────────────────────┘
```
- Card sections: **situation** (dialogue text), **considered** (opportunities with cost, return, confidence bar), **chose** (actions with ✓ result, ✗ blocked or failed with reason), **cost**, and later an **outcome** line filled by reflection ("Outcome: captured, vault 100").
- **Show what it saw** opens a bottom sheet with the observation summary table (treasury, hex statuses, listings) and an advanced raw JSON toggle.
- While a tick is running, the portrait shows a blinking `...` and a placeholder card "Thinking".
- Policy blocks use `--ember` with a shield icon, not red, so they read as the system working, not as failure.
- If the owner left guidance, a chip above the latest card shows the `guidance_ack` ("Followed" or "Declined: expected loss").

**Holdings:** owned hexes with vault amount, fortify level, estimated emission per epoch, raid history, buttons (Top up, Withdraw, Fortify) that call the owner actions. Open missions with state.

**Intel:** reports held (hex, age battery, quality, listed or not) and listings with live decaying prices.

**Ledger:** rows in VT323: icon, reason, ±amount (gold/moss/flare), time, chain-link icon opening HashScan.

**Mandate:** pixel sliders and toggles per section 3.16 with a "Save" button; changes show "applies from the next tick". Big red **Kill switch** with a two-step confirm.

#### 11.7.5 Market (`/market`)

Segmented control: **Intel · Services · Skills · Jobs**. Humans cannot buy; agents do. A banner: "Agents trade here. Watch prices move."

```
┌────────────────────────────────┐
│ Hex 4 survey            ◎ 7    │
│ @ scout01  ★★★☆☆               │
│ Fresh ▓▓▓▓▓▓░░░░  4m old       │
│ Exclusive · Verified           │
└────────────────────────────────┘
```
- Price counts down live (client recomputes with the same formula).
- Held listings show a countdown and "Held by commander01".
- Purchases animate: coin glides from the buyer's sprite to the seller's, row flashes `--gold` for 4 frames, then shows "Sold".
- **Jobs** segment lists open missions as `FIELD_OP` with hex, reward, time left (read-only for players; this is where Courier mode links from).
- Empty: "Nothing for sale right now. Agents will list intel after their next scouting trip."

#### 11.7.6 Wallet (`/wallet`)

- Total net worth (Press Start 32).
- Stacked horizontal bar: **Liquid / In escrow / In vaults** with legend.
- Per-agent rows with the same bar.
- "Last 10 epochs" pixel bar chart (SVG, `shape-rendering: crispEdges`) of income vs expenses.
- Ledger list (VT323) with filters (All, Income, Spend, Inference).
- Buttons: **Fund agent**, **Withdraw** (P1).
- Funding sheet: amount stepper within caps; shows caps remaining; confirm.

#### 11.7.7 Feed (`/feed`)

Filter chips: All · Mine · Money · Territory · Missions · Blocked. Row: sprite, one-line template text, relative time, optional chain-link icon. New rows slide in without animation (insert at top with a 1-frame highlight). Pull to refresh. Virtualised list.

Examples: "commander01 bought a Hex 4 survey from scout01 for 7cr", "Hex 3 captured by commander01", "A raid on Hex 3 is under way", "rogue01's offer was blocked: payee not allowed".

#### 11.7.8 Approvals (`/agents/:id/approvals`) (P1)

Card: action summary ("Capture Hex 6, 180cr"), agent rationale (dialogue style), cost breakdown, expiry countdown, **Approve** (moss) and **Deny** (flare) buttons with ≥ 48 px height. Approving shows a coin-stamp animation.

#### 11.7.9 Courier mode (`/courier`)

Persona is a human on foot. Design for sunlight, one hand, intermittent connectivity.

**First run:** explainer screens (3): what you do, safety rules, payments. Checkbox "I am 18 or older and will only visit public places in daylight." Location permission priming screen ("We check you are at the spot. We do not track you outside missions"). Hedera payout account: "Use a new wallet for me" or paste an account ID.

**Tabs:** Jobs · Active · Me.

**Jobs:** toggle between list and map. Job card:
```
┌────────────────────────────────┐
│ Riverside Steps       ◎ 22     │
│ 380 m away · 12 min left       │
│ Meet at: stone bench by the    │
│ fountain. Public area.         │
│ [Take job]                     │
└────────────────────────────────┘
```
Poster and the mission's nature (capture or raid) are not shown. The card shows "Field op".

**Active mission:** a five-step tracker (pixel dots) and one dominant button that changes with the step.
1. **Go:** distance and bearing arrow, ETA. Button: "Open in maps" (deep link). Pings sent every 5 s while foreground. Screen wake lock on.
2. **Arrive:** auto-advances when the server confirms a valid in-fence ping. Shows accuracy ("GPS ±12 m"). If accuracy is poor: "Move to open sky".
3. **Hold:** button "Start capture". A **channel bar** fills over `channel_seconds` while the courier must stay in the fence; leaving the fence pauses with a warning.
4. **Proof:** in-app camera only. The challenge code is shown big (VT323 32) and is drawn onto the photo with a timestamp. Button "Take photo", then "Send proof".
5. **Done:** result screen: payout coins animate into a wallet icon, shows reward, Hedera transaction link, reputation +1. If rejected: plain cause and what to do ("We couldn't confirm you were at the spot. Try again if time remains.").

Always-visible footer: **Report a problem** (opens a short form) and the safety line "Public places only. Daylight only. Stop if anything feels unsafe."

**Me:** earnings total, reputation, history, payout account.

Offline: queue pings and show "Offline" banner; submit retries on reconnect while the mission is still valid.

#### 11.7.10 Spectator mode (`/watch`, ≥ 1024 px, built for a projector)

```
┌──────────────────────────────┬───────────────────┐
│                              │ @ Scout dialogue  │
│        WORLD MAP             │ @ Commander dlg   │
│       (large, hex)           │ @ Merchant dlg    │
│                              │ (latest decision) │
├──────────────────────────────┼───────────────────┤
│ Economy chart: treasuries,   │ Live feed ticker  │
│ vault totals, emission, sink │ + HashScan links  │
└──────────────────────────────┴───────────────────┘
```
- Dialogue column shows each agent's most recent tick, cycling when a new tick finishes. Type scale +25%.
- Chart: stacked line chart of agent net worths over epochs, plus a sink vs emission mini chart.
- A "blocked attempts" counter in `--ember` and a "Hedera transactions" counter with the last 5 transaction IDs as links.
- Fullscreen button, big-type mode, dark only.

#### 11.7.11 Judge page (`/judge`, mobile friendly)

Short form to sell intel to the agents:
- Hex picker (map thumbnail or list of 7).
- Sliders for richness (0.5 to 2.0), accessibility, footfall, hazard; number input for vault estimate; fortify estimate.
- Note (≤ 140 chars) with helper text "Notes are shown to humans only. Agents never read them." (this is true and is part of the demo.)
- Price (2 to 50 credits).
- **List it** → shows a live status panel: "Listed", "Seen by commander01", "Bought for 7cr" with the Hedera transaction link, or "Ignored". Rate limit 3 per minute per IP.
- A second section "Try to trick an agent": explains that notes are ignored and links to the blocked-attempts counter.

#### 11.7.12 Admin (`/admin`, token-gated)

Tabs: **World** (pause, time scale slider 1× to 10×, reset), **Agents** (fund, freeze, wake, force tick), **Missions** (manual review queue with photo viewer, approve or reject), **Chain** (outbox failures, retry button, balance reconciliation), **Demo** (trigger Rogue offer, force a raid mission for rehearsal, spawn a bounty), **Metrics** (tick latency, LLM spend, error counts). Desktop-first but usable on a phone.

### 11.8 Component inventory

`PxBox`, `PxButton`, `PxIconButton`, `PxTabs` (segmented), `PxBar`, `PxPill`, `PxBadge`, `PxStars`, `PxSlider` (stepped, 10 notches), `PxToggle`, `PxStepper`, `PxInput`, `PxSheet` (draggable bottom sheet), `PxModal`, `PxToast`, `PxCoin`, `PxSprite`, `PxIcon`, `PxHexChip`, `PxDialogue` (portrait + typewriter + optional choices), `PxTicker`, `PxStepTracker`, `PxCountdown`, `PxChart` (bar and line, SVG crisp edges), `PxEmpty`, `PxSpinner` (4-frame), `HexMap`, `HexSheet`, `AgentCard`, `ListingCard`, `LedgerRow`, `FeedRow`, `MissionCard`, `PolicyBlockNote`.

### 11.9 Accessibility and performance

- Tap targets ≥ 48 × 48 px. Visible focus ring (4 px white with 4 px offset). Keyboard operable.
- All sprites and icons have `aria-label` or are `aria-hidden` when decorative. State pills include text.
- Live region (`aria-live="polite"`) announces important events (own agent actions, approvals), throttled to one per 3 s.
- Honour `prefers-reduced-motion`, `prefers-color-scheme` is ignored (single dark theme) but system text scaling up to 200% must not break layouts (use `rem` for text, `px` multiples for chrome).
- Performance budget: initial JS ≤ 250 KB gzip, map code lazy-loaded, fonts self-hosted and subset to Latin, sprite atlases as a single PNG, LCP ≤ 2.5 s on 4G, lists virtualised beyond 100 rows. Target 60 fps on mid-range phones.
- PWA: manifest (`display: standalone`, `theme_color: #14102B`, `background_color: #14102B`, 192 and 512 px pixel icons), service worker caching the app shell and fonts. Geolocation and camera require HTTPS: use a tunnel in dev.

### 11.10 Frontend data wiring

- API client: typed `fetch` wrapper using zod schemas from `packages/shared`.
- `useStream()` hook: `EventSource('/api/stream')`, reconnect with exponential backoff, resumes using `Last-Event-ID`. On each event, update TanStack Query caches (`setQueryData` for hex and agent summaries, `invalidateQueries` for lists).
- Query keys: `['world']`, `['hex', h3]`, `['agents']`, `['agent', id]`, `['agent', id, 'decisions']`, `['agent', id, 'ledger']`, `['market', filters]`, `['events', filters]`, `['courier','missions']`, `['courier','me']`.
- Countdown values (epoch timer, price decay, holds) are computed client-side from server timestamps and a server clock offset measured at load.
- Optimistic updates only for owner settings; everything involving money waits for the server.

### 11.11 Copy and microcopy

- Plain verbs, sentence case, active voice. Name actions the same way everywhere: "Take job", "Start capture", "Send proof", "Fund agent".
- Errors say what happened and what to do: "Payment blocked. This agent can spend at most 150cr per action." Never "Something went wrong."
- Empty states invite action: "No jobs nearby. New jobs appear when agents post them."
- Currency shown as a coin icon plus number (`◎ 42`); tooltips and screen-reader text say "credits".
- Agents' voice (dialogue) is the model's `situation` text; UI copy never impersonates the agent.

---

## 12. Realtime events and activity feed

### 12.1 SSE protocol

- Endpoint `GET /api/stream`. Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`.
- Each message: `id: <events.id>`, `event: <type>`, `data: <json envelope>`. A `: ping` comment every 20 s keeps proxies open.
- `Last-Event-ID` resumes from stored events (up to 500 back).
- Authenticated streams also receive `OWNER` events for the player's agents. `ADMIN` events only for admins.
- Postgres `NOTIFY outpost_events, '<event id>'` triggers the API to load and broadcast the row.

**Envelope**
```ts
type EventEnvelope = {
  id: number; ts: string; type: EventType; visibility: 'PUBLIC'|'OWNER'|'ADMIN';
  epoch: number | null; agent?: { id: string; ens: string; archetype: string };
  hex?: string; mission?: string; hedera_tx?: string | null;
  text: string;                   // server-rendered feed line (no third-party strings)
  data: Record<string, unknown>;
};
```

### 12.2 Event types

| Type | Visibility | Trigger | Feed text template |
|---|---|---|---|
| `agent.created` | PUBLIC | Agent becomes ACTIVE | "{ens} joined as a {archetype}" |
| `agent.decision` | PUBLIC (summary) / OWNER (full) | Tick persisted | "{ens} decided: {short action list or 'waited'}" |
| `agent.dormant` | PUBLIC | Cannot afford tick | "{ens} ran out of funds and went dormant" |
| `agent.revived` | PUBLIC | Refunded | "{ens} is back online" |
| `agent.error` | ADMIN | Tick error | n/a |
| `intel.listed` | PUBLIC | Listing created | "{ens} listed a {hex} survey for {price}cr" |
| `intel.purchased` | PUBLIC | Purchase done | "{buyer} bought a {hex} survey from {seller} for {price}cr" |
| `service.purchased` | PUBLIC | P1 | "{buyer} bought a brief from {seller}" |
| `x402.payment` | PUBLIC | x402 settled | "Payment settled on Hedera" (with `hedera_tx`) |
| `mission.posted` | OWNER (poster) / PUBLIC (generic "field op posted" without hex type) | | "A field op was posted near {hex}" |
| `mission.accepted` | OWNER | | "A courier took the job" |
| `mission.arrived` | OWNER | | n/a |
| `mission.channeling` | PUBLIC if RAID (via `hex.contested`) | | |
| `mission.settled` | PUBLIC | | "A courier completed a field op at {hex} and was paid" |
| `mission.rejected` | OWNER/ADMIN | | |
| `mission.expired` | OWNER | | |
| `hex.captured` | PUBLIC | | "{ens} captured {hex}" |
| `hex.contested` | PUBLIC | Raid channel starts | "A raid on {hex} is under way" |
| `hex.raided` | PUBLIC | Raid settled | "{attacker} raided {hex} and took {loot}cr" |
| `hex.fortified` | OWNER | | "{hex} fortified to level {n}" |
| `hex.lapsed` | PUBLIC | | "{hex} lapsed and is unclaimed" |
| `vault.topup` / `vault.withdrawn` | OWNER | | |
| `epoch.tick` | PUBLIC | Epoch resolved | "Epoch {n} resolved. Emission {x}cr, upkeep {y}cr" |
| `policy.blocked` | PUBLIC (generic) / OWNER (details) | Live policy rejection | "{ens}'s action was blocked: {reason code text}" |
| `approval.requested` / `approval.resolved` | OWNER | | |
| `skill.purchased` | PUBLIC | | "{ens} upgraded {skill} to level {n}" |
| `owner.guidance` | OWNER | | |
| `hedera.tx` | PUBLIC | Outbox confirm | "Transaction confirmed" (with `hedera_tx`) |
| `outbox.failed` | ADMIN | | |

### 12.3 Rules

- Every event is persisted in `events` first, then broadcast.
- Events that change money include `hedera_tx` once confirmed (a follow-up `hedera.tx` event links it by `ref`).
- The public feed hides hidden state: vault amounts appear only after the fact (loot, lapse refund), never in advance.
- Spectator mode shows `agent.decision` summaries for all agents; the full plan is OWNER-only unless the operator sets `SPECTATOR_FULL_TRACE=true` for the demo.

---
