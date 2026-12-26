/**
 * GET  /api/order   the customer's most recent order, with live status
 * POST /api/order   { action: "cancel" } to cancel it
 *
 * Both go through the same two tools the agent uses rather than touching the
 * database, for the same reason the cart panel does: the screen and the
 * assistant must never be able to disagree about an order. If a guardrail
 * would stop a cancellation, the button is stopped by the same rule that
 * stops Genie.
 */

import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { callTool, type ToolContext } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 });

  const result = await callTool({ user, surface: 'genie' } as ToolContext, 'track_order', {});

  // No order yet is the normal state for most of a session, not an error.
  if (!result.ok) return NextResponse.json({ order: null });
  return NextResponse.json({ order: result.data });
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  if (body?.action !== 'cancel') {
    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  }

  const ctx: ToolContext = { user, surface: 'genie' };
  const result = await callTool(ctx, 'cancel_order', {});

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error.code, message: result.error.message },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true, ...(result.data as object) });
}
