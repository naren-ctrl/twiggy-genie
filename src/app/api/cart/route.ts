/**
 * GET /api/cart
 *
 * The cart panel beside the chat. It reads through the same view_cart tool the
 * agent uses rather than querying the database directly, so the panel and the
 * assistant can never show different totals. If a guardrail would stop this
 * cart being ordered, the panel knows that too.
 */

import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { callTool, type ToolContext } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 });

  const ctx: ToolContext = { user, surface: 'genie' };
  const result = await callTool(ctx, 'view_cart', {});

  if (!result.ok) {
    return NextResponse.json({ error: result.error.code, message: result.error.message }, { status: 500 });
  }
  return NextResponse.json(result.data);
}
