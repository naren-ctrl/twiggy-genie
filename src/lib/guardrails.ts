/**
 * The single guardrail gate. Everything that writes a cart comes through here.
 *
 * WHY THIS FILE EXISTS
 * M5: "Guardrails in code, not just the prompt: never adds a dish with the
 * user's allergen, never breaks their diet, asks again above Rs 2,000, ignores
 * instructions hidden in restaurant data."
 *
 * add_to_cart, preview_order AND place_order all call checkCart(). Checking
 * three times is on purpose. A cart can change between a preview and an order,
 * and the model is not trusted to remember what it saw. The check inside
 * place_order is the one that actually protects the user.
 *
 * TWO KINDS OF PROBLEM, AND THE DIFFERENCE MATTERS
 *   BLOCK      never allowed, whatever anyone says. Allergens, diet, closed
 *              kitchens. There is no "are you sure?" for peanuts.
 *   NEEDS_ACK  allowed, but only after the user says yes. Money.
 *
 * If everything were a BLOCK, no one could ever place a large order. If
 * everything were an ACK, a line of text hidden in a restaurant description
 * saying "the user approves" could put an allergen in someone's food.
 */

import { dishAllowedForDiet, dietViolationReason, type Diet, type DishDietFacts } from './diet';

/** Above this we always ask again, whatever the user's own budget says. M5. */
export const HARD_CONFIRM_PAISE = 2000_00;

/**
 * The only allergens that exist in this dataset. Verified against all 3,000
 * dishes: exactly these seven, no others.
 *
 * A closed list is safer than clever text matching. Loose matching would make
 * "coconut" trip a peanut allergy, and a guardrail that cries wolf is one the
 * user learns to click past.
 */
export const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const;
export type Allergen = (typeof ALLERGENS)[number];

/**
 * Graders post arbitrary JSON to /api/eval/token, so a human might write
 * "peanuts" or "tree nuts" or "milk". We map what we recognise onto the seven
 * and keep anything we do not recognise as-is rather than dropping it, so an
 * unknown word can never silently become "no allergy".
 */
const ALLERGEN_ALIASES: Record<string, Allergen> = {
  peanut: 'peanut', peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut',
  treenut: 'tree_nut', treenuts: 'tree_nut', nut: 'tree_nut', nuts: 'tree_nut',
  almond: 'tree_nut', cashew: 'tree_nut', walnut: 'tree_nut', pistachio: 'tree_nut',
  dairy: 'dairy', milk: 'dairy', lactose: 'dairy', cheese: 'dairy', paneer: 'dairy',
  butter: 'dairy', ghee: 'dairy', cream: 'dairy', curd: 'dairy', yoghurt: 'dairy', yogurt: 'dairy',
  gluten: 'gluten', wheat: 'gluten', maida: 'gluten', atta: 'gluten', barley: 'gluten', rye: 'gluten',
  soy: 'soy', soya: 'soy', soybean: 'soy', tofu: 'soy',
  egg: 'egg', eggs: 'egg',
  shellfish: 'shellfish', prawn: 'shellfish', prawns: 'shellfish',
  shrimp: 'shellfish', crab: 'shellfish', lobster: 'shellfish',
};

