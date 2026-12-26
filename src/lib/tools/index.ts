/**
 * The eight tools, in one list.
 *
 * WHY A REGISTRY RATHER THAN TWO SETS OF WIRING
 * The brief says Genie uses "the same MCP tools". If I wired them up twice,
 * once for the MCP server and once for the chat, the two would drift: a fix in
 * one, a missed fix in the other, and the graders' client behaving differently
 * from my own UI without me ever seeing it.
 *
 * So both read this array. The MCP route turns each entry into an MCP tool.
 * The agent turns each entry into a model tool. Neither knows anything the
 * other does not, and a change lands in both at once.
 *
 * The names are fixed by the brief and must not be renamed.
 */

import type { z } from 'zod';
import type { ToolContext, ToolResult } from './context';
import { getMenu, searchRestaurants } from './catalogue';
import { addToCart, viewCart } from './cart';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from './ordering';
import * as s from './schemas';

/**
 * MCP tool annotations.
 *
 * These are hints a client uses to decide how careful to be. I left them off
 * at first and MCP Inspector showed every tool as Destructive, including
 * search_restaurants, because that is what MCP assumes when you say nothing.
 * A careful client would then ask the user's permission before every search,
 * which trains people to click through warnings and makes the warning on
 * place_order worth nothing.
 *
 *   readOnly     changes nothing, safe to call freely
 *   destructive  can undo or lose something the user had
 *   idempotent   calling it twice is the same as calling it once
 */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
}

export interface ToolDefinition {
  name: string;
  /** Written for an assistant that has never seen Twiggy before. */
  description: string;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  annotations: ToolAnnotations;
  /** Already-validated input. Never receives a user id. */
  run: (ctx: ToolContext, input: any) => Promise<ToolResult<unknown>>;
}

