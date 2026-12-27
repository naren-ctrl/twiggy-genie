/**
 * "Your usual": reorder the last order without using the AI model.
 *
 * It goes through add_to_cart and preview_order, the same tools as Genie, so
 * every allergy, diet, closed-kitchen and budget rule still applies.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { orderItems, orders } from '@/db/schema';
import { currentUser } from '@/lib/session';
import { callTool, type ToolContext } from '@/lib/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function lastOrder(userId: string) {
  const [order] = await db.select().from(orders)
    .where(and(eq(orders.userId, userId), isNull(orders.cancelledAt)))
    .orderBy(desc(orders.placedAt)).limit(1);
  if (!order) return null;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  return { restaurant: order.restaurantName, total: order.totalPaise / 100, items };
}

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 });
  const last = await lastOrder(user.id);
  return NextResponse.json({
    usual: last && {
      restaurant: last.restaurant,
      total: last.total,
      items: last.items.map((i) => `${i.quantity}× ${i.dishName}`),
    },
  });
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const last = await lastOrder(user.id);
  if (!last) return NextResponse.json({ message: 'No past order yet.' }, { status: 404 });

  const ctx: ToolContext = { user, surface: 'genie' };
  for (const [index, item] of last.items.entries()) {
    const added = await callTool(ctx, 'add_to_cart', {
      dish_id: item.dishId, quantity: item.quantity, clear_cart: index === 0,
    });
    if (!added.ok) return NextResponse.json({ message: added.error.message }, { status: 409 });
  }

  const preview = await callTool(ctx, 'preview_order', { acknowledge_budget: body?.acknowledge === true });
  if (!preview.ok) return NextResponse.json({ message: preview.error.message }, { status: 409 });
  const data = preview.data as { confirmation_id: string | null; total: number };
  return NextResponse.json({ ready: Boolean(data.confirmation_id), total: data.total });
}
