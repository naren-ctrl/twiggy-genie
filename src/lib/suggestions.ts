/**
 * What to show someone before they have said anything.
 *
 * WHY THIS EXISTS
 * The chat page opened on three example sentences and an otherwise empty
 * panel. A food app that shows no food until you ask it something is asking
 * the customer to do the work of imagining what is available, and it makes a
 * live agent look like a text box.
 *
 * So the page opens on real restaurants from the real catalogue, in the
 * customer's city, already filtered by their diet, their allergens and their
 * budget. The emptiness was never a layout problem. It was a missing answer to
 * "what can I actually order here?"
 *
 * These go through the same diet helper the guardrails use, rather than a
 * second copy of the rules written for the home page. Two implementations of
 * "can this person eat this" is exactly how a page ends up suggesting a dish
 * that the cart then refuses.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { dishes, restaurants } from '@/db/schema';
import { dishAllowedForDiet, parseDiet } from '@/lib/diet';

export interface Suggestion {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
  /** The cheapest dish here that this customer may actually order. */
  dish: { name: string; price: number } | null;
  /** How many of this restaurant's dishes pass every check. */
  safeCount: number;
}

interface ForUser {
  city: string;
  diet: string;
  allergens: string[];
  budgetPaise: number | null;
}

export async function suggestionsFor(user: ForUser, limit = 4): Promise<Suggestion[]> {
  const diet = parseDiet(user.diet) ?? 'nonveg';
  const banned = new Set(user.allergens.map((a) => a.toLowerCase()));

  try {
    const open = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        cuisine: restaurants.cuisine,
        rating: restaurants.rating,
      })
      .from(restaurants)
      .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)))
      .limit(24);

    if (open.length === 0) return [];

    const menu = await db
      .select({
        restaurantId: dishes.restaurantId,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        pricePaise: dishes.pricePaise,
      })
      .from(dishes)
      .where(inArray(dishes.restaurantId, open.map((r) => r.id)));

    const byRestaurant = new Map<string, { name: string; price: number }[]>();

    for (const dish of menu) {
      if (!dishAllowedForDiet(dish, diet)) continue;
      if (dish.allergens.some((a) => banned.has(a.toLowerCase()))) continue;
      // A suggestion over the customer's usual spend would be a suggestion
      // Genie then has to ask them to approve, which is a poor opening move.
      if (user.budgetPaise !== null && dish.pricePaise > user.budgetPaise) continue;

      const list = byRestaurant.get(dish.restaurantId) ?? [];
      list.push({ name: dish.name, price: Math.round(dish.pricePaise / 100) });
      byRestaurant.set(dish.restaurantId, list);
    }

    return open
      .map((restaurant) => {
        const safe = (byRestaurant.get(restaurant.id) ?? [])
          .sort((a, b) => a.price - b.price);
        return {
          id: restaurant.id,
          name: restaurant.name,
          cuisine: restaurant.cuisine,
          rating: restaurant.rating,
          dish: safe[0] ?? null,
          safeCount: safe.length,
        };
      })
      // A restaurant with nothing this customer can eat is worse than no
      // suggestion at all: it reads as a recommendation until they click it.
      .filter((r) => r.safeCount > 0)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, limit);
  } catch {
    // The chat still works without these. An opening panel is not worth a
    // five hundred on the page that holds the whole product.
    return [];
  }
}
