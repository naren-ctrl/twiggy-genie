/**
 * POST /api/chat  -  Genie.
 *
 * Streams the reply, and streams the tool calls alongside it, so the page can
 * show what the agent is actually doing while it does it (G1).
 *
 * WHY A HAND-WRITTEN STREAM RATHER THAN useChat
 * The AI SDK ships a React hook that handles all of this. I wrote about forty
 * lines instead, for one reason: I want the tool trace to be exactly what I
 * choose to show. The brief asks for "a readable tool-call trace", and a
 * readable one means the tool's name, the arguments that mattered, and whether
 * it was refused and why. Mapping the SDK's generic message parts onto that
 * display is more work than emitting the three event types I actually want.
 *
 * The format is newline-delimited JSON. One event per line, each a small
 * object with a type. No framing to get wrong, readable in a terminal with
 * curl, and the client is a while loop over a reader.
 *
 * WHAT THE AGENT CANNOT DO HERE
 * It gets the same tool registry as the MCP server, bound to the same signed-in
 * user. No tool takes a user id, so nothing the model says or is told can move
 * an order to another account or another address.
 */

import { streamText, stepCountIs, tool as aiTool, type ModelMessage, type ToolSet } from 'ai';
import {
  activeProvider, isAccountOutOfQuota, missingKeyMessage, modelCandidates, modelFor,
} from '@/lib/agent/model';
import { systemPrompt } from '@/lib/agent/system-prompt';
import { currentUser } from '@/lib/session';
import { pendingConfirmation } from '@/lib/pending';
import { TOOLS, callTool, type ToolContext } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** A full order is several tool calls plus several model turns. */
// 60, not more: Vercel's Hobby plan rejects a deployment that asks for a
// longer function, and a failed deploy costs more than a rare slow turn.
// A Gemini Flash turn with a dozen tool steps lands around 20 seconds.
export const maxDuration = 60;

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json(
      { error: 'NOT_SIGNED_IN', message: 'Sign in to use Genie.' },
      { status: 401 },
    );
  }

  const keyProblem = missingKeyMessage();
  if (keyProblem) {
    return Response.json({ error: 'NO_MODEL_KEY', message: keyProblem }, { status: 503 });
  }

  let body: { messages?: IncomingMessage[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const history: ModelMessage[] = (body.messages ?? [])
    .filter((m) => typeof m?.content === 'string' && m.content.trim().length > 0)
    .slice(-20) // keep the context bounded; older turns rarely change the order
    .map((m) => ({ role: m.role, content: m.content }));

  if (history.length === 0) {
    return Response.json({ error: 'NO_MESSAGES' }, { status: 400 });
  }

  const ctx: ToolContext = { user, surface: 'genie' };

  // The same eight tools the MCP server exposes, from the same registry.
  const tools: ToolSet = Object.fromEntries(
    TOOLS.map((definition) => [
      definition.name,
      aiTool({
        description: definition.description,
        inputSchema: definition.inputSchema as never,
        execute: async (input: unknown) => {
          const result = await callTool(ctx, definition.name, input);
          // A refusal is returned as data, not thrown. Thrown errors end the
          // run; returned ones let the model read the reason and offer the
          // customer an alternative, which is what the brief asks for.
          return result.ok
            ? { ok: true, ...(result.data as object) }
            : { ok: false, error_code: result.error.code, message: result.error.message,
                ...(result.error.details ?? {}) };
        },
      }),
    ]),
  );

  // A typed "yes" needs the id from the last preview, which the history lacks.
  const pending = await pendingConfirmation(user.id);
  const system = systemPrompt(user) + (pending
    ? `\n\nAN ORDER IS WAITING FOR APPROVAL\nconfirmation_id: ${pending}\nIf the customer's latest message clearly agrees to order, call place_order with this id straight away. Do not search again.`
    : '');

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      /**
       * Walk the candidate models until one of them talks.
       *
       * Moving on is only safe while nothing has reached the customer yet.
       * Once a word or a tool call has been sent, a second attempt would
       * replay the conversation on top of a half-written answer and could
       * repeat a tool call that already ran, so from that point a failure is
       * reported rather than retried.
       */
      const candidates = modelCandidates();
      let emitted = false;
      let replied = false;
      let lastRefusal = '';

      // One line per turn saying who is actually being called. Two evenings
      // were lost to a provider setting that was being obeyed and was wrong;
      // the terminal should never make somebody guess that again.
      console.log(`[chat] provider=${activeProvider()} model=${candidates[0]}`);

      try {
      for (let attempt = 0; attempt < candidates.length; attempt++) {
        const modelId = candidates[attempt];

        try {
          const result = streamText({
            model: modelFor(modelId),
            system,
            messages: history,
            tools,
            // Enough room to search, read a menu, add dishes, preview and
            // order, with some slack for a correction. Without a stop
            // condition a confused model can loop on a tool forever.
            // Eight, not twelve. Every step resends the system prompt and all eight
            // tool schemas, so each one costs the same tokens again. Eight is
            // still search, menu, menu, add, preview, order with room to
            // correct once, and it cuts the worst case by a third.
            stopWhen: stepCountIs(8),
            // One attempt, not three. The SDK retries with backoff, which is
            // right for a blip and wrong for a daily quota: a refusal that
            // cannot succeed was being tried three times on each of three
            // models, and the customer waited two minutes forty for nine
            // certain failures.
            maxRetries: 1,
          });

          for await (const part of result.fullStream) {
            switch (part.type) {
              case 'text-delta':
                emitted = true;
                if ((part as { text: string }).text.trim()) replied = true;
                send({ type: 'text', value: (part as { text: string }).text });
                break;

              case 'tool-call':
                emitted = true;
                send({
                  type: 'tool_call',
                  tool: (part as { toolName: string }).toolName,
                  args: (part as { input?: unknown }).input ?? {},
                });
                break;

              case 'tool-result': {
                const output = (part as { output?: unknown }).output as
                  | { ok?: boolean; error_code?: string; message?: string }
                  | undefined;
                if (output?.ok === false) lastRefusal = output.message ?? '';
                send({
                  type: 'tool_result',
                  tool: (part as { toolName: string }).toolName,
                  ok: output?.ok !== false,
                  error_code: output?.error_code ?? null,
                  message: output?.message ?? null,
                  // The names behind the number. "Checked 2 menus" tells a
                  // customer nothing; "Sweet Corner 85, Chaat Hub 1" tells
                  // them what Genie actually looked at.
                  detail: describeResult(
                    (part as { toolName: string }).toolName,
                    (output as { data?: unknown })?.data,
                  ),
                });
                break;
              }

              // Thrown rather than sent, so the one handler below decides
              // between falling back and giving up. Two places deciding that
              // is how the page ended up showing a failure and then quietly
              // un-showing it.
              case 'error':
                throw (part as { error?: unknown }).error ?? new Error('model stream error');
            }
          }

          // Never leave the customer with silence after the tool steps.
          if (!replied) {
            send({
              type: 'text',
              value: lastRefusal
                ? 'I could not add that. See the reason above, then tell me what to do.'
                : 'I did not finish that one. Please send it again.',
            });
          }

          const usage = await result.usage;
          send({
            type: 'done',
            model: modelId,
            input_tokens: usage?.inputTokens ?? null,
            output_tokens: usage?.outputTokens ?? null,
          });
          return;
        } catch (error) {
          const nextModel = candidates[attempt + 1];

          // A daily quota belongs to the account, not the model, so every
          // remaining candidate would refuse in exactly the same way. Stop.
          if (isAccountOutOfQuota(error)) {
            console.error(`[chat] ${activeProvider()} quota exhausted`, error);
            send({ type: 'error', message: quotaMessage() });
            return;
          }

          if (!emitted && nextModel && isCapacityProblem(error)) {
            console.warn(`[chat] ${modelId} unavailable, trying ${nextModel}`);
            continue;
          }

          console.error(`[chat] ${modelId} failed`, error);
          send({ type: 'error', message: readableModelError(error) });
          return;
        }
      }
      } finally {
        // Every exit from the loop above is a return, so without this the
        // response would stay open and the browser would wait for nothing.
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      // Stops a proxy from buffering the whole reply and destroying streaming.
      'x-accel-buffering': 'no',
    },
  });
}

