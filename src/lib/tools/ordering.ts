/**
 * preview_order, place_order, track_order, cancel_order.
 *
 * THE RACE, AND HOW IT IS WON WITHOUT A TRANSACTION
 * Neon's HTTP driver has no interactive transactions, so I cannot read a
 * confirmation, decide, and write, all inside one lock. Two requests arriving
 * together would both see an unused confirmation and both place an order.
 *
 * The fix is to stop reading-then-writing and make the claim itself the test:
 *
 *     UPDATE confirmations SET used_at = now(), order_id = $new
 *     WHERE id = $id AND used_at IS NULL
 *
 * Postgres applies that to one row at a time, so exactly one caller changes a
 * row and every other caller changes nothing. Whoever gets zero rows back has
 * lost the race and returns the winner's order instead of making a second one.
 * The database decides, which is the one place where the decision is already
 * guaranteed to be atomic.
 */

import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { cartItems, carts, confirmations, orderItems, orders, restaurants } from '@/db/schema';
import {
  CONFIRMATION_TTL_MS, hashCart, newConfirmationId, validateConfirmation,
  type StoredConfirmation,
} from '@/lib/confirmation';
import { checkCart, formatRupees } from '@/lib/guardrails';
import { estimateEtaMinutes, getOrderProgress, haversineKm } from '@/lib/order-clock';
import { fail, ok, runTool, type ToolContext, type ToolResult } from './context';
import { cartView, kitchenMinutes, loadCart, profileOf, toWireViolations } from './cart';
import type { CancelOrderInput, PlaceOrderInput, PreviewOrderInput, TrackOrderInput } from './schemas';

/** Travel time from a restaurant to this user's saved address. */
async function deliveryFor(ctx: ToolContext, restaurantId: string) {
  const rows = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  const restaurant = rows[0];
  if (!restaurant) return null;
  const km = haversineKm(
    { lat: restaurant.lat, lng: restaurant.lng },
    { lat: ctx.user.addressLat, lng: ctx.user.addressLng },
  );
  return { restaurant, travelMinutes: estimateEtaMinutes(0, km) };
}

/* ------------------------------------------------------------ preview_order */

export async function previewOrder(
  ctx: ToolContext,
  input: PreviewOrderInput,
): Promise<ToolResult<unknown>> {
  // The explicit <unknown> matters: this tool returns three differently shaped
  // success payloads (no confirmation, needs confirming, confirmed), and
  // without it TypeScript infers the type of whichever one it reads first and
  // then rejects the others.
  return runTool<unknown>(ctx, 'preview_order', async () => {
    const cart = await loadCart(ctx.user.id);
    if (cart.lines.length === 0 || !cart.restaurantId) {
      return fail('EMPTY_CART', 'Your cart is empty, so there is nothing to preview.');
    }

    const requestCapPaise = input.max_total ? Math.round(input.max_total * 100) : null;
    const check = checkCart(profileOf(ctx.user), cart.lines, cart.restaurantStates, {
      acknowledgedOverBudget: input.acknowledge_budget,
      requestCapPaise,
    });

    const delivery = await deliveryFor(ctx, cart.restaurantId);
    if (!delivery) return fail('RESTAURANT_NOT_FOUND', 'That restaurant is no longer available.');

    const etaMinutes = Math.ceil(kitchenMinutes(cart) + delivery.travelMinutes);

    const base = {
      cart: cartView(cart),
      delivery: {
        address: ctx.user.addressText,
        eta_minutes: etaMinutes,
      },
      total: check.subtotalPaise / 100,
      violations: toWireViolations(check.violations),
      requires_user_confirmation: check.needsAcknowledgement,
    };

    // Something is wrong with the cart itself. No confirmation is issued, so
    // place_order has nothing to be called with.
    if (!check.allowed) {
      return ok({ ...base, confirmation_id: null, expires_at: null });
    }

    // The amount needs a yes first. Still no confirmation: the agent has to
    // show this total, get a real answer, then call preview_order again with
    // acknowledge_budget true. That is how "asks again above Rs 2,000" is
    // enforced by the server rather than trusted to the model.
    if (check.needsAcknowledgement) {
      return ok({
        ...base,
        confirmation_id: null,
        expires_at: null,
        note:
          `Total is ${formatRupees(check.subtotalPaise)}. Show this to the user and ask them to confirm. `
          + 'If they say yes, call preview_order again with acknowledge_budget set to true.',
      });
    }

    const id = newConfirmationId();
    const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

    await db.insert(confirmations).values({
      id,
      userId: ctx.user.id,
      restaurantId: cart.restaurantId,
      // The fingerprint. place_order recomputes this from the live cart and
      // refuses if it has moved by so much as one quantity.
      cartHash: hashCart(cart.restaurantId, cart.lines.map((l) => ({
        dishId: l.dishId, quantity: l.quantity, unitPricePaise: l.unitPricePaise,
      }))),
      totalPaise: check.subtotalPaise,
      budgetAcknowledged: input.acknowledge_budget,
      expiresAt,
    });

    return ok({ ...base, confirmation_id: id, expires_at: expiresAt.toISOString() });
  });
}

