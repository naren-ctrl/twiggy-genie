/**
 * POST /api/auth/login
 *
 * One deliberate detail: a wrong email and a wrong password give the exact
 * same answer. Saying "no account with that email" would let anyone check
 * which addresses are registered here, one guess at a time.
 */

import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { users } from '@/db/schema';
import { issueToken, verifyPassword } from '@/lib/auth';
import { publicProfile, setSessionCookie } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string(),
});

const WRONG = NextResponse.json(
  { error: 'INVALID_CREDENTIALS', message: 'That email and password do not match an account.' },
  { status: 401 },
);

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) return WRONG;

  const found = await db
    .select().from(users).where(eq(users.email, parsed.data.email)).limit(1);

  // Eval users have no password, so they can never be signed into this way.
  if (found.length === 0 || found[0].passwordHash === null) return WRONG;
  if (!(await verifyPassword(parsed.data.password, found[0].passwordHash))) return WRONG;

  await setSessionCookie(await issueToken(found[0].id, 'session'));
  return NextResponse.json({ user: publicProfile(found[0]) });
}
