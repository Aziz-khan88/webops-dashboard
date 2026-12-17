import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, getDbDriver, schema } from "@/server/db";
import { assertRole, hashPassword, requireUser, verifyPassword } from "@/server/security/auth";
import { describeVaultStatus, isOpaqueVaultRef } from "@/server/security/vault";
import {
  getWorkspaceSecurityConfig,
  regenerateWorkspaceInviteCode,
  updateWorkspaceSecurityConfig,
  type AlertChannelType,
} from "@/server/security/workspaceConfig";
import { dispatchInternalAlertWithResult } from "@/server/monitoring/engine";

export async function GET() {
  try {
    const user = await requireUser();
    const db = getDb();
    const [hostingAccounts, integrations, importBatches, recentJobs, users] = await Promise.all([
      db.select().from(schema.hostingAccounts).orderBy(schema.hostingAccounts.displayName),
      db.select().from(schema.providerIntegrations).orderBy(schema.providerIntegrations.displayName),
      db.select().from(schema.importBatches).orderBy(desc(schema.importBatches.createdAt)).limit(10),
      db.select().from(schema.backgroundJobs).orderBy(desc(schema.backgroundJobs.createdAt)).limit(20),
      db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          initials: schema.users.initials,
          jobTitle: schema.users.jobTitle,
          role: schema.users.role,
          accessGroups: schema.users.accessGroups,
        })
        .from(schema.users)
        .orderBy(schema.users.id),
    ]);

    const workspaceSec = await getWorkspaceSecurityConfig();

    return NextResponse.json({
      user,
      dbDriver: getDbDriver(),
      hostingAccounts: hostingAccounts.map((h) => ({
        ...h,
        vaultStatus: describeVaultStatus(h.vaultCredentialRef),
      })),
      integrations,
      importBatches,
      recentJobs,
      users,
      workspaceSecurity: {
        signupInviteCode: user.role === "admin" ? workspaceSec.signupInviteCode : "",
        alertWebhookUrl: user.role === "admin" ? workspaceSec.alertWebhookUrl : "",
        alertChannelType: workspaceSec.alertChannelType,
        webhookConfigured: Boolean(workspaceSec.alertWebhookUrl),
        trustpilotApiConfigured: Boolean(workspaceSec.trustpilotApiKey),
        trustpilotApiKeyHint:
          user.role === "admin" && workspaceSec.trustpilotApiKey
            ? `${workspaceSec.trustpilotApiKey.slice(0, 4)}••••${workspaceSec.trustpilotApiKey.slice(-4)}`
            : "",
        trustpilotWebhookSecret:
          user.role === "admin" ? workspaceSec.trustpilotWebhookSecret : "",
      },
      envStatus: {
        githubConfigured: Boolean(process.env.GITHUB_TOKEN),
        vercelConfigured: Boolean(process.env.VERCEL_TOKEN),
        awsConfigured: Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY),
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        pagespeedConfigured: Boolean(process.env.PAGESPEED_API_KEY),
        alertWebhookConfigured: Boolean(workspaceSec.alertWebhookUrl),
        trustpilotApiConfigured: Boolean(workspaceSec.trustpilotApiKey),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();

    const body = (await req.json()) as {
      action?:
        | "create_hosting_account"
        | "update_hosting_vault"
        | "create_user"
        | "delete_user"
        | "change_own_password"
        | "reset_user_password"
        | "update_workspace_security"
        | "send_test_alert";
      hostingAccountId?: number;
      vaultCredentialRef?: string;
      portalUrl?: string;
      accountIdentifier?: string;
      connectionStatus?: "connected" | "disconnected" | "pending_invite" | "error";
      userId?: number;
      currentPassword?: string;
      newPassword?: string;
      signupInviteCode?: string;
      regenerateInviteCode?: boolean;
      alertWebhookUrl?: string;
      alertChannelType?: AlertChannelType;
      trustpilotApiKey?: string;
      trustpilotWebhookSecret?: string;
      newUser?: {
        name: string;
        email: string;
        password: string;
        jobTitle?: string;
        role?: "admin" | "developer" | "content_editor" | "viewer";
      };
      newAccount?: {
        provider: typeof schema.hostingAccounts.$inferInsert["provider"];
        displayName: string;
        ownership: "company" | "client";
        accountIdentifier: string;
        serverName?: string;
        portalUrl?: string;
        vaultCredentialRef?: string;
        delegatedSignInSupported?: boolean;
        inventoryDomains?: string[];
      };
    };

    const db = getDb();

    if (body.action === "change_own_password") {
      const currentPassword = body.currentPassword ?? "";
      const newPassword = body.newPassword ?? "";
      if (!currentPassword || newPassword.length < 8) {
        return NextResponse.json(
          { error: "Current password and a new password (8+ chars) are required." },
          { status: 400 }
        );
      }
      const userRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, user.id))
        .limit(1);
      const dbUser = userRows[0];
      if (!dbUser || !verifyPassword(currentPassword, dbUser.passwordHash)) {
        return NextResponse.json({ error: "Current password is incorrect." }, { status: 401 });
      }
      await db
        .update(schema.users)
        .set({ passwordHash: hashPassword(newPassword) })
        .where(eq(schema.users.id, user.id));
      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `${user.name} updated their account password`,
      });
      return NextResponse.json({ ok: true });
    }

    assertRole(user, ["admin"]);

    if (body.action === "reset_user_password" && body.userId) {
      const targetId = Number(body.userId);
      const newPassword = body.newPassword ?? "";
      if (newPassword.length < 8) {
        return NextResponse.json(
          { error: "New password must be at least 8 characters." },
          { status: 400 }
        );
      }
      await db
        .update(schema.users)
        .set({ passwordHash: hashPassword(newPassword) })
        .where(eq(schema.users.id, targetId));
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, targetId));
      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Reset password for team member #${targetId}`,
      });
      return NextResponse.json({ ok: true, resetUserId: targetId });
    }

    if (body.action === "update_workspace_security") {
      if (body.alertWebhookUrl && body.alertWebhookUrl.trim()) {
        const trimmed = body.alertWebhookUrl.trim();
        if (!/^https:\/\/[^\s]+$/i.test(trimmed)) {
          return NextResponse.json(
            { error: "Alert webhook URL must start with https://" },
            { status: 400 }
          );
        }
      }
      const updatedSec = body.regenerateInviteCode
        ? await regenerateWorkspaceInviteCode()
        : await updateWorkspaceSecurityConfig({
            ...(typeof body.signupInviteCode === "string"
              ? { signupInviteCode: body.signupInviteCode }
              : {}),
            ...(typeof body.alertWebhookUrl === "string"
              ? { alertWebhookUrl: body.alertWebhookUrl }
              : {}),
            ...(body.alertChannelType ? { alertChannelType: body.alertChannelType } : {}),
            ...(typeof body.trustpilotApiKey === "string"
              ? { trustpilotApiKey: body.trustpilotApiKey }
              : {}),
            ...(typeof body.trustpilotWebhookSecret === "string"
              ? { trustpilotWebhookSecret: body.trustpilotWebhookSecret }
              : {}),
          });

      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: "Updated workspace invite / external alert settings",
      });
      return NextResponse.json({ workspaceSecurity: updatedSec });
    }

    if (body.action === "send_test_alert") {
      const res = await dispatchInternalAlertWithResult({
        title: "Test Alert · UP → DOWN Simulation (OpsPulse)",
        body: "External webhook alert channel verified by Head of Development (Ahsan Sahal).",
        severity: "critical",
        actionUrl: "/monitoring",
      });
      if (!res.ok) {
        return NextResponse.json({ error: res.error || "Webhook delivery failed" }, { status: 400 });
      }
      return NextResponse.json({ ok: true, status: res.status });
    }

    if (body.action === "create_user" && body.newUser) {
      const name = (body.newUser.name ?? "").trim();
      const email = (body.newUser.email ?? "").trim().toLowerCase();
      const password = body.newUser.password ?? "";
      const jobTitle = (body.newUser.jobTitle ?? "").trim() || "Team Member";
      const role = body.newUser.role ?? "developer";

      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
        return NextResponse.json(
          { error: "Name, valid email, and password (8+ chars) are required." },
          { status: 400 }
        );
      }

      const dup = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .limit(1);
      if (dup[0]) {
        return NextResponse.json({ error: "User email already exists." }, { status: 409 });
      }

      const parts = name.split(/\s+/).filter(Boolean);
      const initials =
        parts.length >= 2
          ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
          : (parts[0]?.slice(0, 2) || "TM").toUpperCase();

      const inserted = await db
        .insert(schema.users)
        .values({
          name,
          email,
          initials,
          avatarColor: "indigo",
          passwordHash: hashPassword(password),
          jobTitle,
          role,
          accessGroups:
            role === "admin"
              ? ["core_engineering", "commerce", "restricted_ventures"]
              : ["core_engineering", "commerce"],
        })
        .returning();

      const u = inserted[0];
      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Added team member ${name} (${jobTitle})`,
      });

      return NextResponse.json({
        createdUser: u
          ? {
              id: u.id,
              name: u.name,
              email: u.email,
              initials: u.initials,
              jobTitle: u.jobTitle,
              role: u.role,
              accessGroups: u.accessGroups,
            }
          : null,
      });
    }

    if (body.action === "delete_user" && body.userId) {
      const targetId = Number(body.userId);
      if (targetId === user.id) {
        return NextResponse.json({ error: "Cannot delete your own admin account." }, { status: 400 });
      }
      await Promise.all([
        db.update(schema.clients).set({ internalOwnerId: user.id }).where(eq(schema.clients.internalOwnerId, targetId)),
        db.update(schema.hostingAccounts).set({ renewalOwnerId: user.id }).where(eq(schema.hostingAccounts.renewalOwnerId, targetId)),
        db.update(schema.websites).set({ internalOwnerId: user.id }).where(eq(schema.websites.internalOwnerId, targetId)),
        db.update(schema.websites).set({ renewalOwnerId: user.id }).where(eq(schema.websites.renewalOwnerId, targetId)),
        db.update(schema.aiTasks).set({ requesterId: user.id }).where(eq(schema.aiTasks.requesterId, targetId)),
        db.update(schema.aiTasks).set({ assigneeId: user.id }).where(eq(schema.aiTasks.assigneeId, targetId)),
        db.update(schema.aiTasks).set({ approvedById: user.id }).where(eq(schema.aiTasks.approvedById, targetId)),
        db.update(schema.importBatches).set({ uploadedById: user.id }).where(eq(schema.importBatches.uploadedById, targetId)),
        db.update(schema.activityLogs).set({ actorUserId: user.id }).where(eq(schema.activityLogs.actorUserId, targetId)),
      ]);
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, targetId));
      await db.delete(schema.users).where(eq(schema.users.id, targetId));
      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Removed team member #${targetId}`,
      });
      return NextResponse.json({ deletedUserId: targetId });
    }

    if (body.action === "update_hosting_vault" && body.hostingAccountId) {
      const ref = (body.vaultCredentialRef ?? "").trim();
      if (ref && !isOpaqueVaultRef(ref)) {
        return NextResponse.json(
          { error: "Vault reference must use an opaque scheme (vault://, 1pw://, op://, aws-sm://)" },
          { status: 400 }
        );
      }

      const nextPortalUrl =
        typeof body.portalUrl === "string" ? body.portalUrl.trim() : undefined;
      if (nextPortalUrl && !/^https?:\/\//i.test(nextPortalUrl)) {
        return NextResponse.json(
          { error: "Portal URL must start with https:// or http://" },
          { status: 400 }
        );
      }
      const nextAccountId =
        typeof body.accountIdentifier === "string" ? body.accountIdentifier.trim() : undefined;

      const patch: Partial<typeof schema.hostingAccounts.$inferInsert> = {
        vaultCredentialRef: ref,
        lastSyncedAt: new Date(),
      };
      if (body.connectionStatus) {
        patch.connectionStatus = body.connectionStatus;
      } else if (ref) {
        patch.connectionStatus = "connected";
      }
      if (nextPortalUrl !== undefined) {
        patch.portalUrl = nextPortalUrl;
      }
      if (nextAccountId !== undefined) {
        patch.accountIdentifier = nextAccountId;
      }

      const updated = await db
        .update(schema.hostingAccounts)
        .set(patch)
        .where(eq(schema.hostingAccounts.id, body.hostingAccountId))
        .returning();

      await logActivity({
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Updated hosting portal/vault settings for ${updated[0]?.displayName ?? body.hostingAccountId}`,
      });

      return NextResponse.json({ hostingAccount: updated[0] });
    }

    if (body.action === "create_hosting_account" && body.newAccount) {
      const na = body.newAccount;
      if (na.vaultCredentialRef && !isOpaqueVaultRef(na.vaultCredentialRef)) {
        return NextResponse.json(
          { error: "Vault reference must use an opaque scheme (vault://, 1pw://, op://)" },
          { status: 400 }
        );
      }

      const inserted = await db
        .insert(schema.hostingAccounts)
        .values({
          provider: na.provider,
          displayName: na.displayName.trim(),
          ownership: na.ownership,
          accountIdentifier: na.accountIdentifier.trim(),
          serverName: na.serverName?.trim() || "",
          portalUrl: na.portalUrl?.trim() || "",
          vaultCredentialRef: na.vaultCredentialRef?.trim() || "",
          delegatedSignInSupported: Boolean(na.delegatedSignInSupported),
          delegatedProviderType: na.delegatedSignInSupported ? "sandbox_delegated" : "none",
          connectionStatus: na.vaultCredentialRef ? "connected" : "disconnected",
          inventoryDomains: na.inventoryDomains ?? [],
          renewalOwnerId: user.id,
        })
        .returning();

      return NextResponse.json({ hostingAccount: inserted[0] }, { status: 201 });
    }

    return NextResponse.json({ error: "Invalid settings action" }, { status: 400 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
