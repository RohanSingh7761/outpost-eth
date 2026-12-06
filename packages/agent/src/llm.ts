import { getEnv, logger } from '@outpost/core';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

export interface LLMGenerateOpts<T> {
  model?: string;
  system: string;
  user: string;
  toolName: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  temperature: number;
}

export interface LLMGenerateResult<T> {
  value: T;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

function formatLlmError(provider: 'Gemini' | 'OpenRouter', status: number, errText: string): string {
  let detail = errText.trim();
  try {
    const parsed = JSON.parse(errText) as { error?: { message?: string }; message?: string };
    detail = parsed?.error?.message || parsed?.message || detail;
  } catch {
    // Keep raw text if not JSON
  }
  detail = detail.replace(/\s+/g, ' ').slice(0, 260);

  if (status === 401) {
    const keyName = provider === 'OpenRouter' ? 'OPENROUTER_API_KEY' : 'GEMINI_API_KEY';
    return `${provider} error (401): ${detail || 'Invalid or expired API key.'} Check ${keyName} in .env.`;
  }
  if (status === 402) {
    return `${provider} error (402): Insufficient credits or billing required. ${detail}`;
  }
  if (status === 403) {
    return `${provider} error (403): Access denied. ${detail}`;
  }
  if (status === 404) {
    return `${provider} error (404): Model not found. ${detail}`;
  }
  if (status === 429) {
    return `${provider} error (429): Rate limit or quota exceeded. ${detail}`;
  }
  if (status >= 500) {
    return `${provider} error (${status}): Service temporarily unavailable. ${detail}`;
  }
  return `${provider} error (${status}): ${detail || 'Request failed.'}`;
}

async function callGemini<T>(opts: LLMGenerateOpts<T>, apiKey: string, model: string): Promise<LLMGenerateResult<T>> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const jsonSchema = zodToJsonSchema(opts.schema, { $refStrategy: 'none' }) as Record<string, unknown>;
  delete jsonSchema.$schema;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: 'user', parts: [{ text: opts.user }] }],
      generationConfig: {
        temperature: opts.temperature,
        maxOutputTokens: Math.max(2048, opts.maxTokens * 2),
        thinkingConfig: { thinkingBudget: 0 },
        responseMimeType: 'application/json',
        responseJsonSchema: jsonSchema,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(formatLlmError('Gemini', res.status, errText));
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  const parsed = opts.schema.parse(JSON.parse(text));

  return {
    value: parsed,
    model,
    usage: {
      inputTokens: data.usageMetadata?.promptTokenCount ?? 500,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 150,
    },
  };
}

async function callOpenRouter<T>(opts: LLMGenerateOpts<T>, apiKey: string, model: string): Promise<LLMGenerateResult<T>> {
  const jsonSchema = zodToJsonSchema(opts.schema, { $refStrategy: 'none' }) as Record<string, unknown>;
  delete jsonSchema.$schema;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: opts.temperature,
      max_tokens: Math.max(2048, opts.maxTokens * 2),
      messages: [
        { role: 'system', content: `${opts.system}\n\nReturn ONLY valid JSON matching schema: ${JSON.stringify(jsonSchema)}` },
        { role: 'user', content: opts.user },
      ],
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(formatLlmError('OpenRouter', res.status, errText));
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const rawText = data.choices?.[0]?.message?.content ?? '{}';
  const cleanedText = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = opts.schema.parse(JSON.parse(cleanedText || '{}'));

  return {
    value: parsed,
    model,
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 500,
      outputTokens: data.usage?.completion_tokens ?? 150,
    },
  };
}

