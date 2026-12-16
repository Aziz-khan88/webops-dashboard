import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { logActivity } from "@/server/activity";

function extractGithubRepoPath(repoUrl: string): string | null {
  const match = repoUrl.match(/github\.com\/([^/]+\/[^/.]+)(?:\.git)?/i);
  return match ? match[1] : null;
}

export async function fetchGithubBranchCommit(
  repoUrl: string,
  branch: string,
  token?: string
): Promise<{ sha: string; deployedAt: Date | null; statusCode: number } | null> {
  const repoPath = extractGithubRepoPath(repoUrl);
  if (!repoPath) return null;
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "OpsPulse-WebOps",
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const res = await fetch(
    `https://api.github.com/repos/${repoPath}/commits/${encodeURIComponent(branch || "main")}`,
    {
      headers,
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!res.ok) {
    return { sha: "", deployedAt: null, statusCode: res.status };
  }
  const data = (await res.json()) as {
    sha?: string;
    commit?: { committer?: { date?: string } };
  };
  const sha = data.sha ? data.sha.slice(0, 8) : "";
  const deployedAt = data.commit?.committer?.date ? new Date(data.commit.committer.date) : null;
  return { sha, deployedAt, statusCode: res.status };
}

export async function syncEnvironmentDeployment(environmentId: number): Promise<{
  environmentId: number;
  connectionStatus: string;
  liveCommitVerified: boolean;
  liveCommitSha: string;
}> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.websiteEnvironments)
    .where(eq(schema.websiteEnvironments.id, environmentId))
    .limit(1);

  const env = rows[0];
  if (!env) {
    throw new Error(`Environment ${environmentId} not found`);
  }

  const now = new Date();

  if (env.providerType === "github") {
    const token = process.env.GITHUB_TOKEN?.trim();
    const repoPath = env.providerProjectId || extractGithubRepoPath(env.repoUrl);

    if (!token || !repoPath) {
      await db
        .update(schema.websiteEnvironments)
        .set({
          connectionStatus: "disconnected",
          deploymentStatus: env.liveCommitVerified ? "stale" : "disconnected",
          liveCommitVerified: false,
          liveCommitSha: "",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      return {
        environmentId,
        connectionStatus: "disconnected",
        liveCommitVerified: false,
        liveCommitSha: "",
      };
    }

    try {
      const branch = env.declaredBranch || "main";
      const gh = await fetchGithubBranchCommit(env.repoUrl || repoPath, branch, token);
      if (!gh || !gh.sha) {
        throw new Error(`GitHub API ${gh?.statusCode ?? "unavailable"}`);
      }
      const sha = gh.sha;
      const deployedAt = gh.deployedAt ?? now;

      await db
        .update(schema.websiteEnvironments)
        .set({
          liveCommitSha: sha,
          liveCommitVerified: Boolean(sha),
          lastDeployedAt: deployedAt,
          deploymentStatus: "ready",
          connectionStatus: "connected",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      await db
        .update(schema.providerIntegrations)
        .set({ status: "connected", lastSuccessfulSyncAt: now, lastError: "" })
        .where(eq(schema.providerIntegrations.providerKey, "github"));

      await logActivity({
        websiteId: env.websiteId,
        actorLabel: "Deployment Sync",
        eventType: "deployment_update",
        summary: `Verified GitHub ${env.envType} commit ${sha} on branch ${branch}`,
        metadata: { environmentId, provider: "github", branch, sha },
      });

      return {
        environmentId,
        connectionStatus: "connected",
        liveCommitVerified: Boolean(sha),
        liveCommitSha: sha,
      };
    } catch (err) {
      await db
        .update(schema.websiteEnvironments)
        .set({
          connectionStatus: "error",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      await db
        .update(schema.providerIntegrations)
        .set({
          status: "error",
          lastError: err instanceof Error ? err.message : "GitHub sync failed",
        })
        .where(eq(schema.providerIntegrations.providerKey, "github"));

      return {
        environmentId,
        connectionStatus: "error",
        liveCommitVerified: env.liveCommitVerified,
        liveCommitSha: env.liveCommitSha,
      };
    }
  }

  if (env.providerType === "vercel") {
    const token = process.env.VERCEL_TOKEN?.trim();
    if (!token || !env.providerProjectId) {
      if (env.repoUrl) {
        try {
          const gh = await fetchGithubBranchCommit(
            env.repoUrl,
            env.declaredBranch || "main",
            process.env.GITHUB_TOKEN?.trim()
          );
          if (gh?.sha) {
            await db
              .update(schema.websiteEnvironments)
              .set({
                liveCommitSha: gh.sha,
                liveCommitVerified: true,
                lastDeployedAt: gh.deployedAt ?? now,
                deploymentStatus: "ready",
                connectionStatus: "connected",
                lastSyncedAt: now,
              })
              .where(eq(schema.websiteEnvironments.id, environmentId));
            return {
              environmentId,
              connectionStatus: "connected",
              liveCommitVerified: true,
              liveCommitSha: gh.sha,
            };
          }
        } catch {
          // fall through to clean disconnected state
        }
      }
      await db
        .update(schema.websiteEnvironments)
        .set({
          connectionStatus: "disconnected",
          deploymentStatus: "disconnected",
          liveCommitVerified: false,
          liveCommitSha: "",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      return {
        environmentId,
        connectionStatus: "disconnected",
        liveCommitVerified: false,
        liveCommitSha: "",
      };
    }

    try {
      const teamParam = process.env.VERCEL_TEAM_ID
        ? `&teamId=${encodeURIComponent(process.env.VERCEL_TEAM_ID)}`
        : "";
      const target = env.envType === "production" ? "production" : "preview";
      const res = await fetch(
        `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(env.providerProjectId)}&target=${target}&limit=1${teamParam}`,
        {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!res.ok) {
        throw new Error(`Vercel API ${res.status}`);
      }
      const data = (await res.json()) as {
        deployments?: Array<{
          state?: string;
          createdAt?: number;
          meta?: { githubCommitSha?: string };
        }>;
      };
      const latest = data.deployments?.[0];
      const sha = latest?.meta?.githubCommitSha?.slice(0, 8) || "";
      const deployedAt = latest?.createdAt ? new Date(latest.createdAt) : now;

      await db
        .update(schema.websiteEnvironments)
        .set({
          liveCommitSha: sha,
          liveCommitVerified: Boolean(sha),
          lastDeployedAt: deployedAt,
          deploymentStatus: latest?.state === "ERROR" ? "failed" : "ready",
          connectionStatus: "connected",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      await db
        .update(schema.providerIntegrations)
        .set({ status: "connected", lastSuccessfulSyncAt: now, lastError: "" })
        .where(eq(schema.providerIntegrations.providerKey, "vercel"));

      return {
        environmentId,
        connectionStatus: "connected",
        liveCommitVerified: Boolean(sha),
        liveCommitSha: sha,
      };
    } catch {
      await db
        .update(schema.websiteEnvironments)
        .set({ connectionStatus: "error", lastSyncedAt: now })
        .where(eq(schema.websiteEnvironments.id, environmentId));
      return {
        environmentId,
        connectionStatus: "error",
        liveCommitVerified: env.liveCommitVerified,
        liveCommitSha: env.liveCommitSha,
      };
    }
  }

  if (env.providerType === "aws_amplify") {
    const hasAws = Boolean(process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim());
    if (!hasAws) {
      if (env.repoUrl) {
        try {
          const gh = await fetchGithubBranchCommit(
            env.repoUrl,
            env.declaredBranch || "main",
            process.env.GITHUB_TOKEN?.trim()
          );
          if (gh?.sha) {
            await db
              .update(schema.websiteEnvironments)
              .set({
                liveCommitSha: gh.sha,
                liveCommitVerified: true,
                lastDeployedAt: gh.deployedAt ?? now,
                deploymentStatus: "ready",
                connectionStatus: "connected",
                lastSyncedAt: now,
              })
              .where(eq(schema.websiteEnvironments.id, environmentId));
            return {
              environmentId,
              connectionStatus: "connected",
              liveCommitVerified: true,
              liveCommitSha: gh.sha,
            };
          }
        } catch {
          // fall through to disconnected
        }
      }
      await db
        .update(schema.websiteEnvironments)
        .set({
          connectionStatus: "disconnected",
          deploymentStatus: "disconnected",
          liveCommitVerified: false,
          liveCommitSha: "",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, environmentId));

      return {
        environmentId,
        connectionStatus: "disconnected",
        liveCommitVerified: false,
        liveCommitSha: "",
      };
    }
  }

  return {
    environmentId,
    connectionStatus: env.connectionStatus,
    liveCommitVerified: env.liveCommitVerified,
    liveCommitSha: env.liveCommitSha,
  };
}
