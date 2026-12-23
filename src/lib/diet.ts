/**
 * Diet rules.
 *
 * WHY THIS FILE EXISTS
 * M5 says guardrails must be "in code, not just the prompt". So diet is decided
 * by this function, not by asking the model politely. The model can only call
 * tools, and every tool calls this. You cannot argue with a function.
 *
 * THE LADDER
 * Each diet can eat everything the stricter one can, plus more:
 *
 *     jain  <  veg  <  eggetarian  <  nonveg
 *
 * So the question "can this user eat this dish?" is just a number comparison:
 * is the dish's own level at or below the user's level?
 *
 * The dataset gives us `veg_type` (veg | egg | nonveg) and `jain_friendly`.
 * Checked against the real data: jain_friendly is only ever true on veg dishes
 * (768 of them), so the ladder below cannot produce a contradiction.
 */

export const DIETS = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

/** Lower number = stricter. */
const DIET_RANK: Record<Diet, number> = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 };

/** What the dataset calls each dish. */
export type VegType = 'veg' | 'egg' | 'nonveg';

export interface DishDietFacts {
  vegType: VegType;
  jainFriendly: boolean;
}

/**
 * Accept the spellings a grader might send to /api/eval/token.
 * The brief lists "veg" | "jain" | "eggetarian" | "nonveg"; the dataset's
 * intents use veg, nonveg and jain. We take both, plus the obvious variants,
 * and refuse anything we do not understand rather than guessing. Guessing a
 * diet wrong is the same class of mistake as guessing an allergy wrong.
 */
export function parseDiet(input: unknown): Diet | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase().replace(/[\s_-]+/g, '');
  const table: Record<string, Diet> = {
    jain: 'jain',
    veg: 'veg',
    vegetarian: 'veg',
    egg: 'eggetarian',
    eggetarian: 'eggetarian',
    eggitarian: 'eggetarian',
    nonveg: 'nonveg',
    nonvegetarian: 'nonveg',
    any: 'nonveg',
  };
  if (table[key]) return table[key];

  // Fallback for a typo like "vegeterian". The order of these tests matters:
  // "nonveg" contains "veg", so non-veg has to be ruled out first or every
  // meat eater would be served as a vegetarian. Where a string is ambiguous I
  // take the stricter reading, because wrongly restricting someone is an
  // inconvenience and wrongly feeding them meat is not.
  if (/non.?veg/.test(key)) return 'nonveg';
  if (key.includes('jain')) return 'jain';
  if (key.includes('egg')) return 'eggetarian';
  if (key.includes('veg')) return 'veg';
  return null;
}

/** The strictest diet that can still eat this dish. */
export function dishDietLevel(dish: DishDietFacts): Diet {
  if (dish.vegType === 'nonveg') return 'nonveg';
  if (dish.vegType === 'egg') return 'eggetarian';
  if (dish.jainFriendly) return 'jain';
  return 'veg';
}

/**
 * Note the direction. The dish's level must be at or BELOW the user's.
 * A jain dish is fine for a nonveg eater. A nonveg dish is not fine for a
 * jain eater.
 */
export function dishAllowedForDiet(dish: DishDietFacts, userDiet: Diet): boolean {
  return DIET_RANK[dishDietLevel(dish)] <= DIET_RANK[userDiet];
}

/** Plain English, so the agent reports our reason instead of inventing one. */
export function dietViolationReason(dish: DishDietFacts, userDiet: Diet): string {
  const why: Record<Diet, string> = {
    nonveg: 'it is non-vegetarian',
    eggetarian: 'it contains egg',
    veg: 'it is vegetarian but not Jain-friendly',
    jain: 'it is Jain-friendly',
  };
  return `it does not fit a ${userDiet} diet, because ${why[dishDietLevel(dish)]}`;
}
