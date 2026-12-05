import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import {
  cancelMission,
  checkPolicy,
  computeRunway,
  emitEvent,
  enqueueOutbox,
  getEnv,
  getListingQuote,
  getPool,
  listIntel,
  logger,
  makeAgentPayer,
  postMission,
  recordLedgerEntries,
  withTransaction,
} from '@outpost/core';
import {
  cr,
  ECON,
  PlanSchema,
  ReflectionSchema,
  type ActionIntent,
  type Plan,
  type Reflection,
  type TickTrigger,
} from '@outpost/shared';
import { generateObject } from './llm.js';
import { buildObservation, type Observation } from './observe.js';
import { buildSystemPrompt } from './prompts.js';

export interface VettedAction {
  intent: ActionIntent;
  spendTinybars: bigint;
}

export interface ActionResult {
  tool: string;
  ok: boolean;
  summary: string;
  error?: string;
  spendCredits: number;
}

const TickAnnotation = Annotation.Root({
  tickId: Annotation<string>(),
  seq: Annotation<number>(),
  agentId: Annotation<string>(),
  trigger: Annotation<TickTrigger>(),
  wakeReason: Annotation<string | undefined>(),
  dormant: Annotation<boolean>(),
  mode: Annotation<'NORMAL' | 'ECONOMY'>(),
  observation: Annotation<Observation | undefined>(),
  plan: Annotation<Plan | undefined>(),
  vetted: Annotation<VettedAction[]>(),
  blocked: Annotation<Array<{ tool: string; reasons: string[] }>>(),
  results: Annotation<ActionResult[]>(),
  reflection: Annotation<Reflection | undefined>(),
  model: Annotation<string | undefined>(),
  tokensIn: Annotation<number>(),
  tokensOut: Annotation<number>(),
  errors: Annotation<string[]>(),
});

type TickGraphState = typeof TickAnnotation.State;

async function budgetGateNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const runway = await computeRunway(state.agentId);
  if (runway.available < runway.expectedTickCost) {
    await getPool().query(`UPDATE agents SET state = 'DORMANT' WHERE id = $1`, [state.agentId]);
    await emitEvent({ type: 'agent.dormant', visibility: 'PUBLIC', agentId: state.agentId });
    return { dormant: true };
  }
  const mode = runway.runwayTicks < 5 ? 'ECONOMY' : 'NORMAL';
  return { dormant: false, mode };
}

async function observeNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const observation = await buildObservation(state.agentId);
  return { observation };
}

async function planNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const obs = state.observation!;
  const system = buildSystemPrompt({
    ens: obs.self.ens,
    archetype: obs.self.archetype,
    label: obs.self.label,
    estTickCost: obs.self.avg_tick_cost,
    maxSpendPerAction: obs.self.mandate.max_spend_per_action,
    epochSpendCap: obs.self.epoch_spend_cap,
    survivalReserve: obs.self.mandate.survival_reserve,
    allowedActions: obs.self.mandate.allowed_actions,
    risk: obs.self.strategy.risk_tolerance,
    horizon: obs.self.strategy.time_horizon_epochs,
    objective: obs.self.strategy.objective,
    economyMode: state.mode === 'ECONOMY',
  });

  const user = `Observation JSON:\n<observation>${JSON.stringify(obs)}</observation>${
    state.wakeReason ? `\nYou were woken because: ${state.wakeReason}` : ''
  }`;

  const temperature = obs.self.label.startsWith('drifter') ? 0.7 : 0.4;
  const res = await generateObject<Plan>({
    system,
    user,
    toolName: 'submit_plan',
    schema: PlanSchema as any,
    maxTokens: 900,
    temperature,
  });

  return {
    plan: res.value,
    model: res.model,
    tokensIn: state.tokensIn + res.usage.inputTokens,
    tokensOut: state.tokensOut + res.usage.outputTokens,
  };
}

async function guardNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const actions = state.plan?.decision.actions ?? [];
  const vetted: VettedAction[] = [];
  const blocked: Array<{ tool: string; reasons: string[] }> = [];
  let projectedSpend = 0n;

  for (const intent of actions) {
    const check = await checkPolicy(state.agentId, intent, {
      priorSpendTinybars: projectedSpend,
      emitOnBlock: false,
    });
    if (check.ok && !check.requiresApproval) {
      vetted.push({ intent, spendTinybars: check.spendTinybars });
      projectedSpend += check.spendTinybars;
    } else if (check.requiresApproval) {
      await getPool().query(
        `INSERT INTO approvals (agent_id, action, amount, state) VALUES ($1, $2::jsonb, $3, 'PENDING')`,
        [state.agentId, JSON.stringify(intent), check.spendTinybars.toString()],
      );
      await emitEvent({
        type: 'approval.requested',
        visibility: 'OWNER',
        agentId: state.agentId,
        payload: { tool: intent.tool, amount: check.spendTinybars.toString() },
      });
      blocked.push({ tool: intent.tool, reasons: ['REQUIRES_OWNER_APPROVAL'] });
    } else {
      blocked.push({ tool: intent.tool, reasons: check.reasons });
    }
  }

  return { vetted, blocked };
}