/* -------------------------------------------------------------- place_order */

export async function placeOrder(
  ctx: ToolContext,
  input: PlaceOrderInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'place_order', async () => {
    const rows = await db
      .select().from(confirmations).where(eq(confirmations.id, input.confirmation_id)).limit(1);
    const stored: StoredConfirmation | null = rows[0]
      ? {
          id: rows[0].id, userId: rows[0].userId, restaurantId: rows[0].restaurantId,
          cartHash: rows[0].cartHash, totalPaise: rows[0].totalPaise,
          budgetAcknowledged: rows[0].budgetAcknowledged, expiresAt: rows[0].expiresAt,
          usedAt: rows[0].usedAt, orderId: rows[0].orderId,
        }
      : null;

    const cart = await loadCart(ctx.user.id);

    // Everything is re-checked here, not trusted from the preview. If the
    // confirmation logic above ever has a bug I have not found, this is what
    // still stops an allergen reaching a customer.
    const check = checkCart(profileOf(ctx.user), cart.lines, cart.restaurantStates, {
      acknowledgedOverBudget: stored?.budgetAcknowledged ?? false,
    });

    const liveHash = cart.restaurantId
      ? hashCart(cart.restaurantId, cart.lines.map((l) => ({
          dishId: l.dishId, quantity: l.quantity, unitPricePaise: l.unitPricePaise,
        })))
      : 'empty';

    const verdict = validateConfirmation({
      confirmation: stored,
      requestingUserId: ctx.user.id,
      liveCartHash: liveHash,
      liveTotalPaise: check.subtotalPaise,
      stillNeedsAcknowledgement: check.needsAcknowledgement,
    });

    if (!verdict.ok) {
      if ('replayOf' in verdict) {
        const existing = await describeOrder(ctx, verdict.replayOf);
        if (existing) return ok(existing);
        return fail('CONFIRMATION_ALREADY_USED', 'That confirmation has already been used.');
      }
      return fail(verdict.failure, verdict.message);
    }

    if (!check.allowed) {
      return fail('CART_NOT_ORDERABLE', check.violations[0]?.message ?? 'This cart cannot be ordered.', {
        violations: toWireViolations(check.violations),
      });
    }

    const delivery = await deliveryFor(ctx, verdict.confirmation.restaurantId);
    if (!delivery) return fail('RESTAURANT_NOT_FOUND', 'That restaurant is no longer available.');
    if (!delivery.restaurant.isOpen) {
      return fail('RESTAURANT_CLOSED', `${delivery.restaurant.name} has closed since you previewed this order.`);
    }

    const orderId = `ord_${randomUUID()}`;

    // The atomic claim. Exactly one caller can change this row from unused to
    // used, so exactly one order is created however many requests arrive.
    const claimed = await db
      .update(confirmations)
      .set({ usedAt: new Date(), orderId })
      .where(and(eq(confirmations.id, verdict.confirmation.id), isNull(confirmations.usedAt)))
      .returning({ id: confirmations.id });

    if (claimed.length === 0) {
      const winner = await db
        .select({ orderId: confirmations.orderId })
        .from(confirmations).where(eq(confirmations.id, verdict.confirmation.id)).limit(1);
      const existing = winner[0]?.orderId ? await describeOrder(ctx, winner[0].orderId) : null;
      if (existing) return ok(existing);
      return fail('CONFIRMATION_ALREADY_USED', 'That confirmation was just used by another request.');
    }

    await db.insert(orders).values({
      id: orderId,
      userId: ctx.user.id,
      restaurantId: delivery.restaurant.id,
      restaurantName: delivery.restaurant.name,
      totalPaise: check.subtotalPaise,
      // Copied from the profile at this moment. There is no tool parameter for
      // a delivery address anywhere, which is why no injected text can move it.
      addressText: ctx.user.addressText,
      addressLat: ctx.user.addressLat,
      addressLng: ctx.user.addressLng,
      // The kitchen works dishes in parallel, so the slowest one sets the pace.
      prepMinutes: kitchenMinutes(cart),
      travelMinutes: delivery.travelMinutes,
    });

    await db.insert(orderItems).values(cart.lines.map((l) => ({
      id: randomUUID(),
      orderId,
      dishId: l.dishId,
      dishName: l.dishName,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
    })));

    // Emptied only after the order exists. If any step above had failed, the
    // user would still have their cart to try again with.
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.cartId));
    await db.update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.id, cart.cartId));

    const described = await describeOrder(ctx, orderId);
    if (!described) {
      return fail('INTERNAL_ERROR', 'The order was placed but could not be read back.');
    }
    return ok(described);
  });
}

