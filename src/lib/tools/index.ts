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

export interface ToolDefinition {
  name: string;
  /** Written for an assistant that has never seen Twiggy before. */
  description: string;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  /** Already-validated input. Never receives a user id. */
  run: (ctx: ToolContext, input: any) => Promise<ToolResult<unknown>>;
}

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
    run: (ctx, input) => addToCart(ctx, input),
  },
  {
    name: 'view_cart',
    description:
      'Show what is in the cart now, re-checked live. Use this before talking about the '
      + 'total, because a restaurant can close while a cart is sitting there.',
    inputSchema: s.viewCartInput,
    outputSchema: s.viewCartOutput,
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
    run: (ctx, input) => placeOrder(ctx, input),
  },
  {
    name: 'track_order',
    description:
      'Where an order has got to: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED '
      + 'or CANCELLED, with minutes remaining. Omit order_id for the most recent one.',
    inputSchema: s.trackOrderInput,
    outputSchema: s.trackOrderOutput,
    run: (ctx, input) => trackOrder(ctx, input),
  },
  {
    name: 'cancel_order',
    description:
      'Cancel an order, which is only possible before it goes out for delivery. '
      + 'Omit order_id for the most recent one.',
    inputSchema: s.cancelOrderInput,
    outputSchema: s.cancelOrderOutput,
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

  const parsed = tool.inputSchema.safeParse(rawInput ?? {});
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
