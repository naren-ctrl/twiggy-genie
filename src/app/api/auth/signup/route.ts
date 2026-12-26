/**
 * POST /api/auth/signup
 *
 * M1: sign up and log in, with a profile holding address, diet, allergens and
 * a default budget. Every cart and order belongs to one user.
 *
 * The profile is collected here rather than later because it is what makes the
 * agent safe. A user with no diet and no allergens recorded gets no protection
 * from the guardrails, since the guardrails have nothing to check against.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { users } from '@/db/schema';
import { hashPassword, issueToken } from '@/lib/auth';
import { CITIES, CITY_NAMES, resolveCity } from '@/lib/cities';
import { DIETS, parseDiet } from '@/lib/diet';
import { ALLERGENS } from '@/lib/guardrails';
import { publicProfile, setSessionCookie } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email('must be a valid email address'),
  // Length is the only rule. Complexity rules push people towards one
  // predictable pattern and a sticky note, which is worse than a long password.
  password: z.string().min(8, 'must be at least 8 characters'),
  name: z.string().trim().min(1).max(60).default('Guest'),
  city: z.string().default('Bengaluru'),
  address: z.string().trim().max(200).optional(),
  diet: z.string().default('nonveg'),
  allergens: z.array(z.string()).max(20).default([]),
  budget: z.number().positive().optional(),
});

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'INVALID_JSON', message: 'Send a JSON body.' },
      { status: 400 },
    );
  }

  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'INVALID_INPUT',
        message: parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '),
        allowed: { diets: DIETS, cities: CITY_NAMES, allergens: ALLERGENS },
      },
      { status: 400 },
    );
  }

  const input = parsed.data;

  const existing = await db
    .select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
  if (existing.length > 0) {
    return NextResponse.json(
      { error: 'EMAIL_TAKEN', message: 'An account with that email already exists.' },
      { status: 409 },
    );
  }

  const city = resolveCity(input.city);
  const centre = CITIES[city];
  const id = randomUUID();

  await db.insert(users).values({
    id,
    email: input.email,
    passwordHash: await hashPassword(input.password),
    name: input.name,
    city,
    addressText: input.address?.trim() || `${city} (default delivery point)`,
    addressLat: centre.lat,
    addressLng: centre.lng,
    diet: parseDiet(input.diet) ?? 'nonveg',
    allergens: input.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean),
    budgetPaise: input.budget ? Math.round(input.budget * 100) : null,
  });

  await setSessionCookie(await issueToken(id, 'session'));

  const created = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return NextResponse.json({ user: publicProfile(created[0]) }, { status: 201 });
}
