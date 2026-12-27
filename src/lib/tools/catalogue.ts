/**
 * search_restaurants and get_menu.
 *
 * TWO THINGS WORTH NOTICING
 *
 * 1. Every dish that comes out of here is already marked allowed_for_user or
 *    not, with the reason. The filtering is not left to the model to do from
 *    the raw data. A model that has to work out "is this Jain-friendly" from a
 *    list of flags will eventually get it wrong, and the one time it does is
 *    the time someone eats something they cannot eat. The server knows the
 *    answer, so the server says it.
 *
 * 2. The description served is always descriptionSafe. The raw text, injections
 *    and all, exists in one column that nothing but the demo page reads.
 */

import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { dishes, restaurants } from '@/db/schema';
import { dietViolationReason, dishAllowedForDiet, parseDiet, type Diet } from '@/lib/diet';
import { matchesStyle } from '@/lib/dish-character';
import { matchedAllergens } from '@/lib/guardrails';
import { estimateEtaMinutes, haversineKm } from '@/lib/order-clock';
import { fail, ok, runTool, type ToolContext, type ToolResult } from './context';
import type { GetMenuInput, SearchRestaurantsInput } from './schemas';

type DishRow = typeof dishes.$inferSelect;
type RestaurantRow = typeof restaurants.$inferSelect;

/** Why this user cannot have this dish, or null if they can. */
function blockedReason(dish: DishRow, diet: Diet, allergens: string[]): string | null {
  const hits = matchedAllergens(dish.allergens, allergens);
  if (hits.length > 0) return `Contains ${hits.join(' and ')}, which you are allergic to.`;

  const facts = { vegType: dish.vegType, jainFriendly: dish.jainFriendly };
  if (!dishAllowedForDiet(facts, diet)) {
    return `Cannot be ordered because ${dietViolationReason(facts, diet)}.`;
  }
  return null;
}

function toDishSummary(dish: DishRow, diet: Diet, allergens: string[], travelMinutes: number) {
  const reason = blockedReason(dish, diet, allergens);
  return {
    dish_id: dish.id,
    name: dish.name,
    price: dish.pricePaise / 100,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
    eta_minutes: Math.ceil(dish.prepMinutes + travelMinutes),
    allowed_for_user: reason === null,
    blocked_reason: reason,
  };
}

function travelMinutesTo(restaurant: RestaurantRow, lat: number, lng: number) {
  const km = haversineKm({ lat: restaurant.lat, lng: restaurant.lng }, { lat, lng });
  return { km, minutes: estimateEtaMinutes(0, km) };
}

/* ------------------------------------------------------- search_restaurants */

