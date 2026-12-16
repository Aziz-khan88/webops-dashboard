import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import {
  createSessionForUser,
  hashPassword,
  SESSION_COOKIE_NAME,
} from "@/server/security/auth";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";

function computeInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || "TM").toUpperCase();
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      name?: string;
      email?: string;
      password?: string;
      jobTitle?: string;
      inviteCode?: string;
    };

    const name = (body.name ?? "").trim();
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    const jobTitle = (body.jobTitle ?? "").trim() || "Team Member";
    const inviteCode = (body.inviteCode ?? "").trim();

    const securityCfg = await getWorkspaceSecurityConfig();
    if (!inviteCode || inviteCode !== securityCfg.signupInviteCode) {
      return NextResponse.json(
        {
          error:
            "Valid Workspace Invite Code is required. Contact Head of Development (Ahsan Sahal).",
        },
        { status: 403 }
      );
    }

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Full name is required." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Valid work email is required." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }

    const db = getDb();
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email))
      .limit(1);

    if (existing[0]) {
      return NextResponse.json(
        { error: "An account with this work email already exists." },
        { status: 409 }
      );
    }

    const inserted = await db
      .insert(schema.users)
      .values({
        name,
        email,
        initials: computeInitials(name),
        avatarColor: "indigo",
        passwordHash: hashPassword(password),
        jobTitle,
        role: "developer",
        accessGroups: ["core_engineering", "commerce"],
      })
      .returning();

    const user = inserted[0];
    const { token, expiresAt } = await createSessionForUser(user.id, true);

    const res = NextResponse.json(
      {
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
      },
      { status: 201 }
    );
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
      { error: err instanceof Error ? err.message : "Signup failed" },
      { status: 400 }
    );
  }
}