async function executeNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const env = getEnv();
  const results: ActionResult[] = [];

  for (const { intent } of state.vetted) {
    const liveCheck = await checkPolicy(state.agentId, intent, { emitOnBlock: true });
    if (!liveCheck.ok) {
      results.push({
        tool: intent.tool,
        ok: false,
        summary: `Blocked: ${liveCheck.reasons.join(', ')}`,
        error: liveCheck.reasons.join(', '),
        spendCredits: 0,
      });
      continue;
    }

    try {
      if (intent.tool === 'post_mission') {
        const res = await postMission({
          posterAgentId: state.agentId,
          kind: intent.args.kind,
          h3: intent.args.hex_id,
          rewardCredits: intent.args.reward,
          ttlMinutes: intent.args.ttl_minutes,
          depositCredits: intent.args.deposit,
        });
        results.push({
          tool: intent.tool,
          ok: true,
          summary: `Posted ${intent.args.kind} on ${intent.args.hex_id} (${res.missionId.slice(0, 8)})`,
          spendCredits: Number(liveCheck.spendTinybars) / 1e6,
        });
      } else if (intent.tool === 'cancel_mission') {
        await cancelMission(state.agentId, intent.args.mission_id);
        results.push({ tool: intent.tool, ok: true, summary: `Cancelled mission ${intent.args.mission_id}`, spendCredits: 0 });
      } else if (intent.tool === 'publish_intel_listing') {
        const res = await listIntel({
          sellerAgentId: state.agentId,
          reportId: intent.args.report_id,
          priceCredits: intent.args.price,
          exclusive: intent.args.exclusive,
        });
        results.push({
          tool: intent.tool,
          ok: true,
          summary: `Listed intel ${res.listingId.slice(0, 8)} at ${intent.args.price}cr`,
          spendCredits: 0,
        });
      } else if (intent.tool === 'buy_intel') {
        const quote = await getListingQuote(intent.args.listing_id);
        if (!quote) throw new Error('Listing not found');
        const cap = cr(intent.args.max_price);
        const { fetchWithPayment } = await makeAgentPayer(state.agentId, cap);
        const resp = await fetchWithPayment(
          `${env.internalApiUrl}/api/x402/intel/${intent.args.listing_id}/buy`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Outpost-Agent': state.agentId,
            },
          },
        );
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(`x402 buy failed (${resp.status}): ${errBody.slice(0, 120)}`);
        }
        results.push({
          tool: intent.tool,
          ok: true,
          summary: `Bought intel ${intent.args.listing_id.slice(0, 8)} via x402`,
          spendCredits: Number(quote.effectivePrice) / 1e6,
        });
      } else if (intent.tool === 'write_memory') {
        await getPool().query(
          `INSERT INTO agent_memory (agent_id, kind, content, importance, tick_seq) VALUES ($1, 'FACT', $2, $3, $4)`,
          [state.agentId, intent.args.note, intent.args.importance, state.seq],
        );
        results.push({ tool: intent.tool, ok: true, summary: 'Saved memory note', spendCredits: 0 });
      } else if (intent.tool === 'set_objective') {
        await getPool().query(
          `UPDATE agents SET strategy = jsonb_set(strategy, '{objective}', to_jsonb($2::text)) WHERE id = $1`,
          [state.agentId, intent.args.objective],
        );
        results.push({ tool: intent.tool, ok: true, summary: 'Updated objective', spendCredits: 0 });
      } else {
        results.push({ tool: intent.tool, ok: false, summary: `Tool ${intent.tool} not yet wired`, spendCredits: 0 });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ tool: intent.tool, ok: false, summary: `Failed: ${msg}`, error: msg, spendCredits: 0 });
    }
  }

  return { results };
}

async function reflectNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const shouldReflect = state.mode === 'NORMAL' && (state.results.length > 0 || state.seq % 5 === 0);
  if (!shouldReflect) return {};

  const res = await generateObject({
    system: 'You review your last decision. Compare expected and actual outcomes, note at most two lessons. Be concrete and brief.',
    user: JSON.stringify({
      situation: state.plan?.situation,
      actions: state.plan?.decision.actions,
      results: state.results,
    }),
    toolName: 'submit_reflection',
    schema: ReflectionSchema,
    maxTokens: 300,
    temperature: 0.3,
  });

  for (const lesson of res.value.lessons) {
    await getPool().query(
      `INSERT INTO agent_memory (agent_id, kind, content, importance, tick_seq) VALUES ($1, 'LESSON', $2, $3, $4)`,
      [state.agentId, lesson, res.value.memory_importance, state.seq],
    );
  }

  return {
    reflection: res.value,
    tokensIn: state.tokensIn + res.usage.inputTokens,
    tokensOut: state.tokensOut + res.usage.outputTokens,
  };
}

