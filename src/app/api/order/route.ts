/**
 * GET  /api/order   the customer's most recent order, with live status
 * POST /api/order   { action: "cancel" } to cancel it, or { action: "place" }
 *                   when the customer presses "Yes, place the order"
 *
 * Both go through the same two tools the agent uses rather than touching the
 * database, for the same reason the cart panel does: the screen and the
 * assistant must never be able to disagree about an order. If a guardrail
 * would stop a cancellation, the button is stopped by the same rule that
 * stops Genie.
 */

import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { pendingConfirmation } from '@/lib/pending';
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
  // The customer's own click is the confirmation, so no model is needed.
  if (body?.action === 'place') {
    const confirmationId = await pendingConfirmation(user.id);
    if (!confirmationId) {
      return NextResponse.json({ error: 'NO_CONFIRMATION' }, { status: 409 });
    }
    const placed = await callTool(
      { user, surface: 'genie' } as ToolContext, 'place_order', { confirmation_id: confirmationId },
    );
    if (!placed.ok) {
      return NextResponse.json(
        { error: placed.error.code, message: placed.error.message },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, ...(placed.data as object) });
  }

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
