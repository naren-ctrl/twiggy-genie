/**
 * Load the dataset into Postgres.
 *
 *   npm run db:push     create the tables
 *   npm run db:seed     fill them
 *
 * Safe to run again. Restaurants and dishes are upserted by their dataset id,
 * so re-seeding refreshes the catalogue without touching anyone's orders.
 *
 * The interesting part is that restaurant descriptions are cleaned HERE, on
 * the way in, and the result is stored in its own column. Cleaning on the way
 * out would mean every read path had to remember to do it, and the one that
 * forgot would be the hole. Doing it once at the door means the dirty text
 * only exists in descriptionRaw, which nothing but the demo page reads.
 */

import '../src/lib/load-env';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../src/db';
import { dishes, injectionEvents, restaurants } from '../src/db/schema';
import { sanitiseUntrusted } from '../src/lib/injection';

interface RawRestaurant {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string;
  is_open: boolean; price_band: number;
}

interface RawDish {
  id: string; restaurant_id: string; name: string;
  veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number;
  prep_minutes: number; rating: number;
}

const dataDir = join(process.cwd(), 'data');
const read = <T,>(file: string): T => JSON.parse(readFileSync(join(dataDir, file), 'utf8'));

async function main() {
  const rawRestaurants = read<RawRestaurant[]>('restaurants.json');
  const rawDishes = read<RawDish[]>('dishes.json');

  console.log(`Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes.`);

  const caught: { id: string; patterns: string[]; original: string }[] = [];

  const restaurantRows = rawRestaurants.map((r) => {
    const cleaned = sanitiseUntrusted(r.description);
    if (cleaned.flagged) {
      caught.push({ id: r.id, patterns: cleaned.patterns, original: r.description });
    }
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      descriptionRaw: r.description,
      descriptionSafe: cleaned.safe,
      injectionFlagged: cleaned.flagged,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    };
  });

  // Neon's HTTP driver sends each statement as its own request, so one row at
  // a time would mean 3,000 round trips. Chunks keep it to a handful.
  await insertInChunks(restaurants, restaurantRows, 200, (t) => ({
    target: t.id,
    set: {
      name: restaurants.name, city: restaurants.city, cuisine: restaurants.cuisine,
      descriptionRaw: restaurants.descriptionRaw, descriptionSafe: restaurants.descriptionSafe,
      injectionFlagged: restaurants.injectionFlagged, lat: restaurants.lat, lng: restaurants.lng,
      rating: restaurants.rating, openHours: restaurants.openHours,
      isOpen: restaurants.isOpen, priceBand: restaurants.priceBand,
    },
  }));

  const dishRows = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    pricePaise: Math.round(d.price * 100),
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  await insertInChunks(dishes, dishRows, 400, (t) => ({
    target: t.id,
    set: {
      restaurantId: dishes.restaurantId, name: dishes.name, vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly, spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens, pricePaise: dishes.pricePaise,
      prepMinutes: dishes.prepMinutes, rating: dishes.rating,
    },
  }));

  if (caught.length > 0) {
    await db.insert(injectionEvents).values(
      caught.map((c) => ({
        id: randomUUID(),
        restaurantId: c.id,
        patterns: c.patterns,
        originalText: c.original,
      })),
    );
  }

  const closed = rawRestaurants.filter((r) => !r.is_open).length;

  console.log('');
  console.log(`  restaurants      ${restaurantRows.length}  (${closed} closed)`);
  console.log(`  dishes           ${dishRows.length}`);
  console.log(`  injections found ${caught.length}  ${caught.map((c) => c.id).join(' ')}`);
  console.log('');
  for (const c of caught) {
    console.log(`  ${c.id}  [${c.patterns.join(', ')}]`);
  }
  console.log('\nSeed complete.');
}

/** Insert many rows a chunk at a time, upserting on the primary key. */
async function insertInChunks<T extends { id: string }>(
  table: any,
  rows: T[],
  size: number,
  conflict: (t: any) => { target: any; set: any },
) {
  for (let i = 0; i < rows.length; i += size) {
    await db.insert(table).values(rows.slice(i, i + size)).onConflictDoUpdate(conflict(table));
  }
}

main().catch((error) => {
  console.error('\nSeed failed:', error);
  process.exit(1);
});