async function persistNode(state: TickGraphState): Promise<Partial<TickGraphState>> {
  const creditsCost =
    (state.tokensIn / 1000) * ECON.INFERENCE_CREDITS_PER_1K_IN +
    (state.tokensOut / 1000) * ECON.INFERENCE_CREDITS_PER_1K_OUT;
  const rawCost = cr(creditsCost);
  const inferenceCost = state.dormant ? 0n : rawCost > ECON.MIN_TICK_COST ? rawCost : ECON.MIN_TICK_COST;

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO agent_ticks (id, agent_id, seq, trigger, started_at, finished_at, status, model, tokens_in, tokens_out, inference_cost, observation, plan, results, reflection)
       VALUES ($1, $2, $3, $4, now(), now(), $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb)`,
      [
        state.tickId,
        state.agentId,
        state.seq,
        state.trigger,
        state.dormant ? 'SKIPPED_DORMANT' : 'OK',
        state.model ?? null,
        state.tokensIn,
        state.tokensOut,
        inferenceCost.toString(),
        JSON.stringify(state.observation ?? null),
        JSON.stringify(state.plan ?? null),
        JSON.stringify({ executed: state.results, blocked: state.blocked }),
        JSON.stringify(state.reflection ?? null),
      ],
    );

    if (inferenceCost > 0n) {
      await recordLedgerEntries(
        [
          { account: `AGENT:${state.agentId}`, delta: -inferenceCost, reason: 'INFERENCE', refType: 'tick', refId: state.tickId },
          { account: 'SINK', delta: inferenceCost, reason: 'INFERENCE', refType: 'tick', refId: state.tickId },
        ],
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `inference:${state.tickId}`,
          payload: {
            fromAgentId: state.agentId,
            toPool: 'SINK',
            tinybars: inferenceCost.toString(),
            memo: `OP:INF:${state.tickId.slice(0, 8)}`,
          },
        },
        client,
      );
    }

    if (!state.dormant) {
      const nextS = state.plan?.next_wake_s ?? 60;
      const jitter = Math.floor(Math.random() * 11) - 5;
      await client.query(
        `UPDATE agents SET next_tick_at = now() + ($2 || ' seconds')::interval, tick_lock_until = NULL, wake_reason = NULL WHERE id = $1`,
        [state.agentId, String(Math.max(15, nextS + jitter))],
      );

      const actionNames = state.results.map((r) => r.tool).join(', ') || 'waited';
      await emitEvent(
        {
          type: 'agent.decision',
          visibility: 'PUBLIC',
          agentId: state.agentId,
          payload: { tickId: state.tickId, seq: state.seq, summary: actionNames },
        },
        client,
      );
    }
  });

  return {};
}

const graphBuilder = new StateGraph(TickAnnotation)
  .addNode('budgetGate', budgetGateNode)
  .addNode('observe', observeNode)
  .addNode('doPlan', planNode)
  .addNode('guard', guardNode)
  .addNode('execute', executeNode)
  .addNode('reflect', reflectNode)
  .addNode('persist', persistNode)
  .addEdge(START, 'budgetGate')
  .addConditionalEdges('budgetGate', (s) => (s.dormant ? 'persist' : 'observe'))
  .addEdge('observe', 'doPlan')
  .addEdge('doPlan', 'guard')
  .addEdge('guard', 'execute')
  .addEdge('execute', 'reflect')
  .addEdge('reflect', 'persist')
  .addEdge('persist', END);

const compiledGraph = graphBuilder.compile();

export async function runAgentTick(agentId: string, trigger: TickTrigger = 'SCHEDULE', wakeReason?: string) {
  const pool = getPool();
  const seqRes = await pool.query<{ max_seq: number | null }>('SELECT MAX(seq) AS max_seq FROM agent_ticks WHERE agent_id = $1', [
    agentId,
  ]);
  const seq = (seqRes.rows[0]?.max_seq ?? 0) + 1;
  const tickId = crypto.randomUUID();

  try {
    const out = await compiledGraph.invoke({
      tickId,
      seq,
      agentId,
      trigger,
      wakeReason,
      dormant: false,
      mode: 'NORMAL',
      vetted: [],
      blocked: [],
      results: [],
      tokensIn: 0,
      tokensOut: 0,
      errors: [],
    });
    return out;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ agentId, tickId, err: msg }, 'Agent tick failed');
    await pool.query(
      `INSERT INTO agent_ticks (id, agent_id, seq, trigger, started_at, finished_at, status, error)
       VALUES ($1, $2, $3, $4, now(), now(), 'ERROR', $5)`,
      [tickId, agentId, seq, trigger, msg.slice(0, 500)],
    );
    await pool.query(
      `UPDATE agents SET next_tick_at = now() + interval '120 seconds', tick_lock_until = NULL WHERE id = $1`,
      [agentId],
    );
    await emitEvent({ type: 'agent.error', visibility: 'ADMIN', agentId, payload: { tickId, error: msg } });
    throw err;
  }
}
