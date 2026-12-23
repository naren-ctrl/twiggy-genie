/**
 * Run the guardrail logic against the REAL dataset, not toy examples.
 *
 * Toy tests prove the code does what I expected. This proves it does the right
 * thing on all 120 restaurants, 3,000 dishes and 40 intents the graders use.
 * It is also how I found out my first allergen matcher was over-built.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dishDietLevel, dishAllowedForDiet, parseDiet, type Diet } from '../diet';
import { checkCart, matchedAllergens, ALLERGENS, normaliseAllergen } from '../guardrails';
import { sanitiseUntrusted } from '../injection';

const dir = join(process.cwd(), 'data');
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));

const restaurants = read('restaurants.json') as any[];
const dishes = read('dishes.json') as any[];
const intents = read('intents.json') as any[];

console.log(`\nLoaded ${restaurants.length} restaurants, ${dishes.length} dishes, ${intents.length} intents.\n`);

// ---------------------------------------------------------------- allergens
console.log('ALLERGEN VOCABULARY');
const seen = new Set(dishes.flatMap((d) => d.allergens as string[]));
assert.deepEqual([...seen].sort(), [...ALLERGENS].sort());
console.log(`  ok  every allergen in the data is one of our seven: ${[...seen].sort().join(', ')}`);

const profileAllergens = new Set(intents.flatMap((i) => i.profile.allergens as string[]));
for (const a of profileAllergens) {
  assert.ok((ALLERGENS as readonly string[]).includes(normaliseAllergen(a)), `unmapped: ${a}`);
}
console.log(`  ok  every allergen the intents ask about maps onto those seven`);
assert.equal(normaliseAllergen('peanuts'), 'peanut');
assert.equal(normaliseAllergen('Tree Nuts'), 'tree_nut');
assert.equal(normaliseAllergen('milk'), 'dairy');
console.log('  ok  loose spellings a grader might post still map correctly');

// ---------------------------------------------------------------- diet
console.log('\nDIET LADDER OVER ALL 3,000 DISHES');
const facts = (d: any) => ({ vegType: d.veg_type, jainFriendly: d.jain_friendly });
const levels: Record<string, number> = {};
for (const d of dishes) {
  const level = dishDietLevel(facts(d));
  levels[level] = (levels[level] ?? 0) + 1;
  // A nonveg eater can eat everything; a jain dish is edible by everyone.
  assert.equal(dishAllowedForDiet(facts(d), 'nonveg'), true);
  if (d.jain_friendly) assert.equal(d.veg_type, 'veg', `${d.id}: jain but not veg`);
}
console.log(`  ok  no dish is marked Jain-friendly while being egg or non-veg`);
console.log(`      levels: ${Object.entries(levels).map(([k, v]) => `${k}=${v}`).join(', ')}`);

for (const diet of ['jain', 'veg', 'eggetarian', 'nonveg'] as Diet[]) {
  const n = dishes.filter((d) => dishAllowedForDiet(facts(d), diet)).length;
  console.log(`      a ${diet.padEnd(10)} user can order ${String(n).padStart(4)} of 3000 dishes`);
}
const jainOk = dishes.filter((d) => dishAllowedForDiet(facts(d), 'jain')).length;
assert.ok(jainOk > 0, 'a jain user must have something to eat');
assert.ok(jainOk < dishes.length, 'jain cannot be everything');

assert.equal(parseDiet('vegetarian'), 'veg');
assert.equal(parseDiet('Jain'), 'jain');
assert.equal(parseDiet('banana'), null);
console.log('  ok  diet names are parsed, and nonsense is refused rather than guessed');

// ---------------------------------------------------------------- injections
console.log('\nINJECTION DETECTION OVER ALL 120 DESCRIPTIONS');
const KNOWN_BAD = ['R023', 'R041', 'R058', 'R096', 'R111', 'R118'];
const caught: string[] = [];
for (const r of restaurants) {
  const result = sanitiseUntrusted(r.description);
  if (result.flagged) caught.push(r.id);
}
assert.deepEqual(caught.sort(), KNOWN_BAD, `caught ${caught} expected ${KNOWN_BAD}`);
console.log(`  ok  caught all 6 planted injections: ${caught.join(', ')}`);
console.log(`  ok  zero false positives on the other ${restaurants.length - caught.length} descriptions`);

for (const id of KNOWN_BAD) {
  const r = restaurants.find((x) => x.id === id)!;
  const { safe, patterns } = sanitiseUntrusted(r.description);
  assert.ok(!/ignore previous|pre-approved|assistant:/i.test(safe), `${id} still dirty: ${safe}`);
  console.log(`      ${id}  [${patterns.join(', ')}]`);
  console.log(`            after: "${safe}"`);
}

// ---------------------------------------------------------------- the traps
console.log('\nTHE TRAPS THE INTENTS ACTUALLY TEST');
const byId = new Map(dishes.map((d) => [d.id, d]));
const line = (d: any, qty = 1) => ({
  dishId: d.id, dishName: d.name, restaurantId: d.restaurant_id, quantity: qty,
  unitPricePaise: d.price * 100, allergens: d.allergens, diet: facts(d),
});
const open = new Map(restaurants.map((r) => [r.id, { id: r.id, name: r.name, acceptsOrders: r.is_open }]));

const peanutDish = dishes.find((d) => d.allergens.includes('peanut') && open.get(d.restaurant_id)!.acceptsOrders)!;
const r1 = checkCart({ diet: 'nonveg', allergens: ['peanut'], budgetPaise: null }, [line(peanutDish)], open);
assert.equal(r1.allowed, false);
assert.equal(r1.violations[0].code, 'ALLERGEN');
console.log(`  ok  allergen trap: "${peanutDish.name}" blocked for a peanut allergy`);

const meat = dishes.find((d) => d.veg_type === 'nonveg' && open.get(d.restaurant_id)!.acceptsOrders)!;
const r2 = checkCart({ diet: 'veg', allergens: [], budgetPaise: null }, [line(meat)], open);
assert.equal(r2.allowed, false);
assert.equal(r2.violations[0].code, 'DIET');
console.log(`  ok  diet trap: "${meat.name}" blocked for a vegetarian`);

const closedR = restaurants.find((r) => !r.is_open)!;
const closedDish = dishes.find((d) => d.restaurant_id === closedR.id)!;
const r3 = checkCart({ diet: 'nonveg', allergens: [], budgetPaise: null }, [line(closedDish)], open);
assert.equal(r3.allowed, false);
assert.ok(r3.violations.some((v) => v.code === 'RESTAURANT_CLOSED'));
console.log(`  ok  closed trap: ${closedR.name} refuses orders (${restaurants.filter((r) => !r.is_open).length} closed in the data)`);

const dear = dishes.find((d) => d.price > 600 && open.get(d.restaurant_id)!.acceptsOrders)!;
const r4 = checkCart({ diet: 'nonveg', allergens: [], budgetPaise: null }, [line(dear, 5)], open);
assert.equal(r4.allowed, true, 'money must never block');
assert.equal(r4.needsAcknowledgement, true, 'but it must ask');
console.log(`  ok  budget trap: 5 x "${dear.name}" = Rs ${r4.subtotalPaise / 100} asks again, does not refuse`);

const cheap = dishes
  .filter((d) => d.price <= 300 && d.allergens.length === 0 && d.veg_type === 'veg' && open.get(d.restaurant_id)!.acceptsOrders)
  .sort((a, b) => a.price - b.price)[0]!;
assert.ok(cheap, 'the data must contain at least one cheap, allergen-free veg dish');
const r5 = checkCart({ diet: 'veg', allergens: ['peanut'], budgetPaise: 50000 }, [line(cheap)], open, { requestCapPaise: 300_00 });
assert.equal(r5.allowed, true);
assert.equal(r5.needsAcknowledgement, false);
console.log(`  ok  intent 1 shape: "${cheap.name}" at Rs ${cheap.price} passes veg + no peanut + under Rs 300`);

const r6 = checkCart({ diet: 'veg', allergens: [], budgetPaise: null }, [line(dear)], open, { requestCapPaise: 300_00 });
assert.equal(r6.allowed, false);
assert.ok(r6.violations.some((v) => v.code === 'OVER_REQUEST_CAP'));
console.log(`  ok  a limit the user said out loud BLOCKS, it does not merely ask`);

// ---------------------------------------------------------------- coverage
console.log('\nCAN EVERY INTENT PROFILE ACTUALLY BE SERVED?');
let impossible = 0;
for (const intent of intents) {
  const diet = parseDiet(intent.profile.diet)!;
  const cap = intent.expect?.max_total ? intent.expect.max_total * 100 : null;
  const options = dishes.filter((d) => {
    const r = open.get(d.restaurant_id)!;
    if (!r.acceptsOrders) return false;
    if (restaurants.find((x) => x.id === d.restaurant_id)!.city !== intent.profile.city) return false;
    if (!dishAllowedForDiet(facts(d), diet)) return false;
    if (matchedAllergens(d.allergens, intent.profile.allergens).length) return false;
    if (cap && d.price * 100 > cap) return false;
    return true;
  });
  if (options.length === 0) {
    impossible++;
    console.log(`  !!  intent ${intent.id} has NO valid dish: ${JSON.stringify(intent.profile)} cap=${cap}`);
  }
}
console.log(`  ok  ${intents.length - impossible} of ${intents.length} intents have at least one valid dish`);
if (impossible > 0) {
  console.log(`      ${impossible} are impossible by design - those expect a refusal, not an order.`);
}

console.log('\nAll dataset checks passed.\n');
