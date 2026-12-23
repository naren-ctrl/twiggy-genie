/**
 * Who is this request?
 *
 * Both the website and the MCP server answer that question here, because they
 * are asking the same thing. The website sends a cookie, an MCP client sends
 * an Authorization header, and both arrive as a token that maps to one user.
 *
 * WHAT IS STORED
 * Only hashes. Passwords go through scrypt with a per-user salt. Tokens are
 * random bytes, and we keep the SHA-256 of them. If this database were ever
 * copied, nothing in it would let anyone sign in.
 *
 * WHY SCRYPT AND NOT BCRYPT
 * scrypt ships inside Node, so there is no native module to compile and
 * nothing extra to break on a serverless deploy. One fewer dependency on the
 * path that protects every account.
 *
 * WHY HASHED TOKENS AND NOT JWTS
 * A JWT cannot be withdrawn before it expires. A row can be deleted. For an
 * MCP token that someone pastes into Claude Desktop and forgets about, being
 * able to revoke it matters more than saving a database lookup.
 */

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '@/db';
import { authTokens, users } from '@/db/schema';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

const SESSION_DAYS = 30;
const MCP_TOKEN_DAYS = 60;

/* --------------------------------------------------------------- passwords */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [scheme, salt, hex] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hex) return false;

  const derived = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  // Compare in constant time so the response time cannot leak how much of the
  // hash matched.
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(expected, derived);
}

/* ------------------------------------------------------------------ tokens */

/** The raw token is returned once and never stored. We keep only its hash. */
export function newToken(prefix: string): { raw: string; hash: string } {
  const raw = `${prefix}_${randomBytes(32).toString('base64url')}`;
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export async function issueToken(
  userId: string,
  kind: 'session' | 'mcp',
): Promise<string> {
  const { raw, hash } = newToken(kind === 'mcp' ? 'twg' : 'sess');
  const days = kind === 'mcp' ? MCP_TOKEN_DAYS : SESSION_DAYS;

  await db.insert(authTokens).values({
    id: randomUUID(),
    userId,
    tokenHash: hash,
    kind,
    expiresAt: new Date(Date.now() + days * 86400_000),
  });

  return raw;
}

export type AuthedUser = typeof users.$inferSelect;

/**
 * Turn a raw token into a user, or null.
 *
 * Every tool call goes through this and then scopes its query by the id it
 * returns. No tool ever accepts a user id as an argument. That single rule is
 * what makes one user unable to touch another user's cart or orders, and it is
 * also why a prompt injection cannot redirect an order: there is no parameter
 * for it to aim at.
 */
export async function userFromToken(raw: string | null | undefined): Promise<AuthedUser | null> {
  if (!raw) return null;

  const rows = await db
    .select({ user: users, tokenId: authTokens.id })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(and(eq(authTokens.tokenHash, hashToken(raw)), gt(authTokens.expiresAt, new Date())))
    .limit(1);

  if (rows.length === 0) return null;

  // Fire and forget: handy for debugging, never worth failing a request over.
  void db
    .update(authTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(authTokens.id, rows[0].tokenId))
    .catch(() => {});

  return rows[0].user;
}

/** Pull the bearer token out of an Authorization header. */
export function bearerFrom(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}
