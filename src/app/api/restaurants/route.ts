/**
 * GET /api/restaurants
 *
 * Commerce API search. Filters: q, cuisine, city, veg, max_price, min_rating,
 * max_eta (minutes), style (light | hearty), limit.
 */
import { readParams, runCatalogue } from '@/lib/rest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const p = readParams(request.url);
  return runCatalogue(request, 'search_restaurants', {
    query: p.text('q'),
    cuisine: p.text('cuisine'),
    city: p.text('city'),
    veg_only: p.flag('veg'),
    max_price: p.number('max_price'),
    min_rating: p.number('min_rating'),
    max_eta_minutes: p.number('max_eta'),
    style: p.text('style'),
    limit: p.number('limit'),
  });
}