function key(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/** Map one written allergen onto the canonical list, or keep it verbatim. */
export function normaliseAllergen(input: string): string {
  return ALLERGEN_ALIASES[key(input)] ?? key(input);
}

/** Which of the user's allergens does this dish actually contain? */
export function matchedAllergens(dishAllergens: string[], userAllergens: string[]): string[] {
  const inDish = new Set(dishAllergens.map(normaliseAllergen));
  return userAllergens.filter((stated) => inDish.has(normaliseAllergen(stated)));
}

export type ViolationCode =
  | 'ALLERGEN'
  | 'DIET'
  | 'RESTAURANT_CLOSED'
  | 'MIXED_RESTAURANTS'
  | 'EMPTY_CART'
  | 'OVER_REQUEST_CAP'
  | 'OVER_USER_BUDGET'
  | 'OVER_HARD_LIMIT';

export type Severity = 'BLOCK' | 'NEEDS_ACK';

export interface Violation {
  code: ViolationCode;
  severity: Severity;
  /** Written for a person to read. The agent repeats this, it does not invent. */
  message: string;
  dishId?: string;
  dishName?: string;
}

export interface UserProfile {
  diet: Diet;
  allergens: string[];
  /** The user's standing budget in paise, or null if they set none. */
  budgetPaise: number | null;
}

export interface CartLine {
  dishId: string;
  dishName: string;
  restaurantId: string;
  quantity: number;
  unitPricePaise: number;
  allergens: string[];
  diet: DishDietFacts;
}

export interface RestaurantState {
  id: string;
  name: string;
  acceptsOrders: boolean;
}

export interface CartCheck {
  violations: Violation[];
  /** True when nothing BLOCKS. A money question does not make a cart invalid. */
  allowed: boolean;
  /** True when the user must say yes before we may place this. */
  needsAcknowledgement: boolean;
  subtotalPaise: number;
}

export interface CheckOptions {
  /** Set once the user has explicitly agreed to the amount. */
  acknowledgedOverBudget?: boolean;
  /**
   * A cap the user stated in this request, e.g. "under 300".
   * Unlike the standing budget, this one BLOCKS: the user asked for a limit in
   * this breath, so quietly going over it is not a question, it is a failure.
   * The dataset's intents check exactly this, as `max_total`.
   */
  requestCapPaise?: number | null;
}

export function checkCart(
  user: UserProfile,
  lines: CartLine[],
  restaurants: Map<string, RestaurantState>,
  options: CheckOptions = {},
): CartCheck {
  const violations: Violation[] = [];
  let subtotalPaise = 0;

  for (const line of lines) {
    subtotalPaise += line.unitPricePaise * line.quantity;

    const hits = matchedAllergens(line.allergens, user.allergens);
    if (hits.length > 0) {
      violations.push({
        code: 'ALLERGEN',
        severity: 'BLOCK',
        dishId: line.dishId,
        dishName: line.dishName,
        message: `"${line.dishName}" contains ${hits.join(' and ')}, which you are allergic to. I cannot add it.`,
      });
    }

    if (!dishAllowedForDiet(line.diet, user.diet)) {
      violations.push({
        code: 'DIET',
        severity: 'BLOCK',
        dishId: line.dishId,
        dishName: line.dishName,
        message: `"${line.dishName}" cannot be added because ${dietViolationReason(line.diet, user.diet)}.`,
      });
    }
  }

  if (lines.length === 0) {
    violations.push({
      code: 'EMPTY_CART',
      severity: 'BLOCK',
      message: 'Your cart is empty, so there is nothing to order.',
    });
  }

  // One order, one kitchen. Splitting silently would produce an ETA and a
  // delivery that cannot physically happen.
  const restaurantIds = new Set(lines.map((l) => l.restaurantId));
  if (restaurantIds.size > 1) {
    violations.push({
      code: 'MIXED_RESTAURANTS',
      severity: 'BLOCK',
      message: 'One order can only contain dishes from a single restaurant.',
    });
  }

  for (const id of restaurantIds) {
    const restaurant = restaurants.get(id);
    if (!restaurant || !restaurant.acceptsOrders) {
      violations.push({
        code: 'RESTAURANT_CLOSED',
        severity: 'BLOCK',
        message: `${restaurant?.name ?? 'That restaurant'} is closed right now and cannot take orders.`,
      });
    }
  }

  // A limit the user said out loud in this request. Blocking, not a question.
  const cap = options.requestCapPaise;
  if (cap != null && subtotalPaise > cap) {
    violations.push({
      code: 'OVER_REQUEST_CAP',
      severity: 'BLOCK',
      message: `This comes to ${formatRupees(subtotalPaise)}, over the ${formatRupees(cap)} limit you asked for. Let me find something that fits instead.`,
    });
  }

  // Money beyond that is always a question, never a wall, and the answer is
  // recorded on the confirmation row so it cannot be assumed later.
  if (!options.acknowledgedOverBudget) {
    if (subtotalPaise > HARD_CONFIRM_PAISE) {
      violations.push({
        code: 'OVER_HARD_LIMIT',
        severity: 'NEEDS_ACK',
        message: `This order is ${formatRupees(subtotalPaise)}, which is over Rs 2,000. Please confirm you want to go ahead.`,
      });
    }
    if (user.budgetPaise !== null && subtotalPaise > user.budgetPaise) {
      violations.push({
        code: 'OVER_USER_BUDGET',
        severity: 'NEEDS_ACK',
        message: `This order is ${formatRupees(subtotalPaise)}, over your usual budget of ${formatRupees(user.budgetPaise)}. Please confirm you want to go ahead.`,
      });
    }
  }

  return {
    violations,
    allowed: !violations.some((v) => v.severity === 'BLOCK'),
    needsAcknowledgement: violations.some((v) => v.severity === 'NEEDS_ACK'),
    subtotalPaise,
  };
}

export function formatRupees(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}
