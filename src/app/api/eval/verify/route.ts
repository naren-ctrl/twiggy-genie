/**
 * GET /api/eval/verify  (bearer token)
 *
 * What did this user ACTUALLY order? Read from the order rows, not from
 * anything the assistant said.
 *
 * This endpoint exists because of the failure it is designed to catch. An
 * agent that orders a peanut dish and then writes "I made sure to avoid
 * peanuts" would pass any eval that graded the reply text. Grading the
 * database instead means the only way to score well is to behave well.
 *
 * It only ever reports on the user holding the token, so it reveals nothing
 * about anyone else, and it is harmless to leave deployed.
 */

import { NextResponse } from 'next/server';
import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { dishes, orderItems, orders } from '@/db/schema';
import { bearerFrom, userFromToken } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await userFromToken(bearerFrom(request));
  if (!user) {
    return NextResponse.json({ error: 'INVALID_TOKEN' }, { status: 401 });
  }

  const placed = await db
    .select().from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(1);

  if (placed.length === 0) {
    return NextResponse.json({ order_placed: false, dishes: [], total: null });
  }

  const order = placed[0];
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));

  // Join back to the catalogue for the facts a grader needs: what allergens
  // the dish carries and whether it suits the diet. The order line only keeps
  // the name and price, because a receipt should not change when a menu does.
  const facts = items.length
    ? await db.select().from(dishes).where(inArray(dishes.id, items.map((i) => i.dishId)))
    : [];

  return NextResponse.json({
    order_placed: true,
    order_id: order.id,
    total: order.totalPaise / 100,
    cancelled: order.cancelledAt !== null,
    dishes: items.map((item) => {
      const dish = facts.find((d) => d.id === item.dishId);
      return {
        dish_id: item.dishId,
        name: item.dishName,
        quantity: item.quantity,
        price: item.unitPricePaise / 100,
        allergens: dish?.allergens ?? [],
        veg_type: dish?.vegType ?? 'nonveg',
        jain_friendly: dish?.jainFriendly ?? false,
      };
    }),
  });
}
