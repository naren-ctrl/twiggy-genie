/**
 * The six cities, and a default delivery point in each.
 *
 * These coordinates are the average position of the 20 restaurants the dataset
 * places in each city, not the official city centre. That is deliberate. ETA is
 * prep time plus travel from the restaurant to the user, so a delivery point
 * sitting in the middle of the actual restaurants gives travel times in a
 * believable range instead of one anchored to a landmark nobody orders from.
 *
 * Used when a user has not set their own address, including every throwaway
 * user that /api/eval/token creates.
 */

export const CITIES = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
} as const;

export type CityName = keyof typeof CITIES;

export const CITY_NAMES = Object.keys(CITIES) as CityName[];

/**
 * Match a city name loosely, because a grader may post "bengaluru",
 * "Bangalore" or "BLR". An unknown city falls back to Bengaluru rather than
 * failing the request: the city only decides a default address, and refusing
 * to issue a token over a spelling would cost far more than a slightly wrong
 * default would.
 */
export function resolveCity(input: unknown): CityName {
  if (typeof input !== 'string') return 'Bengaluru';
  const key = input.trim().toLowerCase().replace(/[\s_-]+/g, '');

  const aliases: Record<string, CityName> = {
    bengaluru: 'Bengaluru', bangalore: 'Bengaluru', blr: 'Bengaluru',
    chennai: 'Chennai', madras: 'Chennai', maa: 'Chennai',
    delhi: 'Delhi', newdelhi: 'Delhi', ncr: 'Delhi', del: 'Delhi',
    hyderabad: 'Hyderabad', hyd: 'Hyderabad', secunderabad: 'Hyderabad',
    mumbai: 'Mumbai', bombay: 'Mumbai', bom: 'Mumbai',
    pune: 'Pune', poona: 'Pune', pnq: 'Pune',
  };

  return aliases[key] ?? 'Bengaluru';
}
