/**
 * GET /api/auth/me
 *
 * Who is signed in. The chat page calls this on load to decide whether to show
 * the login form or the assistant, and to render the profile chip that tells
 * the user which diet and allergens are currently protecting them.
 */

import { NextResponse } from 'next/server';
import { currentUser, publicProfile } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ user: null }, { status: 200 });
  return NextResponse.json({ user: publicProfile(user) });
}