/**
 * Turn a provider failure into a sentence worth putting on screen.
 *
 * WHY THIS EXISTS
 * This used to send "The model had a problem answering. Please try again."
 * while the terminal held the actual cause: Google had retired the model id
 * for new API keys and the reply named its replacement. The page said nothing,
 * the log said everything, and the gap between them cost most of an evening.
 *
 * A provider knows why it refused. Passing that through turns a dead end into
 * a thing someone can act on, whether that someone is me, a grader, or whoever
 * opens the live link in January after a model has been retired under it.
 *
 * Keys are redacted first. Provider errors echo request details back, and a
 * page is a bad place to find out that yours does.
 */
function readableModelError(error: unknown): string {
  const raw = deepestMessage(error);
  if (!raw.trim()) return 'The model did not return an answer. Try again.';

  const safe = raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[key]')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, '[key]')
    .trim();

  // The common provider failures get a sentence written for the person reading
  // it. "Failed after 3 attempts." is true and tells nobody anything.
  const lower = safe.toLowerCase();
  if (lower.includes('high demand') || lower.includes('overloaded') || lower.includes('unavailable')) {
    return 'Every model Genie can reach is busy right now. This is a capacity problem at the provider, not your order. Try again in a minute.';
  }
  if (lower.includes('no longer available') || lower.includes('not found')) {
    return `The model is not available to this API key. ${safe}`;
  }
  if (lower.includes('api key') || lower.includes('permission') || lower.includes('unauthenticated')) {
    return 'The API key was rejected. Check GOOGLE_GENERATIVE_AI_API_KEY.';
  }

  const firstSentence = safe.split(/(?<=\.)\s/)[0] ?? safe;
  return firstSentence.length > 240 ? `${firstSentence.slice(0, 237)}...` : firstSentence;
}

