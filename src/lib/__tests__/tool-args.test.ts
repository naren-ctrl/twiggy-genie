/**
 * Null arguments from the model.
 *
 * WHY THESE TESTS EXIST
 * Two eval runs against the live site failed like this:
 *
 *   intent 22: parameters for tool preview_order did not match schema:
 *              [`/max_total`: expected number, but got null]
 *   intent 26: parameters for tool get_menu did not match schema:
 *              [`/max_price`: expected number, but got null, ...]
 *
 * An optional parameter means "leave it out". Some models leave it out, and
 * others send it as null, which is a different thing. Both are reasonable
 * readings and only one of them used to work.
 *
 * What made it hard to see is where it failed. The provider validates the
 * model's tool call against the JSON Schema on its own servers, so the call
 * was rejected before it ever reached this project. Defensive cleaning inside
 * callTool could not help, because callTool never ran. The schema itself had
 * to say that null is acceptable.
 *
 * These tests use the exact arguments from those two failures, so if anyone
 * ever changes .nullish() back to .optional() the failure comes back here
 * rather than in front of a grader.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  addToCartInput,
  getMenuInput,
  previewOrderInput,
  searchRestaurantsInput,
} from '../tools/schemas';

/** The same rule callTool applies before validating. */
function withoutNulls(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null));
}

describe('optional tool arguments sent as null', () => {
  it('accepts the preview_order call that failed on the live site', () => {
    const parsed = previewOrderInput.safeParse(
      withoutNulls({ acknowledge_budget: false, max_total: null }),
    );
    expect(parsed.success).toBe(true);
  });

  it('accepts the get_menu call that failed on the live site', () => {
    const parsed = getMenuInput.safeParse(withoutNulls({
      restaurant_id: 'R031',
      max_price: null,
      max_spice_level: null,
      min_spice_level: null,
    }));
    expect(parsed.success).toBe(true);
  });

  it('hands the handler undefined, never null, so no handler had to change', () => {
    const parsed = previewOrderInput.parse(
      withoutNulls({ acknowledge_budget: true, max_total: null }),
    );
    expect(parsed.max_total).toBeUndefined();
  });

  it('still reads a real value when the model sends one', () => {
    const parsed = previewOrderInput.parse({ acknowledge_budget: false, max_total: 300 });
    expect(parsed.max_total).toBe(300);
  });

  it('still rejects a value of the wrong type', () => {
    const parsed = previewOrderInput.safeParse({
      acknowledge_budget: false,
      max_total: 'three hundred',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('the schema the provider validates against', () => {
  /**
   * The provider is given this JSON Schema and checks the model's tool call
   * against it before the request leaves their servers. If it does not allow
   * null, a model that sends null is cut off there and nothing in this
   * project gets a chance to be careful about it.
   */
  const allowsNull = (schema: z.ZodType, field: string) => {
    const json = z.toJSONSchema(schema) as {
      properties: Record<string, { type?: unknown; anyOf?: { type?: string }[] }>;
    };
    const property = json.properties[field];
    const types = property.anyOf
      ? property.anyOf.map((entry) => entry.type)
      : [property.type].flat();
    return types.includes('null');
  };

  it('tells the provider that max_total may be null', () => {
    expect(allowsNull(previewOrderInput, 'max_total')).toBe(true);
  });

  it('tells the provider that max_price may be null', () => {
    expect(allowsNull(getMenuInput, 'max_price')).toBe(true);
    expect(allowsNull(searchRestaurantsInput, 'max_price')).toBe(true);
  });

  it('leaves required parameters required', () => {
    // The fix must not quietly make a required argument optional. A dish id
    // is the one thing add_to_cart cannot work without.
    expect(addToCartInput.safeParse({}).success).toBe(false);
  });
});

describe('veg filter', () => {
  it('search and menu accept veg_only as true, null or absent', () => {
    for (const value of [true, null, undefined]) {
      expect(searchRestaurantsInput.safeParse({ veg_only: value }).success).toBe(true);
      expect(getMenuInput.safeParse({ restaurant_id: 'R001', veg_only: value }).success).toBe(true);
    }
  });
});
