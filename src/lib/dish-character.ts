/**
 * Is a dish light or hearty?
 *
 * WHY THIS EXISTS
 * "A light dinner, nothing heavy" is one of the three things the home page
 * invites people to ask, and it was doing nothing. The dataset has price,
 * spice, prep time, diet and allergens, and no notion at all of how heavy a
 * dish is. So the request fell through to whatever other filter was lying
 * around, usually the user's budget, and a request for a light dinner came
 * back as a biryani that happened to cost under ₹300. That is not a near
 * miss, it is the assistant ignoring the only word that mattered.
 *
 * WHY A TABLE AND NOT KEYWORDS
 * There are exactly 46 distinct dishes once the Regular/Large/Combo/Special
 * suffixes come off. At that size every one can be judged on its own, which
 * is both more accurate and more honest than a keyword rule that would call
 * "Paneer Tikka Salad" heavy because it contains paneer, or "Butter Chicken"
 * light because it does not say fried.
 *
 * A table is also arguable. Somebody can look at this list, disagree about
 * Masala Dosa, and change one line. A regular expression spread across a
 * filter is not open to that kind of inspection.
 */

export type DishCharacter = 'light' | 'hearty' | 'dessert';

/**
 * Light means a dinner that does not sit heavily: steamed, grilled, salad,
 * or a small plate. Hearty means rich, fried, or a full meal in itself.
 * Desserts are neither, and should not be the answer to "a light dinner".
 */
const CHARACTER: Record<string, DishCharacter> = {
  // Steamed, grilled and griddled
  'Idli Sambar': 'light',
  'Rava Upma': 'light',
  'Millet Khichdi': 'light',
  'Grilled Chicken Bowl': 'light',

  // Salads
  'Quinoa Salad': 'light',
  'Paneer Tikka Salad': 'light',
  'Sprouts Chaat': 'light',

  // Simple rice, eaten alone or as a small plate
  'Lemon Rice': 'light',
  'Jeera Rice': 'light',

  // Small street plates. Fried, but one portion is a snack, not a meal.
  'Pani Puri': 'light',
  'Bhel Puri': 'light',

  // Dosas sit between the two. A dosa is thin, but the potato filling and
  // the ghee make it a proper meal, so they are not offered as "light".
  'Masala Dosa': 'hearty',
  'Mysore Masala Dosa': 'hearty',
  'Medu Vada': 'hearty',

  // Rich gravies
  'Butter Chicken': 'hearty',
  'Paneer Butter Masala': 'hearty',
  'Dal Makhani': 'hearty',
  'Rogan Josh': 'hearty',
  'Kadai Paneer': 'hearty',
  'Chettinad Chicken': 'hearty',
  'Crab Masala': 'hearty',
  'Prawn Curry': 'hearty',
  'Kung Pao Chicken': 'hearty',
  'Chilli Paneer': 'hearty',
  'Veg Manchurian': 'hearty',

  // Biryani is a meal in itself, whatever is in it
  'Egg Biryani': 'hearty',
  'Mutton Biryani': 'hearty',
  'Hyderabadi Chicken Biryani': 'hearty',
  'Paneer Biryani': 'hearty',
  'Veg Dum Biryani': 'hearty',

  // Fried and filled
  'Fish Fry': 'hearty',
  'Egg Fried Rice': 'hearty',
  'Schezwan Fried Rice': 'hearty',
  'Veg Hakka Noodles': 'hearty',
  'Chole Bhature': 'hearty',
  'Aloo Paratha': 'hearty',
  'Pav Bhaji': 'hearty',
  'Vada Pav': 'hearty',
  'Dabeli': 'hearty',
  'Chicken Kathi Roll': 'hearty',

  // A thali is the whole dinner on one plate
  'Veg Thali (Coastal)': 'hearty',

  // Sweets
  'Gulab Jamun': 'dessert',
  'Rasmalai': 'dessert',
  'Chocolate Brownie': 'dessert',
  'Fruit Custard': 'dessert',
  'Peanut Chikki': 'dessert',
};

/**
 * Strip the portion suffix. The dataset names dishes "Fish Fry (Large)" and
 * "Fish Fry (Combo)", and a Large portion of a hearty dish is still hearty,
 * so the suffix carries no information for this question.
 *
 * "Veg Thali (Coastal)" is left alone, because there the bracket is part of
 * the dish rather than a size.
 */
export function baseDishName(name: string): string {
  return name.replace(/\s*\((Regular|Large|Combo|Special)\)\s*$/i, '').trim();
}

export function dishCharacter(name: string): DishCharacter | null {
  return CHARACTER[baseDishName(name)] ?? null;
}

/**
 * Does this dish suit what was asked for?
 *
 * A dish nobody has classified is allowed through rather than hidden. If a
 * new dish is added to the catalogue tomorrow, the worst outcome should be
 * that it is not filtered, never that it silently disappears from search.
 */
export function matchesStyle(name: string, style: 'light' | 'hearty'): boolean {
  const character = dishCharacter(name);
  if (character === null) return true;
  if (character === 'dessert') return false;
  return character === style;
}
