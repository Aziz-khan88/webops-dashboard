import { eq, lt } from "drizzle-orm";
import { getDb, schema } from "@/server/db";

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

export async function checkLoginRateLimit(
  rateKey: string,
  maxAttempts = DEFAULT_MAX_ATTEMPTS
): Promise<{ allowed: boolean; retryAfterMinutes: number; attempts: number }> {
  const db = getDb();
  const now = new Date();

  const rows = await db
    .select()
    .from(schema.loginRateLimits)
    .where(eq(schema.loginRateLimits.rateKey, rateKey))
    .limit(1);

  const rec = rows[0];
  if (!rec || rec.resetAt.getTime() <= now.getTime()) {
    return { allowed: true, retryAfterMinutes: 0, attempts: 0 };
  }

  if (rec.attempts >= maxAttempts) {
    const retryAfterMinutes = Math.max(
      1,
      Math.ceil((rec.resetAt.getTime() - now.getTime()) / 60000)
    );
    return { allowed: false, retryAfterMinutes, attempts: rec.attempts };
  }

  return { allowed: true, retryAfterMinutes: 0, attempts: rec.attempts };
}

export async function recordFailedLoginAttempt(
  rateKey: string,
  windowMs = DEFAULT_WINDOW_MS
): Promise<{ attempts: number; resetAt: Date }> {
  const db = getDb();
  const now = new Date();

  const rows = await db
    .select()
    .from(schema.loginRateLimits)
    .where(eq(schema.loginRateLimits.rateKey, rateKey))
    .limit(1);

  const rec = rows[0];
  if (!rec || rec.resetAt.getTime() <= now.getTime()) {
    const resetAt = new Date(now.getTime() + windowMs);
    await db
      .insert(schema.loginRateLimits)
      .values({ rateKey, attempts: 1, resetAt, updatedAt: now })
      .onConflictDoUpdate({
        target: schema.loginRateLimits.rateKey,
        set: { attempts: 1, resetAt, updatedAt: now },
      });
    return { attempts: 1, resetAt };
  }

  const nextAttempts = rec.attempts + 1;
  await db
    .update(schema.loginRateLimits)
    .set({ attempts: nextAttempts, updatedAt: now })
    .where(eq(schema.loginRateLimits.id, rec.id));
  return { attempts: nextAttempts, resetAt: rec.resetAt };
}

export async function clearLoginRateLimit(rateKey: string): Promise<void> {
  const db = getDb();
  await db
    .delete(schema.loginRateLimits)
    .where(eq(schema.loginRateLimits.rateKey, rateKey));
}

export async function pruneExpiredRateLimits(now = new Date()): Promise<void> {
  const db = getDb();
  await db
    .delete(schema.loginRateLimits)
    .where(lt(schema.loginRateLimits.resetAt, now));
}
