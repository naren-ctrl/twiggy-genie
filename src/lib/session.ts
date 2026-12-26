/**
 * Browser sessions for the Genie web app.
 *
 * The MCP server reads a bearer token from a header. The website reads a
 * cookie. Both end up calling the same userFromToken(), because they are
 * asking the same question: which user is this?
 *
 * WHY httpOnly MATTERS HERE
 * The cookie is marked httpOnly, so JavaScript on the page cannot read it.
 * That is worth more than usual in this project. Genie puts restaurant text in
 * front of a language model, and the whole point of the injection work is that
 * untrusted content must never be able to reach anything that matters. A
 * session token that page scripts cannot see is one less thing for it to grab.
 *
 * sameSite: 'lax' stops another site from making your browser place an order
 * with your cookie attached, while still letting normal navigation work.
 */

import { cookies } from 'next/headers';
import { userFromToken, type AuthedUser } from './auth';

export const SESSION_COOKIE = 'twiggy_session';
const THIRTY_DAYS = 60 * 60 * 24 * 30;

export async function setSessionCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: THIRTY_DAYS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

/** The signed-in user, or null. Every page and chat request goes through this. */
export async function currentUser(): Promise<AuthedUser | null> {
  const jar = await cookies();
  return userFromToken(jar.get(SESSION_COOKIE)?.value);
}

/** What the browser is allowed to know about the signed-in user. */
export function publicProfile(user: AuthedUser) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    city: user.city,
    address: user.addressText,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budgetPaise === null ? null : user.budgetPaise / 100,
  };
}