function callDemoLlm<T>(opts: LLMGenerateOpts<T>): LLMGenerateResult<T> {
  if (opts.toolName === 'submit_reflection') {
    const parsed = opts.schema.parse({
      outcome_note: 'Completed tactical evaluation and executed action.',
      lessons: ['Prioritize verified intel before committing capture capital.'],
      memory_importance: 2,
    });
    return { value: parsed, model: 'demo-local', usage: { inputTokens: 0, outputTokens: 0 } };
  }

  // Parse <observation> JSON from user prompt
  const match = opts.user.match(/<observation>([\s\S]*?)<\/observation>/);
  let obs: any = {};
  if (match?.[1]) {
    try {
      obs = JSON.parse(match[1]);
    } catch {
      obs = {};
    }
  }

  const archetype = String(obs?.self?.archetype ?? 'SCOUT');
  const credits = Number(obs?.self?.credits_available ?? obs?.self?.credits ?? 200);
  const market = Array.isArray(obs?.market) ? obs.market : [];
  const myReports = Array.isArray(obs?.my_reports) ? obs.my_reports : [];
  const hexes = Array.isArray(obs?.hexes) ? obs.hexes : [];
  const myMissions = Array.isArray(obs?.my_missions) ? obs.my_missions : [];

  const actions: Array<{ tool: string; args: Record<string, unknown> }> = [];
  let situation = `${archetype} surveying the sector with ${credits.toFixed(0)}cr available.`;
  let rationale = 'Maintaining operational readiness.';
  const opportunities: Array<{
    id: string;
    description: string;
    est_cost: number;
    est_return: number;
    confidence: number;
  }> = [];

  if (archetype === 'COMMANDER') {
    const affordableListing = market.find(
      (m: any) => !m.held && m.seller !== obs?.self?.ens && Number(m.price_now) <= credits,
    );
    const unclaimedHex = hexes.find(
      (h: any) =>
        h.status === 'UNCLAIMED' &&
        !myMissions.some((m: any) => m.hex === h.id && ['OPEN', 'ACCEPTED', 'ARRIVED', 'CHANNELING'].includes(m.state)),
    );
    const unfortifiedMine = hexes.find((h: any) => h.mine && (h.my_fortify ?? 0) < 1);

    if (affordableListing) {
      const price = Number(affordableListing.price_now);
      actions.push({
        tool: 'buy_intel',
        args: { listing_id: String(affordableListing.listing_id), max_price: Math.ceil(price + 2) },
      });
      opportunities.push({
        id: 'opp-buy',
        description: `Acquire survey intel from ${affordableListing.seller ?? 'scout'}`,
        est_cost: price,
        est_return: price * 2,
        confidence: 0.85,
      });
      situation = `Found ${affordableListing.kind ?? 'SURVEY'} intel on market for ${price.toFixed(1)}cr.`;
      rationale = `Buying intel via x402 before committing capital to a hex capture.`;
    } else if (unclaimedHex && credits >= 125) {
      const hexId = String(unclaimedHex.id ?? '');
      actions.push({
        tool: 'post_mission',
        args: { kind: 'CAPTURE', hex_id: hexId, reward: 15, ttl_minutes: 30, deposit: 100 },
      });
      opportunities.push({
        id: 'opp-cap',
        description: `Capture unclaimed sector ${hexId.slice(-6)}`,
        est_cost: 120,
        est_return: 180,
        confidence: 0.8,
      });
      situation = `Sector ${hexId.slice(-6)} is unclaimed and ready for capture.`;
      rationale = `Posting a CAPTURE mission with 100cr vault deposit to claim territory.`;
    } else if (unfortifiedMine && credits >= 35) {
      const hexId = String(unfortifiedMine.id ?? '');
      actions.push({
        tool: 'fortify',
        args: { hex_id: hexId, level: 1 },
      });
      rationale = `Fortifying owned sector ${hexId.slice(-6)} to protect vault emissions.`;
    } else {
      actions.push({
        tool: 'write_memory',
        args: { note: `Holding ${credits.toFixed(0)}cr; monitoring active missions and market.`, importance: 2 },
      });
      rationale = 'Monitoring active ops and awaiting courier settlement.';
    }
  } else if (archetype === 'SCOUT') {
    const unlistedReport = myReports.find((r: any) => !r.listed);
    const targetHex = hexes.find(
      (h: any) =>
        !h.best_intel &&
        !myMissions.some((m: any) => m.hex === h.id && ['OPEN', 'ACCEPTED', 'ARRIVED', 'CHANNELING'].includes(m.state)),
    );

    if (unlistedReport) {
      const price = Math.max(4, Math.min(15, Number(unlistedReport.suggested_price ?? 8)));
      const repHex = String(unlistedReport.hex ?? '');
      actions.push({
        tool: 'publish_intel_listing',
        args: { report_id: String(unlistedReport.id), price, exclusive: false },
      });
      opportunities.push({
        id: 'opp-list',
        description: `List survey for ${repHex.slice(-6)} at ${price}cr`,
        est_cost: 0,
        est_return: price,
        confidence: 0.9,
      });
      situation = `Unlisted survey ready for sector ${repHex.slice(-6)}.`;
      rationale = `Publishing intel on the x402 market for Commanders to purchase.`;
    } else if (targetHex && credits >= 15 && myMissions.length < 2) {
      const hexId = String(targetHex.id ?? '');
      actions.push({
        tool: 'post_mission',
        args: { kind: 'OBSERVE', hex_id: hexId, reward: 8, ttl_minutes: 30 },
      });
      opportunities.push({
        id: 'opp-obs',
        description: `Dispatch courier recon to ${hexId.slice(-6)}`,
        est_cost: 8,
        est_return: 14,
        confidence: 0.78,
      });
      situation = `Sector ${hexId.slice(-6)} lacks fresh survey intel.`;
      rationale = `Posting an OBSERVE mission to gather verified courier data for resale.`;
    } else {
      actions.push({
        tool: 'write_memory',
        args: { note: `Recon sweep complete; ${myReports.length} reports tracked.`, importance: 2 },
      });
      rationale = 'Awaiting courier recon completion or market demand.';
    }
  } else {
    const unlistedReport = myReports.find((r: any) => !r.listed);
    if (unlistedReport) {
      actions.push({
        tool: 'publish_intel_listing',
        args: { report_id: String(unlistedReport.id), price: 9, exclusive: false },
      });
      rationale = 'Listing merchant intel on x402 market.';
    } else {
      actions.push({
        tool: 'write_memory',
        args: { note: `Watching market spreads with ${credits.toFixed(0)}cr.`, importance: 2 },
      });
      rationale = 'Scanning market for arbitrage opportunities.';
    }
  }

  const parsed = opts.schema.parse({
    situation: situation.slice(0, 400),
    opportunities: opportunities.slice(0, 5),
    decision: {
      rationale: rationale.slice(0, 500),
      actions: actions.slice(0, 3),
    },
    next_wake_s: 35,
  });

  return {
    value: parsed,
    model: 'demo-local',
    usage: { inputTokens: 0, outputTokens: 0 },
  };
}

