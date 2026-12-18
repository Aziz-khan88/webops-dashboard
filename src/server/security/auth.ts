import crypto from "node:crypto";
import { cookies } from "next/headers";
import { eq, and, gt } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import type { UserRole } from "@/server/db/schema";
import { resolveRuntimeSecret } from "@/server/security/secrets";

export const SESSION_COOKIE_NAME = "opspulse_session";

export interface AuthenticatedUser {
  id: number;
  email: string;
  name: string;
  initials: string;
  avatarColor: string;
  jobTitle: string;
  role: UserRole;
  accessGroups: string[];
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function hashSessionToken(token: string): string {
  const secret = resolveRuntimeSecret("SESSION_SECRET", "opspulse-local-dev-session-secret");
  return crypto.createHmac("sha256", secret).update(token).digest("hex");
}

export async function createSessionForUser(
  userId: number,
  rememberMe = false
): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const days = rememberMe ? 30 : 7;
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  await db.insert(schema.sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });
  return { token, expiresAt };
}

export async function revokeSessionToken(token: string): Promise<void> {
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, tokenHash));
}

export async function getUserFromSessionToken(token: string): Promise<AuthenticatedUser | null> {
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  const rows = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      name: schema.users.name,
      initials: schema.users.initials,
      avatarColor: schema.users.avatarColor,
      jobTitle: schema.users.jobTitle,
      role: schema.users.role,
      accessGroups: schema.users.accessGroups,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(and(eq(schema.sessions.tokenHash, tokenHash), gt(schema.sessions.expiresAt, now)))
    .limit(1);

  return rows[0] ?? null;
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  let token: string | undefined;
  try {
    const store = await cookies();
    token = store.get(SESSION_COOKIE_NAME)?.value;
  } catch {
    return null;
  }

  if (!token) {
    return null;
  }

  return await getUserFromSessionToken(token);
}

export async function requireUser(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new AuthError("Authentication required", 401);
  }
  return user;
}

export function assertRole(user: AuthenticatedUser, allowedRoles: UserRole[]): void {
  if (!allowedRoles.includes(user.role)) {
    throw new AuthError(
      `Forbidden: role '${user.role}' lacks permission (requires ${allowedRoles.join(" or ")})`,
      403
    );
  }
}

export function canAccessClient(
  user: AuthenticatedUser,
  client: { accessGroup: string; isRestricted: boolean }
): boolean {
  if (user.role === "admin") return true;
  return user.accessGroups.includes(client.accessGroup);
}

export function assertClientAccess(
  user: AuthenticatedUser,
  client: { id?: number; name?: string; accessGroup: string; isRestricted: boolean }
): void {
  if (!canAccessClient(user, client)) {
    throw new AuthError(
      `Forbidden: no access to restricted group '${client.accessGroup}'`,
      403
    );
  }
}

export async function assertWebsiteAccess(
  user: AuthenticatedUser,
  websiteId: number
): Promise<{
  website: typeof schema.websites.$inferSelect;
  client: typeof schema.clients.$inferSelect;
}> {
  const db = getDb();
  const rows = await db
    .select({
      website: schema.websites,
      client: schema.clients,
    })
    .from(schema.websites)
    .innerJoin(schema.clients, eq(schema.websites.clientId, schema.clients.id))
    .where(eq(schema.websites.id, websiteId))
    .limit(1);

  if (!rows[0]) {
    throw new AuthError("Website not found", 404);
  }
  assertClientAccess(user, rows[0].client);
  return rows[0];
}
