/**
 * GET /api/restaurants/:id/menu
 *
 * Commerce API menu. Filters: veg, max_price, max_spice, min_spice, style,
 * available (only dishes this user can eat).
 */
import { readParams, runCatalogue } from '@/lib/rest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = readParams(request.url);
  return runCatalogue(request, 'get_menu', {
    restaurant_id: id,
    veg_only: p.flag('veg'),
    max_price: p.number('max_price'),
    max_spice_level: p.number('max_spice'),
    min_spice_level: p.number('min_spice'),
    style: p.text('style'),
    only_available_to_me: p.flag('available'),
  });
}
