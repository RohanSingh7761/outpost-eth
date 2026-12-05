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
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 300)}`);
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
      max_tokens: opts.maxTokens,
      messages: [
        { role: 'system', content: `${opts.system}\n\nReturn ONLY valid JSON matching schema: ${JSON.stringify(jsonSchema)}` },
        { role: 'user', content: opts.user },
      ],
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content ?? '{}';
  const parsed = opts.schema.parse(JSON.parse(text));

  return {
    value: parsed,
    model,
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 500,
      outputTokens: data.usage?.completion_tokens ?? 150,
    },
  };
}

export async function generateObject<T>(opts: LLMGenerateOpts<T>): Promise<LLMGenerateResult<T>> {
  const env = getEnv();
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