export async function generateObject<T>(opts: LLMGenerateOpts<T>): Promise<LLMGenerateResult<T>> {
  const env = getEnv();
  if (env.llmProvider === 'demo') {
    return callDemoLlm(opts);
  }
  const useOpenRouter = env.llmProvider === 'openrouter' && Boolean(env.openrouterApiKey);

  const runOnce = async (extraError?: string) => {
    const userPrompt = extraError ? `${opts.user}\n\nPrevious output failed validation: ${extraError}. Fix and return valid JSON.` : opts.user;
    const callOpts = { ...opts, user: userPrompt };
    if (useOpenRouter) {
      return callOpenRouter(callOpts, env.openrouterApiKey, opts.model ?? env.openrouterModel);
    }
    if (!env.geminiApiKey) {
      throw new Error('GEMINI_API_KEY / GEMINI_KEY is not configured');
    }
    return callGemini(callOpts, env.geminiApiKey, opts.model ?? env.geminiModel);
  };

  try {
    return await runOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // If Gemini is overloaded (503/429) and OpenRouter is configured, fail over immediately
    if (!useOpenRouter && env.openrouterApiKey && (msg.includes('503') || msg.includes('429') || msg.includes('UNAVAILABLE'))) {
      logger.warn({ err: msg }, 'Gemini unavailable, failing over to OpenRouter');
      return await callOpenRouter(opts, env.openrouterApiKey, opts.model ?? env.openrouterModel);
    }
    logger.warn({ err: msg }, 'LLM generateObject failed, retrying once');
    return await runOnce(msg);
  }
}
