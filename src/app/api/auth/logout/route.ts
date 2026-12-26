/**
 * POST /api/auth/logout
 *
 * The row is deleted, not just the cookie. A token that only disappears from
 * the browser still works for anyone who copied it; a token with no row does
 * not. That is the reason this project stores hashed tokens in a table rather
 * than using self-contained JWTs, which cannot be withdrawn before they expire.
 */

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { authTokens } from '@/db/schema';
import { hashToken } from '@/lib/auth';
import { SESSION_COOKIE, clearSessionCookie } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(authTokens).where(eq(authTokens.tokenHash, hashToken(token)));
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
