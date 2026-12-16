import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { syncEnvironmentDeployment } from "@/server/integrations/deployments";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

interface EnvPayload {
  id?: number;
  envType: "production" | "staging" | "preview";
  url: string;
  repoUrl?: string;
  providerType?: "github" | "vercel" | "aws_amplify" | "manual";
  providerProjectId?: string;
  accountOrTeam?: string;
  awsService?: string;
  awsRegion?: string;
  declaredBranch?: string;
  deploymentPortalUrl?: string;
  connectionStatus?: "connected" | "disconnected" | "stale" | "error";
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    const { website, client } = await assertWebsiteAccess(user, websiteId);

    const body = (await req.json().catch(() => ({}))) as {
      action?: "sync_all" | "upsert_env" | "delete_env";
      envId?: number;
      environment?: EnvPayload;
      env?: EnvPayload;
    };

    const db = getDb();

    if (body.action === "delete_env" && typeof body.envId === "number") {
      const deleted = await db
        .delete(schema.websiteEnvironments)
        .where(
          and(
            eq(schema.websiteEnvironments.id, body.envId),
            eq(schema.websiteEnvironments.websiteId, websiteId)
          )
        )
        .returning();
      if (!deleted[0]) {
        return NextResponse.json({ error: "Environment not found" }, { status: 404 });
      }
      await logActivity({
        websiteId,
        clientId: client.id,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "deployment_update",
        summary: `Removed ${deleted[0].envType} environment (${deleted[0].repoUrl || deleted[0].url}) for ${website.canonicalDomain}`,
      });
      return NextResponse.json({ deleted: true });
    }

    const upsertPayload = body.environment ?? body.env;
    if (body.action === "upsert_env" && upsertPayload) {
      const env = upsertPayload;
      const repoUrl = (env.repoUrl ?? "").trim();
      const awsService = (env.awsService ?? "").trim();
      const awsRegion = (env.awsRegion ?? "").trim();
      const connectionStatus =
        env.connectionStatus ?? (repoUrl || awsService ? "connected" : "disconnected");
      const deploymentStatus = repoUrl || awsService ? "ready" : "manual";

      if (env.id) {
        const updated = await db
          .update(schema.websiteEnvironments)
          .set({
            envType: env.envType,
            url: (env.url ?? "").trim() || website.canonicalUrl,
            repoUrl,
            providerType: env.providerType ?? "manual",
            providerProjectId: (env.providerProjectId ?? "").trim(),
            accountOrTeam: (env.accountOrTeam ?? "").trim(),
            awsService,
            awsRegion,
            declaredBranch: (env.declaredBranch ?? "main").trim() || "main",
            deploymentPortalUrl: (env.deploymentPortalUrl ?? "").trim(),
            connectionStatus,
            deploymentStatus,
            lastSyncedAt: new Date(),
          })
          .where(
            and(
              eq(schema.websiteEnvironments.id, env.id),
              eq(schema.websiteEnvironments.websiteId, websiteId)
            )
          )
          .returning();
        if (!updated[0]) {
          return NextResponse.json({ error: "Environment not found" }, { status: 404 });
        }
        await logActivity({
          websiteId,
          clientId: client.id,
          actorUserId: user.id,
          actorLabel: user.name,
          eventType: "deployment_update",
          summary: `Updated ${env.envType} environment record for ${website.canonicalDomain}`,
        });
        return NextResponse.json({ environment: updated[0] });
      }

      const inserted = await db
        .insert(schema.websiteEnvironments)
        .values({
          websiteId,
          envType: env.envType,
          url: (env.url ?? "").trim() || website.canonicalUrl,
          repoUrl,
          providerType: env.providerType ?? "manual",
          providerProjectId: (env.providerProjectId ?? "").trim(),
          accountOrTeam: (env.accountOrTeam ?? "").trim(),
          awsService,
          awsRegion,
          declaredBranch: (env.declaredBranch ?? "main").trim() || "main",
          liveCommitVerified: false,
          deploymentStatus,
          deploymentPortalUrl: (env.deploymentPortalUrl ?? "").trim(),
          connectionStatus,
          lastSyncedAt: new Date(),
        })
        .returning();

      await logActivity({
        websiteId,
        clientId: client.id,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "deployment_update",
        summary: `Added ${env.envType} environment for ${website.canonicalDomain}`,
      });
      return NextResponse.json({ environment: inserted[0] }, { status: 201 });
    }

    const envs = await db
      .select()
      .from(schema.websiteEnvironments)
      .where(eq(schema.websiteEnvironments.websiteId, websiteId));

    const results = [];
    for (const env of envs) {
      results.push(await syncEnvironmentDeployment(env.id));
    }

    return NextResponse.json({ synced: results });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
