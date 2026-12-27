/**
 * Shared by the two Commerce API read endpoints.
 *
 * Both accept the same bearer token as /mcp, or the web app's session cookie.
 * A user is required because every result is filtered by that user's diet and
 * allergens. The endpoints call the same tool functions as MCP and Genie, so
 * there is only one set of rules.
 */
import { NextResponse } from 'next/server';
import { bearerFrom, userFromToken } from '@/lib/auth';
import { currentUser } from '@/lib/session';
import { callTool } from '@/lib/tools';

const STATUS: Record<string, number> = {
  INVALID_ARGUMENTS: 400,
  RESTAURANT_NOT_FOUND: 404,
};

export async function runCatalogue(
  request: Request,
  tool: 'search_restaurants' | 'get_menu',
  args: Record<string, unknown>,
): Promise<Response> {
  const bearer = bearerFrom(request);
  const user = bearer ? await userFromToken(bearer) : await currentUser();
  if (!user) {
    return NextResponse.json(
      { error: 'NOT_SIGNED_IN', message: 'Send Authorization: Bearer <token>, or sign in.' },
      { status: 401 },
    );
  }

  const result = await callTool({ user, surface: 'api' }, tool, args);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error.code, message: result.error.message },
      { status: STATUS[result.error.code] ?? 500 },
    );
  }
  return NextResponse.json(result.data);
}

/** Query strings are text; turn the ones that are not into numbers and booleans. */
export function readParams(url: string) {
  const query = new URL(url).searchParams;
  return {
    text: (name: string) => query.get(name) || undefined,
    number: (name: string) => (query.get(name) ? Number(query.get(name)) : undefined),
    flag: (name: string) => (query.has(name) ? ['true', '1'].includes(query.get(name)!) : undefined),
  };
}
