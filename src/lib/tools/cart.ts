/**
 * add_to_cart and view_cart, plus the cart loader the ordering tools reuse.
 *
 * add_to_cart is the first place a guardrail can stop something, and it is
 * deliberately not the last. Refusing here gives the user a useful answer
 * early ("that has peanuts, shall I find something else?"), but the real
 * protection is that preview_order and place_order check again. A cart can be
 * changed by another call, or sit for ten minutes while a kitchen closes.
 */

import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { cartItems, carts, dishes, restaurants } from '@/db/schema';
import { parseDiet } from '@/lib/diet';
import {
  checkCart, formatRupees,
  type CartLine, type RestaurantState, type UserProfile, type Violation,
} from '@/lib/guardrails';
import type { AuthedUser } from '@/lib/auth';
import { fail, ok, runTool, type ToolContext, type ToolResult } from './context';
import type { AddToCartInput } from './schemas';

export interface LoadedCart {
  cartId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLine[];
  restaurantStates: Map<string, RestaurantState>;
  subtotalPaise: number;
  /**
   * Prep time per dish, kept beside the lines rather than inside them.
   * CartLine is the shape the guardrails take, and prep time has nothing to do
   * with whether a cart is safe, so it does not belong in that type.
   */
  prepByDish: Map<string, number>;
}

/**
 * How long the kitchen needs for a whole cart.
 * The slowest dish, not the sum: a kitchen cooks in parallel, so two dishes of
 * 10 and 20 minutes are ready in 20, not 30.
 */
export function kitchenMinutes(cart: LoadedCart): number {
  const times = [...cart.prepByDish.values()];
  return times.length > 0 ? Math.max(...times) : 15;
}

export function profileOf(user: AuthedUser): UserProfile {
  return {
    diet: parseDiet(user.diet) ?? 'nonveg',
    allergens: user.allergens,
    budgetPaise: user.budgetPaise,
  };
}

/** One open cart per user, created the first time they need one. */
async function cartIdFor(userId: string): Promise<string> {
  const existing = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (existing.length > 0) return existing[0].id;

  const id = randomUUID();
  await db.insert(carts).values({ id, userId }).onConflictDoNothing();

  // Another request may have created it between the select and the insert.
  const after = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  return after[0]?.id ?? id;
}

/**
 * Read the cart as the guardrails want it: one line per dish, carrying the
 * facts needed to judge it, plus the live state of the restaurant involved.
 */
export async function loadCart(userId: string): Promise<LoadedCart> {
  const cartId = await cartIdFor(userId);
  const items = await db.select().from(cartItems).where(eq(cartItems.cartId, cartId));

  if (items.length === 0) {
    return {
      cartId, restaurantId: null, restaurantName: null,
      lines: [], restaurantStates: new Map(), subtotalPaise: 0, prepByDish: new Map(),
    };
  }

  const dishRows = await db
    .select().from(dishes).where(inArray(dishes.id, items.map((i) => i.dishId)));
  const dishById = new Map(dishRows.map((d) => [d.id, d]));

  const restaurantIds = [...new Set(dishRows.map((d) => d.restaurantId))];
  const restaurantRows = await db
    .select().from(restaurants).where(inArray(restaurants.id, restaurantIds));

  const states = new Map<string, RestaurantState>(
    restaurantRows.map((r) => [r.id, { id: r.id, name: r.name, acceptsOrders: r.isOpen }]),
  );

  const lines: CartLine[] = [];
  const prepByDish = new Map<string, number>();
  let subtotalPaise = 0;
  for (const item of items) {
    const dish = dishById.get(item.dishId);
    if (!dish) continue; // dish pulled from the catalogue since it was added
    lines.push({
      dishId: dish.id,
      dishName: dish.name,
      restaurantId: dish.restaurantId,
      quantity: item.quantity,
      unitPricePaise: dish.pricePaise,
      allergens: dish.allergens,
      diet: { vegType: dish.vegType, jainFriendly: dish.jainFriendly },
    });
    prepByDish.set(dish.id, dish.prepMinutes);
    subtotalPaise += dish.pricePaise * item.quantity;
  }

  const restaurantId = lines[0]?.restaurantId ?? null;
  return {
    cartId,
    restaurantId,
    restaurantName: restaurantId ? restaurantRows.find((r) => r.id === restaurantId)?.name ?? null : null,
    lines,
    restaurantStates: states,
    subtotalPaise,
    prepByDish,
  };
}

export function cartView(cart: LoadedCart) {
  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: cart.restaurantName,
    items: cart.lines.map((l) => ({
      dish_id: l.dishId,
      name: l.dishName,
      quantity: l.quantity,
      unit_price: l.unitPricePaise / 100,
      line_total: (l.unitPricePaise * l.quantity) / 100,
    })),
    subtotal: cart.subtotalPaise / 100,
    item_count: cart.lines.reduce((n, l) => n + l.quantity, 0),
  };
}