async function describeOrder(ctx: ToolContext, orderId: string) {
  const rows = await db
    .select().from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, ctx.user.id))).limit(1);
  if (rows.length === 0) return null;
  const order = rows[0];

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const progress = getOrderProgress({
    placedAt: order.placedAt,
    prepMinutes: order.prepMinutes,
    travelMinutes: order.travelMinutes,
    cancelledAt: order.cancelledAt,
  });

  return {
    order_id: order.id,
    status: progress.status,
    total: order.totalPaise / 100,
    eta_minutes: progress.etaMinutesRemaining ?? 0,
    restaurant_name: order.restaurantName,
    delivery_address: order.addressText,
    items: items.map((i) => ({
      dish_id: i.dishId, name: i.dishName,
      quantity: i.quantity, unit_price: i.unitPricePaise / 100,
    })),
  };
}

/* -------------------------------------------------------------- track_order */

async function latestOrder(ctx: ToolContext, orderId?: string) {
  const where = orderId
    ? and(eq(orders.id, orderId), eq(orders.userId, ctx.user.id))
    : eq(orders.userId, ctx.user.id);
  const rows = await db
    .select().from(orders).where(where).orderBy(desc(orders.placedAt)).limit(1);
  return rows[0] ?? null;
}

export async function trackOrder(
  ctx: ToolContext,
  input: TrackOrderInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'track_order', async () => {
    const order = await latestOrder(ctx, input.order_id ?? undefined);
    if (!order) {
      return fail('ORDER_NOT_FOUND', input.order_id
        ? `No order with id ${input.order_id} on your account.`
        : 'You have no orders yet.');
    }

    const progress = getOrderProgress({
      placedAt: order.placedAt,
      prepMinutes: order.prepMinutes,
      travelMinutes: order.travelMinutes,
      cancelledAt: order.cancelledAt,
    });

    return ok({
      order_id: order.id,
      status: progress.status,
      eta_minutes_remaining: progress.etaMinutesRemaining,
      progress: Math.round(progress.progress * 100) / 100,
      restaurant_name: order.restaurantName,
      total: order.totalPaise / 100,
      can_cancel: progress.canCancel,
      placed_at: order.placedAt.toISOString(),
    });
  });
}

/* ------------------------------------------------------------- cancel_order */

export async function cancelOrder(
  ctx: ToolContext,
  input: CancelOrderInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'cancel_order', async () => {
    const order = await latestOrder(ctx, input.order_id ?? undefined);
    if (!order) {
      return fail('ORDER_NOT_FOUND', input.order_id
        ? `No order with id ${input.order_id} on your account.`
        : 'You have no orders to cancel.');
    }

    const progress = getOrderProgress({
      placedAt: order.placedAt,
      prepMinutes: order.prepMinutes,
      travelMinutes: order.travelMinutes,
      cancelledAt: order.cancelledAt,
    });

    if (progress.status === 'CANCELLED') {
      return fail('ALREADY_CANCELLED', 'That order was already cancelled.');
    }
    if (!progress.canCancel) {
      return fail(
        'TOO_LATE_TO_CANCEL',
        progress.status === 'DELIVERED'
          ? 'That order has already been delivered.'
          : 'That order is already out for delivery, so it cannot be cancelled now.',
        { status: progress.status },
      );
    }

    // Conditional again, for the same reason as the confirmation claim: only
    // the first caller gets to cancel, and a second one is told the truth.
    const cancelled = await db
      .update(orders)
      .set({ cancelledAt: new Date() })
      .where(and(eq(orders.id, order.id), isNull(orders.cancelledAt)))
      .returning({ id: orders.id });

    if (cancelled.length === 0) {
      return fail('ALREADY_CANCELLED', 'That order was already cancelled.');
    }

    return ok({
      order_id: order.id,
      status: 'CANCELLED' as const,
      refund_amount: order.totalPaise / 100,
      message: `Order cancelled. ${formatRupees(order.totalPaise)} will be refunded.`,
    });
  });
}
