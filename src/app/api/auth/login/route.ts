import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import {
  createSessionForUser,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from "@/server/security/auth";
import { cookies } from "next/headers";

const loginFailures = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILED_LOGINS = 10;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
      rememberMe?: boolean;
    };
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    const rateKey = `${getClientIp(req)}:${email || "unknown"}`;
    const nowMs = Date.now();
    const record = loginFailures.get(rateKey);
    if (record && record.resetAt > nowMs && record.count >= MAX_FAILED_LOGINS) {
      const retryMins = Math.max(1, Math.ceil((record.resetAt - nowMs) / 60000));
      return NextResponse.json(
        { error: `Too many failed login attempts. Try again in ${retryMins} minute(s).` },
        { status: 429 }
      );
    }

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
    }

    const db = getDb();
    const users = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);

    const user = users[0];
    if (!user || !verifyPassword(password, user.passwordHash)) {
      const nextCount = record && record.resetAt > nowMs ? record.count + 1 : 1;
      loginFailures.set(rateKey, {
        count: nextCount,
        resetAt: record && record.resetAt > nowMs ? record.resetAt : nowMs + LOCK_WINDOW_MS,
      });
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    loginFailures.delete(rateKey);
    const { token, expiresAt } = await createSessionForUser(user.id, Boolean(body.rememberMe));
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Login failed" },
      { status: 400 }
    );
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