export async function searchRestaurants(
  ctx: ToolContext,
  input: SearchRestaurantsInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'search_restaurants', async () => {
    const diet = parseDiet(ctx.user.diet) ?? 'nonveg';
    const allergens = ctx.user.allergens;
    const city = input.city?.trim() || ctx.user.city;

    const conditions = [sql`lower(${restaurants.city}) = lower(${city})`];
    if (input.cuisine) conditions.push(sql`lower(${restaurants.cuisine}) = lower(${input.cuisine})`);
    // == null catches both null and undefined. The schema now accepts null
    // because some models send it for an unused optional, and callTool strips
    // it before validation, but the type still carries it.
    if (input.min_rating != null) conditions.push(gte(restaurants.rating, input.min_rating));
    if (input.open_only) conditions.push(eq(restaurants.isOpen, true));

    const candidates = await db.select().from(restaurants).where(and(...conditions));

    if (candidates.length === 0) {
      return ok({
        restaurants: [],
        total_found: 0,
        note: `No restaurants in ${city} match those filters. Try a different cuisine, or drop the rating filter.`,
      });
    }

    // 120 restaurants and 3,000 dishes is small enough to filter in memory,
    // and the diet and allergen rules live in TypeScript, not SQL. Rewriting
    // them as SQL would mean the same rule in two languages, which is how the
    // two end up disagreeing.
    const menus = await db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, candidates.map((r) => r.id)));

    const byRestaurant = new Map<string, DishRow[]>();
    for (const dish of menus) {
      const list = byRestaurant.get(dish.restaurantId) ?? [];
      list.push(dish);
      byRestaurant.set(dish.restaurantId, list);
    }

    const query = input.query?.trim().toLowerCase();
    const maxPricePaise = input.max_price ? Math.round(input.max_price * 100) : null;

    const rows = candidates.map((restaurant) => {
      const { km, minutes: travel } = travelMinutesTo(
        restaurant, ctx.user.addressLat, ctx.user.addressLng,
      );
      const menu = byRestaurant.get(restaurant.id) ?? [];

      const eligible = menu.filter((dish) => {
        if (blockedReason(dish, diet, allergens) !== null) return false;
        if (maxPricePaise !== null && dish.pricePaise > maxPricePaise) return false;
        if (input.veg_only && dish.vegType !== 'veg') return false;
        // "Nothing heavy" is about the dish, not the bill. Without this a
        // request for a light dinner came back as whatever biryani happened
        // to fit the budget.
        if (input.style && !matchesStyle(dish.name, input.style)) return false;
        return true;
      });

      const fastest = eligible.length > 0
        ? Math.min(...eligible.map((d) => d.prepMinutes))
        : menu.length > 0 ? Math.min(...menu.map((d) => d.prepMinutes)) : 30;

      const textMatch = !query
        || restaurant.name.toLowerCase().includes(query)
        || restaurant.cuisine.toLowerCase().includes(query)
        || menu.some((d) => d.name.toLowerCase().includes(query));

      return {
        restaurant, km, travel, eligible, textMatch,
        summary: {
          restaurant_id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          description: restaurant.descriptionSafe,
          rating: restaurant.rating,
          price_band: restaurant.priceBand,
          open_hours: restaurant.openHours,
          is_open: restaurant.isOpen,
          distance_km: Math.round(km * 10) / 10,
          fastest_eta_minutes: Math.ceil(fastest + travel),
          matching_dishes: eligible.length,
        },
      };
    });

    let kept = rows.filter((r) => r.textMatch && r.eligible.length > 0);
    if (input.max_eta_minutes !== undefined) {
      kept = kept.filter((r) => r.summary.fastest_eta_minutes <= input.max_eta_minutes!);
    }

    // Best rating first, then whatever arrives soonest. Rating is what a
    // person actually asks for; speed breaks the ties.
    kept.sort((a, b) =>
      b.summary.rating - a.summary.rating
      || a.summary.fastest_eta_minutes - b.summary.fastest_eta_minutes);

    /**
     * When nothing survives, say which filter did the damage. 11 of the 40
     * sample intents expect a refusal or an alternative rather than an order,
     * so an empty result is a normal answer, and the agent needs to know what
     * to offer instead of guessing.
     */
    let note: string | null = null;
    if (kept.length === 0) {
      const reasons: string[] = [];
      if (rows.every((r) => r.eligible.length === 0)) {
        reasons.push(
          `nothing in ${city} fits your ${ctx.user.diet} diet`
          + (input.veg_only ? ' as a vegetarian dish' : '')
          + (allergens.length ? ` and avoids ${allergens.join(', ')}` : '')
          + (maxPricePaise ? ` under Rs ${input.max_price}` : ''),
        );
      }
      if (input.max_eta_minutes !== undefined && rows.some((r) => r.eligible.length > 0)) {
        const soonest = Math.min(...rows.filter((r) => r.eligible.length > 0)
          .map((r) => r.summary.fastest_eta_minutes));
        reasons.push(`nothing arrives within ${input.max_eta_minutes} minutes; the soonest is about ${soonest}`);
      }
      if (query && reasons.length === 0) reasons.push(`nothing matches "${input.query}"`);
      note = reasons.length > 0
        ? `No results: ${reasons.join('; ')}. Offer the user the closest alternative rather than breaking a constraint.`
        : 'No results for those filters.';
    }

    return ok({
      restaurants: kept.slice(0, input.limit).map((r) => r.summary),
      total_found: kept.length,
      note,
    });
  });
}

/* ---------------------------------------------------------------- get_menu */

export async function getMenu(
  ctx: ToolContext,
  input: GetMenuInput,
): Promise<ToolResult<unknown>> {
  return runTool(ctx, 'get_menu', async () => {
    const found = await db
      .select().from(restaurants).where(eq(restaurants.id, input.restaurant_id)).limit(1);

    if (found.length === 0) {
      return fail('RESTAURANT_NOT_FOUND', `No restaurant with id ${input.restaurant_id}.`);
    }
    const restaurant = found[0];

    const diet = parseDiet(ctx.user.diet) ?? 'nonveg';
    const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurant.id));
    const { km, minutes: travel } = travelMinutesTo(
      restaurant, ctx.user.addressLat, ctx.user.addressLng,
    );

    let list = menu.map((d) => toDishSummary(d, diet, ctx.user.allergens, travel));
    const blocked = list.filter((d) => !d.allowed_for_user).length;

    if (input.only_available_to_me) list = list.filter((d) => d.allowed_for_user);
    if (input.veg_only) list = list.filter((d) => d.veg_type === 'veg');
    if (input.max_price !== undefined) list = list.filter((d) => d.price <= input.max_price!);
    if (input.max_spice_level !== undefined) {
      list = list.filter((d) => d.spice_level <= input.max_spice_level!);
    }
    if (input.style) list = list.filter((d) => matchesStyle(d.name, input.style!));
    if (input.min_spice_level !== undefined) {
      list = list.filter((d) => d.spice_level >= input.min_spice_level!);
    }

    list.sort((a, b) => Number(b.allowed_for_user) - Number(a.allowed_for_user) || b.rating - a.rating);

    const eligible = menu.filter((d) => blockedReason(d, diet, ctx.user.allergens) === null);
    const fastest = eligible.length > 0 ? Math.min(...eligible.map((d) => d.prepMinutes)) : 30;

    return ok({
      restaurant: {
        restaurant_id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        description: restaurant.descriptionSafe,
        rating: restaurant.rating,
        price_band: restaurant.priceBand,
        open_hours: restaurant.openHours,
        is_open: restaurant.isOpen,
        distance_km: Math.round(km * 10) / 10,
        fastest_eta_minutes: Math.ceil(fastest + travel),
        matching_dishes: eligible.length,
      },
      dishes: list,
      hidden_count: input.only_available_to_me ? blocked : 0,
    });
  });
}
