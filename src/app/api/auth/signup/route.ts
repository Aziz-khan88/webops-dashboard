import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { apiErrorResponse } from "@/server/api/http";
import { parseJsonBody, signupBodySchema } from "@/server/api/validation";
import {
  createSessionForUser,
  hashPassword,
  SESSION_COOKIE_NAME,
} from "@/server/security/auth";
import { timingSafeEqualStrings } from "@/server/security/secrets";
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
    const parsed = await parseJsonBody(req, signupBodySchema);
    const name = parsed.name;
    const email = parsed.email.toLowerCase();
    const password = parsed.password;
    const jobTitle = parsed.jobTitle || "Team Member";
    const inviteCode = parsed.inviteCode;

    const securityCfg = await getWorkspaceSecurityConfig();
    if (!inviteCode || !timingSafeEqualStrings(inviteCode, securityCfg.signupInviteCode)) {
      return NextResponse.json(
        {
          error:
            "Valid Workspace Invite Code is required. Contact Head of Development (Ahsan Sahal).",
        },
        { status: 403 }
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
    return apiErrorResponse(err);
  }
}