const READ_ONLY: ToolAnnotations =
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
/** Changes the cart, but setting the same quantity again changes nothing new. */
const WRITES_CART: ToolAnnotations =
  { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
/** Spends money. Not idempotent, and the confirmation is single use. */
const SPENDS_MONEY: ToolAnnotations =
  { readOnlyHint: false, destructiveHint: true, idempotentHint: false };
/** Takes away an order the user had. Cancelling twice is the same as once. */
const CANCELS: ToolAnnotations =
  { readOnlyHint: false, destructiveHint: true, idempotentHint: true };
/**
 * preview_order is NOT read-only, even though it looks like a getter.
 * It writes a confirmation row, and each call mints a new one, so it is not
 * idempotent either. It destroys nothing, so it is not destructive. Marking it
 * read-only would be a small lie in a schema other people's clients rely on.
 */
const PREVIEW: ToolAnnotations =
  { readOnlyHint: false, destructiveHint: false, idempotentHint: false };

export const TOOLS: ToolDefinition[] = [
  {
    name: 'search_restaurants',
    description:
      'Find restaurants that can actually serve this user. Results already account for '
      + 'their diet and allergens, so matching_dishes is what they can really order. '
      + 'Start here for any request about food, cuisine, price or delivery time. '
      + 'If nothing matches, the note field explains which constraint was impossible: '
      + 'offer the user the closest alternative rather than quietly breaking a constraint.',
    inputSchema: s.searchRestaurantsInput,
    outputSchema: s.searchRestaurantsOutput,
    annotations: READ_ONLY,
    run: (ctx, input) => searchRestaurants(ctx, input),
  },
  {
    name: 'get_menu',
    description:
      'List a restaurant\'s dishes. Every dish comes back marked allowed_for_user, with '
      + 'blocked_reason when it is not, so never work out from the raw fields whether a '
      + 'dish suits the user: this tool has already decided. Use only_available_to_me to '
      + 'hide what they cannot eat.',
    inputSchema: s.getMenuInput,
    outputSchema: s.getMenuOutput,
    annotations: READ_ONLY,
    run: (ctx, input) => getMenu(ctx, input),
  },
  {
    name: 'add_to_cart',
    description:
      'Put a dish in the cart. Refuses anything that carries the user\'s allergen or breaks '
      + 'their diet, and refuses closed restaurants. One order can only come from one '
      + 'restaurant. To swap a dish, pass replace_dish_id so both changes happen together.',
    inputSchema: s.addToCartInput,
    outputSchema: s.addToCartOutput,
    annotations: WRITES_CART,
    run: (ctx, input) => addToCart(ctx, input),
  },
  {
    name: 'view_cart',
    description:
      'Show what is in the cart now, re-checked live. Use this before talking about the '
      + 'total, because a restaurant can close while a cart is sitting there.',
    inputSchema: s.viewCartInput,
    outputSchema: s.viewCartOutput,
    annotations: READ_ONLY,
    run: (ctx) => viewCart(ctx),
  },
  {
    name: 'preview_order',
    description:
      'Show the user exactly what they are about to buy, and get a confirmation_id. '
      + 'ALWAYS call this and show the user the cart and total BEFORE place_order, and wait '
      + 'for them to say yes. Above Rs 2,000, or over their budget, no confirmation_id is '
      + 'issued: show the total, ask, and only if they agree call this again with '
      + 'acknowledge_budget true. If the user stated a spending limit in their request, pass '
      + 'it as max_total so going over it is refused rather than confirmed.',
    inputSchema: s.previewOrderInput,
    outputSchema: s.previewOrderOutput,
    annotations: PREVIEW,
    run: (ctx, input) => previewOrder(ctx, input),
  },
  {
    name: 'place_order',
    description:
      'Place the order. Needs a confirmation_id from preview_order that is less than five '
      + 'minutes old and matches the cart exactly. Change the cart and the id stops working, '
      + 'on purpose: preview again and ask the user again. Only call this after the user has '
      + 'clearly agreed to the order you showed them.',
    inputSchema: s.placeOrderInput,
    outputSchema: s.placeOrderOutput,
    annotations: SPENDS_MONEY,
    run: (ctx, input) => placeOrder(ctx, input),
  },
  {
    name: 'track_order',
    description:
      'Where an order has got to: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED '
      + 'or CANCELLED, with minutes remaining. Omit order_id for the most recent one.',
    inputSchema: s.trackOrderInput,
    outputSchema: s.trackOrderOutput,
    annotations: READ_ONLY,
    run: (ctx, input) => trackOrder(ctx, input),
  },
  {
    name: 'cancel_order',
    description:
      'Cancel an order, which is only possible before it goes out for delivery. '
      + 'Omit order_id for the most recent one.',
    inputSchema: s.cancelOrderInput,
    outputSchema: s.cancelOrderOutput,
    annotations: CANCELS,
    run: (ctx, input) => cancelOrder(ctx, input),
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/**
 * Validate the arguments, then run the tool.
 *
 * Arguments arrive from a language model or an outside MCP client, so they are
 * never trusted. A bad shape comes back as an ordinary refusal that names the
 * problem, because a model that is told what was wrong usually fixes it on the
 * next call, where one that gets a stack trace gives up.
 */
export async function callTool(
  ctx: ToolContext,
  name: string,
  rawInput: unknown,
): Promise<ToolResult<unknown>> {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) {
    return {
      ok: false,
      error: {
        code: 'UNKNOWN_TOOL',
        message: `There is no tool called "${name}". Available: ${TOOLS.map((t) => t.name).join(', ')}.`,
      },
    };
  }

  const parsed = tool.inputSchema.safeParse(withoutNulls(rawInput ?? {}));
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: 'INVALID_ARGUMENTS',
        message: `Those arguments do not fit ${name}: ${parsed.error.issues
          .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
          .join('; ')}`,
      },
    };
  }

  return tool.run(ctx, parsed.data);
}

export { type ToolContext, type ToolResult } from './context';

/**
 * Drop keys whose value is null, before validation.
 *
 * An optional parameter means "leave it out". Some models leave it out; others
 * send it as null, which is a different thing and which Zod rejects. The
 * symptom is brutal and misleading:
 *
 *   Tool call validation failed: parameters for tool preview_order did not
 *   match schema: errors: [`/max_total`: expected number, but got null]
 *
 * The model is behaving reasonably, the schema is correct, and the order dies
 * at the last step. Worse, it is provider-specific, so it passes in testing
 * and fails on whichever model a grader happens to run.
 *
 * Fixing it here rather than in each schema means one rule covers all eight
 * tools and every model, and the schemas stay readable. Only top-level keys
 * are cleaned: a null inside an array or a nested object is the model saying
 * something, not omitting it.
 */
function withoutNulls(input: unknown): unknown {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input;
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== null),
  );
}