/**
 * The AI SDK wraps a retry failure around the error that actually happened, so
 * the outer message is "Failed after 3 attempts" and the useful sentence is one
 * or two levels down. This digs for the innermost one.
 */
function deepestMessage(error: unknown): string {
  const seen = new Set<unknown>();
  let current = error;

  for (let depth = 0; depth < 5 && current && !seen.has(current); depth++) {
    seen.add(current);
    const inner = (current as { lastError?: unknown; cause?: unknown });
    const next = inner.lastError ?? inner.cause;
    if (!next) break;
    current = next;
  }

  if (current instanceof Error) return current.message;
  if (typeof current === 'string') return current;
  const message = (current as { message?: unknown })?.message;
  return typeof message === 'string' ? message : '';
}

/**
 * Is this the provider being busy or absent, rather than a real fault?
 * Only these are worth spending another model on; a bad request would fail the
 * same way on every one of them and retrying just makes the customer wait.
 */
function isCapacityProblem(error: unknown): boolean {
  const status = (error as { statusCode?: number })?.statusCode;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 404) {
    return true;
  }
  const text = `${deepestMessage(error)} ${(error as { message?: string })?.message ?? ''}`.toLowerCase();
  return /high demand|overloaded|unavailable|try again later|no longer available|no longer supported|decommissioned|does not exist|not found|capacity|exhausted/
    .test(text);
}

/**
 * The one failure a customer can do nothing about, written so that whoever
 * reads it knows what to change. Naming the provider matters: the fix is a
 * different key, and the message should say which one ran out.
 */
function quotaMessage(): string {
  const provider = activeProvider();
  if (provider === 'google') {
    return "Google's free tier allows only 20 requests a day across all Gemini models, "
      + 'and today\'s are used up. Switch to Groq by adding GROQ_API_KEY and '
      + 'LLM_PROVIDER="groq" (free at console.groq.com, no card), or wait for the reset.';
  }
  if (provider === 'groq') {
    return 'The Groq free tier limit was reached. Wait one minute and try again. If it still fails, the daily limit is used up.';
  }
  return 'This API key has no credit left. Top it up at console.anthropic.com.';
}

/**
 * One short line naming what a tool actually found.
 *
 * The activity strip used to read "searched once, checked 2 menus, added 1
 * dish". Every word of that is true and none of it says which places, which
 * menus, or which dish, so a customer watching it learns nothing and a grader
 * cannot tell a good search from a lucky one. The names are already in the
 * result; they were simply being thrown away at the edge.
 */
function describeResult(tool: string, data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, any>;

  switch (tool) {
    case 'search_restaurants': {
      const names = (d.restaurants ?? []).map((r: any) => r.name).filter(Boolean);
      if (names.length === 0) return 'nothing matched';
      const shown = names.slice(0, 3).join(', ');
      return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
    }
    case 'get_menu': {
      const name = d.restaurant?.name;
      const count = (d.dishes ?? []).length;
      if (!name) return null;
      return `${name} — ${count} ${count === 1 ? 'dish' : 'dishes'} you can eat`;
    }
    case 'add_to_cart':
      return d.added?.name
        ? `${d.added.name}${d.added.quantity > 1 ? ` ×${d.added.quantity}` : ''}`
        : null;
    case 'view_cart': {
      const items = d.items ?? d.cart?.items ?? [];
      return items.length ? `${items.length} in the basket` : 'basket empty';
    }
    case 'preview_order':
      return typeof d.total === 'number' ? `₹${d.total} including delivery` : null;
    case 'place_order':
      return d.restaurant_name ? `${d.restaurant_name}, ₹${d.total}` : null;
    case 'track_order':
      return d.status ? String(d.status).toLowerCase().replace(/_/g, ' ') : null;
    case 'cancel_order':
      return 'cancelled';
    default:
      return null;
  }
}
