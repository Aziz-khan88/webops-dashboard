import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, schema } from "@/server/db";
import { apiErrorResponse } from "@/server/api/http";
import { loginBodySchema, parseJsonBody } from "@/server/api/validation";
import {
  createSessionForUser,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from "@/server/security/auth";
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordFailedLoginAttempt,
} from "@/server/security/rateLimit";

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}

export async function POST(req: Request) {
  try {
    const parsed = await parseJsonBody(req, loginBodySchema);
    const email = parsed.email.toLowerCase();
    const password = parsed.password;
    const rateKey = `${getClientIp(req)}:${email}`;

    const limitStatus = await checkLoginRateLimit(rateKey);
    if (!limitStatus.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts. Try again in ${limitStatus.retryAfterMinutes} minute(s).`,
        },
        { status: 429 }
      );
    }

    const db = getDb();
    const users = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);

    const user = users[0];
    if (!user || !verifyPassword(password, user.passwordHash)) {
      await recordFailedLoginAttempt(rateKey);
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    await clearLoginRateLimit(rateKey);
    const { token, expiresAt } = await createSessionForUser(user.id, Boolean(parsed.rememberMe));
    const res = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        initials: user.initials,
        avatarColor: user.avatarColor,
        jobTitle: user.jobTitle,
        role: user.role,
        accessGroups: user.accessGroups,
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: expiresAt,
    });
    return res;
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    await revokeSessionToken(token);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
