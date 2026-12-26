/**
 * Which model Genie runs on.
 *
 * One environment variable decides, and nothing else in the project knows or
 * cares. That has now earned itself three times over in one evening.
 *
 * First gemini-2.5-flash turned out to be closed to new API keys: a 404.
 * Then gemini-3.5-flash answered 503, "experiencing high demand".
 * Then the Google free tier ran out at twenty requests for the whole day,
 * shared across every Gemini model, with fourteen hours until it reset.
 *
 * None of those were code faults and none were predictable. What made each one
 * survivable was that the provider is a setting rather than an import.
 */

import { anthropic } from '@ai-sdk/anthropic';
import { google } from '@ai-sdk/google';
import { groq } from '@ai-sdk/groq';
import type { LanguageModel } from 'ai';

export type ProviderName = 'anthropic' | 'google' | 'groq';

export function activeProvider(): ProviderName {
  const named = process.env.LLM_PROVIDER?.toLowerCase();
  const asked: ProviderName | null =
    named === 'anthropic' ? 'anthropic'
      : named === 'groq' ? 'groq'
        : named === 'google' ? 'google'
          : null;

  // Order of preference when nothing is named, or when what was named has no
  // key: Groq first for its daily allowance, then Anthropic, then Google.
  const withKeys = (['groq', 'anthropic', 'google'] as ProviderName[])
    .filter((provider) => process.env[KEY_ENV[provider]]);

  // A named provider wins only if it can actually be used. Adding GROQ_API_KEY
  // while an old LLM_PROVIDER="google" sat two lines above it in the same file
  // produced an hour of "I added the key, why is it still calling Gemini":
  // the setting was obeyed exactly, and obeying it was useless. A key that
  // exists beats a preference that cannot run.
  if (asked && process.env[KEY_ENV[asked]]) return asked;
  if (asked && withKeys.length > 0) {
    console.warn(
      `[model] LLM_PROVIDER="${asked}" but ${KEY_ENV[asked]} is not set. `
      + `Using ${withKeys[0]} instead.`,
    );
    return withKeys[0];
  }

  return withKeys[0] ?? asked ?? 'google';
}

/**
 * Ordered candidates, best first.
 *
 * These only help when a specific model is unavailable. They do nothing for a
 * quota that belongs to the account rather than the model, which is why the
 * caller checks for that case separately before walking this list.
 */
const FALLBACKS: Record<ProviderName, string[]> = {
  // Groq's free tier is 30 requests a minute and 1,000 a day with no card,
  // against Google's 20 a day across all models. For a project that has to
  // answer graders on demand for five weeks, that difference is the whole
  // decision.
  // llama-3.3-70b first, not gpt-oss-120b. The latter is a reasoning model:
  // it thinks before every tool call, and on a free tier capped at 8,000
  // tokens a minute those extra tokens are not just slower, they push the
  // conversation into its own rate limit and it waits. One question was
  // taking eighty seconds, almost none of it network.
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
  ],
  google: [
    'gemini-3.5-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
  ],
  anthropic: [
    'claude-haiku-5-5',
    'claude-sonnet-5-5',
  ],
};

const MODEL_ENV: Record<ProviderName, string> = {
  groq: 'GROQ_MODEL',
  google: 'GOOGLE_MODEL',
  anthropic: 'ANTHROPIC_MODEL',
};

const KEY_ENV: Record<ProviderName, string> = {
  groq: 'GROQ_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

/**
 * The models to try, in order. A model pinned in the environment goes first
 * and the rest stay as backup, so choosing one in the Vercel dashboard changes
 * the preference without removing the safety net.
 */
export function modelCandidates(): string[] {
  const provider = activeProvider();
  const pinned = process.env[MODEL_ENV[provider]];
  const list = FALLBACKS[provider];
  if (!pinned) return [...list];
  return [pinned, ...list.filter((id) => id !== pinned)];
}

export function modelFor(id: string): LanguageModel {
  switch (activeProvider()) {
    case 'anthropic': return anthropic(id);
    case 'groq': return groq(id);
    default: return google(id);
  }
}

export function chatModel(): LanguageModel {
  return modelFor(modelCandidates()[0]);
}

/** Shown in the UI and recorded in eval results, so a run is traceable. */
export function activeModelName(): string {
  return modelCandidates()[0];
}

/**
 * Checked before the first request rather than on it.
 * A missing key otherwise surfaces as a provider error mid-stream, which the
 * user sees as the assistant stopping for no reason.
 */
export function missingKeyMessage(): string | null {
  const provider = activeProvider();
  if (process.env[KEY_ENV[provider]]) return null;

  const where = {
    groq: 'console.groq.com/keys (free, no card needed)',
    google: 'aistudio.google.com/apikey',
    anthropic: 'console.anthropic.com',
  }[provider];

  return `${KEY_ENV[provider]} is not set. Get a key at ${where} and add it to .env.local.`;
}

/**
 * Has this account run out for the day, rather than this model being busy?
 *
 * The difference decides whether trying another model is worth the customer's
 * time. A 503 on one model says nothing about the next one. A daily quota is
 * counted per account across every model the provider offers, so walking the
 * list after one of these just makes somebody wait through three more refusals
 * that cannot succeed. That mistake cost two minutes and forty seconds of
 * staring at a blank page.
 */
export function isAccountOutOfQuota(error: unknown): boolean {
  const status = (error as { statusCode?: number })?.statusCode;
  const text = JSON.stringify(
    (error as { responseBody?: string })?.responseBody
    ?? (error as { message?: string })?.message
    ?? '',
  ).toLowerCase();

  return status === 429
    || text.includes('resource_exhausted')
    || text.includes('quota')
    || text.includes('rate limit')
    || text.includes('billing');
}
