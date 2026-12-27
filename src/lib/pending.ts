/**
 * The preview that is waiting for a yes.
 *
 * The chat only sends the words of earlier turns back to the model, not the tool
 * results, so the confirmation_id has to be read from the database instead.
 * place_order still re-checks the cart, so a stale one is refused.
 */
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { confirmations } from '@/db/schema';

export async function pendingConfirmation(userId: string): Promise<string | null> {
  const rows = await db
    .select({ id: confirmations.id })
    .from(confirmations)
    .where(and(
      eq(confirmations.userId, userId),
      isNull(confirmations.usedAt),
      gt(confirmations.expiresAt, new Date()),
    ))
    .orderBy(desc(confirmations.createdAt))
    .limit(1);
  return rows[0]?.id ?? null;
}