export function toWireViolations(violations: Violation[]) {
  return violations.map((v) => ({
    code: v.code,
    severity: v.severity,
    message: v.message,
    ...(v.dishId ? { dish_id: v.dishId } : {}),
    ...(v.dishName ? { dish_name: v.dishName } : {}),
  }));
}

/* ------------------------------------------------------------- add_to_cart */

export async function addToCart(
  ctx: ToolContext,
  input: AddToCartInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'add_to_cart', async () => {
    const dishRows = await db.select().from(dishes).where(eq(dishes.id, input.dish_id)).limit(1);
    if (dishRows.length === 0) {
      return fail('DISH_NOT_FOUND', `No dish with id ${input.dish_id}.`);
    }
    const dish = dishRows[0];

    const restaurantRows = await db
      .select().from(restaurants).where(eq(restaurants.id, dish.restaurantId)).limit(1);
    const restaurant = restaurantRows[0];
    if (!restaurant) return fail('RESTAURANT_NOT_FOUND', 'That restaurant no longer exists.');

    if (!restaurant.isOpen) {
      return fail(
        'RESTAURANT_CLOSED',
        `${restaurant.name} is closed right now, so I cannot add anything from there.`,
        { restaurant_id: restaurant.id, open_hours: restaurant.openHours },
      );
    }

    const cart = await loadCart(ctx.user.id);
    const profile = profileOf(ctx.user);

    // Check the dish on its own first, so the refusal names the dish the user
    // just asked for rather than something already sitting in the cart.
    const candidate: CartLine = {
      dishId: dish.id,
      dishName: dish.name,
      restaurantId: dish.restaurantId,
      quantity: input.quantity,
      unitPricePaise: dish.pricePaise,
      allergens: dish.allergens,
      diet: { vegType: dish.vegType, jainFriendly: dish.jainFriendly },
    };
    const states = new Map(cart.restaurantStates);
    states.set(restaurant.id, { id: restaurant.id, name: restaurant.name, acceptsOrders: true });

    const dishCheck = checkCart(profile, [candidate], states);
    const blocking = dishCheck.violations.filter((v) => v.severity === 'BLOCK');
    if (blocking.length > 0) {
      return fail(blocking[0].code, blocking[0].message, {
        dish_id: dish.id,
        dish_name: dish.name,
        violations: toWireViolations(blocking),
        hint: 'Offer the user a different dish that meets their constraints.',
      });
    }

    // One order, one kitchen. Switching restaurants empties the cart rather
    // than silently mixing, and we say so instead of doing it quietly.
    // Swapping out the only dish leaves nothing to mix, so that is allowed too.
    const kept = input.clear_cart
      ? []
      : cart.lines.filter((l) => l.dishId !== input.replace_dish_id);
    const switching = kept.some((l) => l.restaurantId !== dish.restaurantId);
    if (switching) {
      return fail(
        'DIFFERENT_RESTAURANT',
        `Your cart already has items from ${cart.restaurantName}. One order can only come from one restaurant. `
        + `To order from ${restaurant.name} instead, ask the customer first, then add with clear_cart set to true.`,
        { current_restaurant: cart.restaurantName, requested_restaurant: restaurant.name },
      );
    }

    if (input.clear_cart) {
      await db.delete(cartItems).where(eq(cartItems.cartId, cart.cartId));
    }

    if (input.replace_dish_id) {
      await db.delete(cartItems).where(
        and(eq(cartItems.cartId, cart.cartId), eq(cartItems.dishId, input.replace_dish_id)),
      );
    }

    await db
      .insert(cartItems)
      .values({ id: randomUUID(), cartId: cart.cartId, dishId: dish.id, quantity: input.quantity })
      .onConflictDoUpdate({
        target: [cartItems.cartId, cartItems.dishId],
        set: { quantity: input.quantity },
      });

    await db.update(carts)
      .set({ restaurantId: dish.restaurantId, updatedAt: new Date() })
      .where(eq(carts.id, cart.cartId));

    const updated = await loadCart(ctx.user.id);
    return ok({
      cart: cartView(updated),
      added: { dish_id: dish.id, name: dish.name, quantity: input.quantity },
      removed: input.replace_dish_id ?? null,
    });
  });
}

/* --------------------------------------------------------------- view_cart */

export async function viewCart(ctx: ToolContext): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'view_cart', async () => {
    const cart = await loadCart(ctx.user.id);

    // Re-checked live rather than cached. A restaurant can close, or the
    // user's profile can change, while a cart sits untouched.
    const check = checkCart(profileOf(ctx.user), cart.lines, cart.restaurantStates);

    return ok({
      cart: cartView(cart),
      violations: toWireViolations(check.violations),
      ready_to_order: cart.lines.length > 0 && check.allowed,
      ...(check.needsAcknowledgement
        ? { note: `Total is ${formatRupees(check.subtotalPaise)}. The user must confirm the amount before this can be ordered.` }
        : {}),
    });
  });
}
