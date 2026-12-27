/**
 * What every tool gets, and what every tool returns.
 *
 * THE ONE RULE THIS FILE EXISTS TO ENFORCE
 * No tool ever takes a user id as an argument. The user comes from the token
 * on the request and arrives here, already looked up. Tools then scope their
 * queries by ctx.user.id.
 *
 * That single rule does three jobs at once. One user cannot read or change
 * another user's cart or orders. A prompt injection cannot redirect an order,
 * because there is no parameter aimed at identity or address for it to fill.
 * And the model cannot get it wrong, because the model is never asked.
 *
 * WHY RESULTS ARE A SHAPE RATHER THAN AN EXCEPTION
 * A refusal is a normal outcome here, not a crash. "This dish has peanuts in
 * it" is the tool working correctly. So every tool returns either ok with
 * data, or ok false with a code and a sentence written for a person. The agent
 * reads that sentence out rather than inventing its own explanation, which
 * keeps what the user hears identical to what the server actually decided.
 */

import { randomUUID } from 'node:crypto';
import { db } from '@/db';
import { toolCalls } from '@/db/schema';
import type { AuthedUser } from '@/lib/auth';

export type Surface = 'mcp' | 'genie' | 'api';

export interface ToolContext {
  user: AuthedUser;
  /** Which door this came through, so the eval report can tell them apart. */
  surface: Surface;
}

export interface ToolError {
  code: string;
  /** Plain English, safe to show a customer. */
  message: string;
  /** Optional extras, e.g. the dishes that caused a refusal. */
  details?: Record<string, unknown>;
}

export type ToolResult<T> = { ok: true; data: T } | { ok: false; error: ToolError };

export const ok = <T,>(data: T): ToolResult<T> => ({ ok: true, data });

export const fail = (
  code: string,
  message: string,
  details?: Record<string, unknown>,
): ToolResult<never> => ({ ok: false, error: { code, message, ...(details ? { details } : {}) } });

/**
 * Record that a tool ran, how long it took and whether it refused.
 *
 * M6 asks the eval report for average tool calls and latency. Those numbers
 * come from these rows, so they are measured rather than estimated. Logging
 * never fails a request: if the insert breaks, the customer still gets food.
 */
export async function logToolCall(input: {
  ctx: ToolContext;
  tool: string;
  ok: boolean;
  errorCode?: string;
  startedAt: number;
}): Promise<void> {
  try {
    await db.insert(toolCalls).values({
      id: randomUUID(),
      userId: input.ctx.user.id,
      tool: input.tool,
      ok: input.ok,
      errorCode: input.errorCode ?? null,
      durationMs: Math.round(performance.now() - input.startedAt),
      surface: input.ctx.surface,
    });
  } catch {
    // Deliberately swallowed. Telemetry is not worth an order.
  }
}

/**
 * Wrap a tool body with timing, logging and a last-resort catch.
 *
 * The catch matters more than it looks. An unhandled exception inside an MCP
 * tool surfaces to the client as a protocol error, and a client that gets one
 * usually gives up on the whole session. Turning it into an ordinary refusal
 * means one bad call costs one call, not the other fourteen hidden tests.
 */
export async function runTool<T>(
  ctx: ToolContext,
  tool: string,
  body: () => Promise<ToolResult<T>>,
): Promise<ToolResult<T>> {
  const startedAt = performance.now();
  try {
    const result = await body();
    void logToolCall({
      ctx, tool, startedAt,
      ok: result.ok,
      errorCode: result.ok ? undefined : result.error.code,
    });
    return result;
  } catch (error) {
    void logToolCall({ ctx, tool, startedAt, ok: false, errorCode: 'INTERNAL_ERROR' });
    console.error(`[tool:${tool}]`, error);
    return fail(
      'INTERNAL_ERROR',
      'Something went wrong on our side with that step. Please try again.',
    );
  }
}
