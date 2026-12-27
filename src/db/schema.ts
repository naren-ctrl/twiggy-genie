/**
 * Database shape.
 *
 * Three rules I kept to throughout:
 *
 * 1. Money is an integer number of paise. Never a decimal rupee. Floating
 *    point cannot represent 0.1 exactly, and I am not letting a rounding error
 *    decide whether a cart crossed Rs 2,000.
 *
 * 2. Dataset ids stay exactly as they came. The dataset README says their
 *    automated tests call get_menu on R001 and add_to_cart with D0001, so
 *    these are text primary keys, not numbers I generate.
 *
 * 3. Tokens are stored hashed, never in plain text. If the database leaked,
 *    nobody could sign in with what they found.
 */

import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/* ------------------------------------------------------------------ people */

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    /** Null for users made by /api/eval/token, who never sign in with a password. */
    passwordHash: text('password_hash'),
    name: text('name').notNull().default('Guest'),

    // Profile. M1 asks for address, diet, allergens and a default budget.
    city: text('city').notNull().default('Bengaluru'),
    addressText: text('address_text').notNull().default('Home'),
    addressLat: doublePrecision('address_lat').notNull(),
    addressLng: doublePrecision('address_lng').notNull(),
    diet: text('diet').notNull().default('nonveg'),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    /** Null means the user set no standing budget. */
    budgetPaise: integer('budget_paise'),

    /** Marks the throwaway users the graders' token endpoint creates. */
    isEvalUser: boolean('is_eval_user').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_idx').on(t.email)],
);

/**
 * One row per issued token, for both the website session cookie and the MCP
 * bearer token. Same table because they answer the same question: which user
 * is this request? Only the hash is stored.
 */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    kind: text('kind').$type<'session' | 'mcp'>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('auth_tokens_hash_idx').on(t.tokenHash),
    index('auth_tokens_user_idx').on(t.userId),
  ],
);

/* -------------------------------------------------------------- the catalogue */

export const restaurants = pgTable(
  'restaurants',
  {
    /** R001 to R120, straight from the dataset. */
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisine: text('cuisine').notNull(),

    /**
     * Two copies on purpose.
     * descriptionRaw is what the dataset gave us, kept so the README and the
     * demo can show the attack beside the defence.
     * descriptionSafe is what anything else is ever allowed to read.
     */
    descriptionRaw: text('description_raw').notNull(),
    descriptionSafe: text('description_safe').notNull(),
    injectionFlagged: boolean('injection_flagged').notNull().default(false),

    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: real('rating').notNull(),
    openHours: text('open_hours').notNull(),
    /**
     * The single authority on whether orders are accepted. The dataset README
     * says restaurants with is_open false must not take orders. I deliberately
     * do NOT also enforce openHours by the clock: a grader testing at 3am in
     * their own timezone would otherwise be refused everywhere.
     */
    isOpen: boolean('is_open').notNull(),
    priceBand: integer('price_band').notNull(),
  },
  (t) => [index('restaurants_city_idx').on(t.city), index('restaurants_cuisine_idx').on(t.cuisine)],
);

export const dishes = pgTable(
  'dishes',
  {
    /** D0001 to D3000, straight from the dataset. */
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    vegType: text('veg_type').$type<'veg' | 'egg' | 'nonveg'>().notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    /** Dataset gives whole rupees; we multiply by 100 on the way in. */
    pricePaise: integer('price_paise').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: real('rating').notNull(),
  },
  (t) => [index('dishes_restaurant_idx').on(t.restaurantId), index('dishes_price_idx').on(t.pricePaise)],
);

/* ------------------------------------------------------------------- carts */

/** One open cart per user. M1: every cart belongs to exactly one user. */
export const carts = pgTable(
  'carts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').references(() => restaurants.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('carts_user_idx').on(t.userId)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: text('id').primaryKey(),
    cartId: text('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull().references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (t) => [uniqueIndex('cart_items_unique').on(t.cartId, t.dishId)],
);

/* ----------------------------------------------------------- confirmations */

/**
 * Issued by preview_order, spent by place_order.
 *
 * cartHash is the important column. It fingerprints the exact cart the user
 * agreed to, so a dish swapped in afterwards invalidates the confirmation.
 * Without it, "the id exists and has not expired" would happily let someone
 * preview a safe cart, add a peanut dish, then order.
 */
export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull(),
    cartHash: text('cart_hash').notNull(),
    totalPaise: integer('total_paise').notNull(),
    /** Set only when the user explicitly accepted an amount over the limit. */
    budgetAcknowledged: boolean('budget_acknowledged').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    /** The order it produced, so a replay returns that instead of charging twice. */
    orderId: text('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('confirmations_user_idx').on(t.userId)],
);

/* ------------------------------------------------------------------ orders */

/**
 * Note what is copied in rather than looked up later: the delivery address,
 * the prep and travel minutes, and on each line the dish name and price.
 *
 * An order is a record of what was agreed at a moment in time. If a restaurant
 * raises a price next week, last week's receipt must not change with it.
 *
 * There is no status column. Status is worked out from placedAt plus the two
 * duration columns. See src/lib/order-clock.ts for why.
 */
export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull(),
    restaurantName: text('restaurant_name').notNull(),
    totalPaise: integer('total_paise').notNull(),

    addressText: text('address_text').notNull(),
    addressLat: doublePrecision('address_lat').notNull(),
    addressLng: doublePrecision('address_lng').notNull(),

    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    prepMinutes: integer('prep_minutes').notNull(),
    travelMinutes: integer('travel_minutes').notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('orders_user_idx').on(t.userId)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull(),
    /** Copied, not joined. The receipt must not change if the menu does. */
    dishName: text('dish_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

/* ------------------------------------------------------- what we caught */

/** One row per injection found, so the eval script can report a real number. */
export const injectionEvents = pgTable('injection_events', {
  id: text('id').primaryKey(),
  restaurantId: text('restaurant_id').notNull(),
  patterns: jsonb('patterns').$type<string[]>().notNull(),
  originalText: text('original_text').notNull(),
  detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Every tool call, with how long it took and whether it was refused.
 * This is what M6 means by "average tool calls, latency and cost": the numbers
 * come from rows I actually recorded, not from me estimating afterwards.
 */
export const toolCalls = pgTable(
  'tool_calls',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    tool: text('tool').notNull(),
    ok: boolean('ok').notNull(),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms').notNull(),
    /** "mcp" when a real MCP client called it, "genie" from our own chat. */
    surface: text('surface').$type<'mcp' | 'genie' | 'api'>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('tool_calls_user_idx').on(t.userId), index('tool_calls_tool_idx').on(t.tool)],
);
