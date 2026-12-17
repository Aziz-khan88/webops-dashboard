import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";

export type AlertChannelType = "auto" | "slack" | "discord" | "generic";

export interface WorkspaceSecurityConfig {
  signupInviteCode: string;
  alertWebhookUrl: string;
  alertChannelType: AlertChannelType;
  trustpilotApiKey: string;
  trustpilotWebhookSecret: string;
}

const KEY = "workspace_security";

function defaultInviteCode(): string {
  return process.env.WORKSPACE_INVITE_CODE?.trim() || "OPS-TEAM-2026";
}

function defaultWebhookUrl(): string {
  return process.env.ALERT_WEBHOOK_URL?.trim() || "";
}

function defaultTrustpilotApiKey(): string {
  return process.env.TRUSTPILOT_API_KEY?.trim() || "";
}

function defaultTrustpilotWebhookSecret(): string {
  return process.env.TRUSTPILOT_WEBHOOK_SECRET?.trim() || "opspulse-trustpilot-webhook";
}

export async function getWorkspaceSecurityConfig(): Promise<WorkspaceSecurityConfig> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.schedulerState)
    .where(eq(schema.schedulerState.key, KEY))
    .limit(1);

  const meta = (rows[0]?.metadata ?? {}) as Partial<WorkspaceSecurityConfig>;
  return {
    signupInviteCode:
      typeof meta.signupInviteCode === "string" && meta.signupInviteCode.trim()
        ? meta.signupInviteCode.trim()
        : defaultInviteCode(),
    alertWebhookUrl:
      typeof meta.alertWebhookUrl === "string"
        ? meta.alertWebhookUrl.trim()
        : defaultWebhookUrl(),
    alertChannelType:
      meta.alertChannelType === "slack" ||
      meta.alertChannelType === "discord" ||
      meta.alertChannelType === "generic" ||
      meta.alertChannelType === "auto"
        ? meta.alertChannelType
        : "auto",
    trustpilotApiKey:
      typeof meta.trustpilotApiKey === "string" && meta.trustpilotApiKey.trim()
        ? meta.trustpilotApiKey.trim()
        : defaultTrustpilotApiKey(),
    trustpilotWebhookSecret:
      typeof meta.trustpilotWebhookSecret === "string" && meta.trustpilotWebhookSecret.trim()
        ? meta.trustpilotWebhookSecret.trim()
        : defaultTrustpilotWebhookSecret(),
  };
}

export async function updateWorkspaceSecurityConfig(
  patch: Partial<WorkspaceSecurityConfig>
): Promise<WorkspaceSecurityConfig> {
  const current = await getWorkspaceSecurityConfig();
  const next: WorkspaceSecurityConfig = {
    signupInviteCode:
      typeof patch.signupInviteCode === "string" && patch.signupInviteCode.trim()
        ? patch.signupInviteCode.trim()
        : current.signupInviteCode,
    alertWebhookUrl:
      typeof patch.alertWebhookUrl === "string" ? patch.alertWebhookUrl.trim() : current.alertWebhookUrl,
    alertChannelType: patch.alertChannelType ?? current.alertChannelType,
    trustpilotApiKey:
      typeof patch.trustpilotApiKey === "string"
        ? patch.trustpilotApiKey.trim()
        : current.trustpilotApiKey,
    trustpilotWebhookSecret:
      typeof patch.trustpilotWebhookSecret === "string" && patch.trustpilotWebhookSecret.trim()
        ? patch.trustpilotWebhookSecret.trim()
        : current.trustpilotWebhookSecret,
  };

  const db = getDb();
  const now = new Date();
  await db
    .insert(schema.schedulerState)
    .values({
      key: KEY,
      lastRunAt: now,
      metadata: next as unknown as Record<string, unknown>,
    })
    .onConflictDoUpdate({
      target: schema.schedulerState.key,
      set: {
        lastRunAt: now,
        metadata: next as unknown as Record<string, unknown>,
      },
    });

  return next;
}

export async function regenerateWorkspaceInviteCode(): Promise<WorkspaceSecurityConfig> {
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return updateWorkspaceSecurityConfig({ signupInviteCode: `OPS-${suffix}` });
}
