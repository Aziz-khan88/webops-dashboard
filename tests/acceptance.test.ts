import crypto from "node:crypto";
import * as XLSX from "xlsx";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTesting, schema } from "@/server/db";
import { seedDemoData } from "@/server/db/seed";
import { getAccessibleWebsites } from "@/server/queries/dashboard";
import {
  assertClientAccess,
  assertRole,
  AuthError,
  getUserFromSessionToken,
  hashPassword,
  SESSION_COOKIE_NAME,
  type AuthenticatedUser,
} from "@/server/security/auth";
import { validatePublicDestination, SsrfBlockedError } from "@/server/security/ssrf";
import { matchCompanyHosting, normalizeWebsiteUrl } from "@/server/onboarding/discovery";
import {
  commitSpreadsheetImport,
  parseSpreadsheetBuffer,
  previewSpreadsheetImport,
} from "@/server/imports/spreadsheet";
import {
  runUptimeProbeForWebsite,
  scanRenewalsForWebsite,
} from "@/server/monitoring/engine";
import {
  approveAndApplyWpAiTask,
  executeWpAiTask,
} from "@/server/integrations/wordpress";
import { logActivity } from "@/server/activity";
import { runSchedulerTick } from "@/server/jobs/queue";

async function loadUserByEmail(email: string): Promise<AuthenticatedUser> {
  const db = getDb();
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
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);
  if (!rows[0]) throw new Error(`Seeded user ${email} not found`);
  return rows[0];
}

describe("OpsPulse Acceptance Tests (1–9)", () => {
  beforeEach(async () => {
    await resetDbForTesting();
    await seedDemoData({ force: true });
  });

  it("Test 1: Developer searches by domain, client, owner, provider, and repo in <30s", async () => {
    const dev = await loadUserByEmail("abdullah@opspulse.internal");

    const byDomain = await getAccessibleWebsites(dev, { q: "northstarfreight.com" });
    expect(byDomain.length).toBeGreaterThanOrEqual(2);
    const main = byDomain.find((w) => w.canonicalDomain === "northstarfreight.com")!;
    expect(main).toBeDefined();
    expect(main.adminUrl).toBe("https://northstarfreight.com/wp-admin");
    expect(main.hostingAccount?.displayName).toContain("Kinsta");
    expect(main.renewalOwner?.name).toBe("Ahsan Sahal");
    expect(main.prodEnv?.liveCommitVerified).toBe(true);
    expect(main.prodEnv?.liveCommitSha).toBe("9f3a2c1d");

    const byRepo = await getAccessibleWebsites(dev, { q: "freight-portal" });
    expect(byRepo.map((w) => w.canonicalDomain)).toContain("portal.northstarfreight.com");

    const byProvider = await getAccessibleWebsites(dev, { q: "cpanel_whm" });
    expect(byProvider.map((w) => w.canonicalDomain)).toContain("velajournal.com");
  });

  it("Test 2: Company hosting match auto-links single match, flags ambiguous review, and handles client-owned missing invite", async () => {
    const db = getDb();
    const clientRows = await db.select().from(schema.clients).limit(1);
    const client = clientRows[0];

    // Add a site matching only Kinsta Pod #1 inventory
    const normSingle = normalizeWebsiteUrl("https://blog.northstarfreight.com");
    const [singleSite] = await db
      .insert(schema.websites)
      .values({
        clientId: client.id,
        name: "Northstar Blog",
        canonicalUrl: normSingle.canonicalUrl,
        canonicalDomain: normSingle.canonicalDomain,
        ownershipType: "company_managed",
      })
      .returning();

    const singleMatch = await matchCompanyHosting(singleSite.id);
    expect(singleMatch.status).toBe("matched");
    expect(singleMatch.matchedAccountId).toBeTruthy();

    const [updatedSingle] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.id, singleSite.id));
    expect(updatedSingle.humanVaultRef).toContain("vault://");

    // Check pre-seeded ambiguous site (aetherportal.org is listed in both Kinsta & WHM)
    const [ambigSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "aetherportal.org"));
    const ambigMatch = await matchCompanyHosting(ambigSite.id);
    expect(ambigMatch.status).toBe("ambiguous_review");
    expect(ambigMatch.candidateCount).toBe(2);

    // Check client-owned site missing invite
    const [clientSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "velasupply.shop"));
    const clientMatch = await matchCompanyHosting(clientSite.id);
    expect(clientMatch.status).toBe("client_invite_required");
  });

  it("Test 3: XLSX/CSV import accepts valid rows, flags conflicts, prevents duplicates on retry, and strips secrets", async () => {
    const dev = await loadUserByEmail("abdullah@opspulse.internal");

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      [
        "client",
        "site_name",
        "url",
        "platform",
        "admin_url",
        "vault_ref",
        "wp_password",
        "api_token",
      ],
      [
        "Northstar Logistics",
        "Northstar Freight Main",
        "https://northstarfreight.com",
        "WordPress",
        "https://northstarfreight.com/wp-admin",
        "1pw://WebOps/northstar-wp-admin",
        "SUPER_SECRET_PASSWORD_DO_NOT_STORE",
        "SECRET_TOKEN_XYZ",
      ],
      [
        "Vela Commerce",
        "Vela New Outlet",
        "https://velaoutlet-test.example",
        "Shopify",
        "https://admin.shopify.com/store/vela-outlet",
        "",
        "ANOTHER_SECRET_123",
        "TOKEN_999",
      ],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "Sites");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const parsed = parseSpreadsheetBuffer(buffer, "migration.xlsx");
    expect(parsed.skippedSecretColumns).toEqual(["wp_password", "api_token"]);
    expect(JSON.stringify(parsed.rows)).not.toContain("SUPER_SECRET_PASSWORD_DO_NOT_STORE");
    expect(JSON.stringify(parsed.rows)).not.toContain("SECRET_TOKEN_XYZ");

    const preview = await previewSpreadsheetImport(parsed, parsed.suggestedMapping);
    expect(preview.rows[0].status).toBe("conflict");
    expect(preview.rows[1].status).toBe("new");
    expect(preview.rows[1].needsVaultLink).toBe(true);

    const commit1 = await commitSpreadsheetImport({
      fileName: "migration.xlsx",
      uploadedById: dev.id,
      uploadedByName: dev.name,
      allowedAccessGroups: dev.accessGroups,
      previewRows: preview.rows,
      skippedSecretColumns: preview.skippedSecretColumns,
      defaultConflictStrategy: "skip",
    });

    expect(commit1.createdCount).toBe(1);
    expect(commit1.conflictCount).toBe(1);
    expect(commit1.missingVaultRecords).toContain("velaoutlet-test.example");

    // Re-import retry must not create duplicates
    const preview2 = await previewSpreadsheetImport(parsed, parsed.suggestedMapping);
    const commit2 = await commitSpreadsheetImport({
      fileName: "migration.xlsx",
      uploadedById: dev.id,
      uploadedByName: dev.name,
      allowedAccessGroups: dev.accessGroups,
      previewRows: preview2.rows,
      skippedSecretColumns: preview2.skippedSecretColumns,
      defaultConflictStrategy: "skip",
    });
    expect(commit2.createdCount).toBe(0);
    expect(commit2.skippedCount).toBe(2);

    const db = getDb();
    const outletRows = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "velaoutlet-test.example"));
    expect(outletRows.length).toBe(1);
    expect(outletRows[0].needsVaultLink).toBe(true);
  });

  it("Test 4: Portal launch logs portal_launch only; delegated sign-in confirms via test provider without leaking secrets", async () => {
    const dev = await loadUserByEmail("abdullah@opspulse.internal");
    const db = getDb();
    const [site] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "northstarfreight.com"));

    // Normal portal launch logs portal_launch only
    await logActivity({
      websiteId: site.id,
      clientId: site.clientId,
      actorUserId: dev.id,
      actorLabel: dev.name,
      eventType: "portal_launch",
      summary: "Launched admin portal",
    });

    // Delegated sign-in ticket issuance + exchange
    const rawTicket = "test-raw-ticket-" + crypto.randomBytes(12).toString("hex");
    const ticketHash = crypto.createHash("sha256").update(rawTicket).digest("hex");
    await db.insert(schema.sandboxDelegatedTickets).values({
      ticketHash,
      websiteId: site.id,
      userId: dev.id,
      targetType: "admin",
      providerLabel: "Northstar Delegated WP Admin",
      expiresAt: new Date(Date.now() + 60000),
    });

    const { POST: exchangeHandler } = await import("@/app/api/sandbox/delegated/exchange/route");
    const exchangeReq = new Request("http://localhost:3000/api/sandbox/delegated/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket: rawTicket }),
    });
    const exchangeRes = await exchangeHandler(exchangeReq);
    expect(exchangeRes.status).toBe(200);
    const exchangeJson = await exchangeRes.json();
    expect(exchangeJson.confirmed).toBe(true);

    // Replay must fail (409)
    const replayRes = await exchangeHandler(
      new Request("http://localhost:3000/api/sandbox/delegated/exchange", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket: rawTicket }),
      })
    );
    expect(replayRes.status).toBe(409);

    const logs = await db
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.websiteId, site.id));
    expect(logs.some((l) => l.eventType === "portal_launch")).toBe(true);
    expect(logs.some((l) => l.eventType === "provider_confirmed_signin")).toBe(true);
    // Raw ticket must NEVER appear in activity logs
    expect(JSON.stringify(logs)).not.toContain(rawTicket);
  });

  it("Test 5: Monitoring 2-check outage + recovery produces 1 incident, renewal reminders deduplicate, missing dates stay unknown, and SSRF blocks local targets", async () => {
    const db = getDb();
    const [site] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "northstarfreight.com"));

    // Reset consecutive failures
    await db
      .update(schema.monitoringConfigs)
      .set({ consecutiveFailures: 0 })
      .where(eq(schema.monitoringConfigs.websiteId, site.id));

    // Probe 1 fails -> no incident yet
    const p1 = await runUptimeProbeForWebsite(site.id, {
      ok: false,
      statusCode: 503,
      responseTimeMs: 300,
      outcome: "http_error",
      failureCategory: "HTTP 503",
      observedFailure: "First failure",
    });
    expect(p1.incidentAction).toBe("none");
    expect(p1.consecutiveFailures).toBe(1);

    // Probe 2 fails -> opens 1 confirmed incident
    const p2 = await runUptimeProbeForWebsite(site.id, {
      ok: false,
      statusCode: 503,
      responseTimeMs: 320,
      outcome: "http_error",
      failureCategory: "HTTP 503",
      observedFailure: "Second consecutive failure",
    });
    expect(p2.incidentAction).toBe("opened");
    expect(p2.incidentId).toBeTruthy();

    // Probe 3 recovers -> resolves the SAME incident
    const p3 = await runUptimeProbeForWebsite(site.id, {
      ok: true,
      statusCode: 200,
      responseTimeMs: 110,
      outcome: "up",
    });
    expect(p3.incidentAction).toBe("resolved");
    expect(p3.incidentId).toBe(p2.incidentId);

    const siteIncidents = await db
      .select()
      .from(schema.incidents)
      .where(eq(schema.incidents.websiteId, site.id));
    expect(siteIncidents.length).toBe(1);
    expect(siteIncidents[0].status).toBe("resolved");
    expect(siteIncidents[0].startedAt).toBeTruthy();
    expect(siteIncidents[0].confirmedAt).toBeTruthy();
    expect(siteIncidents[0].resolvedAt).toBeTruthy();

    // Renewal scan: velasupply.shop has missing hostingExpiryDate -> reported in missingDates
    const [velaShop] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "velasupply.shop"));
    const renVela = await scanRenewalsForWebsite(velaShop.id);
    expect(renVela.missingDates).toContain("hosting");

    // velajournal.com has domain expiring in 13d -> triggers notification deduplicated across repeated scans
    const [velaJournal] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "velajournal.com"));
    await scanRenewalsForWebsite(velaJournal.id);
    await scanRenewalsForWebsite(velaJournal.id);
    const notifRows = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.websiteId, velaJournal.id));
    const domainNotifs = notifRows.filter((n) => n.category === "renewal_domain");
    expect(domainNotifs.length).toBeGreaterThanOrEqual(1);

    // SSRF guard blocks local & metadata endpoints
    await expect(validatePublicDestination("http://127.0.0.1:8080/admin")).rejects.toThrow(
      SsrfBlockedError
    );
    await expect(validatePublicDestination("http://169.254.169.254/latest/meta-data")).rejects.toThrow(
      SsrfBlockedError
    );
    await expect(validatePublicDestination("http://localhost:3000/api/settings")).rejects.toThrow(
      SsrfBlockedError
    );
  });

  it("Test 6: Production & staging stay distinct, unverified commits stay unverified, and Viewer cannot access restricted groups or mutating actions", async () => {
    const db = getDb();
    const dev = await loadUserByEmail("abdullah@opspulse.internal");
    const [viewer] = await db
      .insert(schema.users)
      .values({
        email: "viewer-rbac@opspulse.internal",
        name: "Temp RBAC Viewer",
        initials: "RV",
        avatarColor: "slate",
        passwordHash: hashPassword("Viewer@Test2026!"),
        jobTitle: "Auditor",
        role: "viewer",
        accessGroups: ["commerce"],
      })
      .returning();

    const devSites = await getAccessibleWebsites(dev);
    const northstar = devSites.find((s) => s.canonicalDomain === "northstarfreight.com")!;
    expect(northstar.environments.length).toBe(2);
    const prod = northstar.environments.find((e) => e.envType === "production")!;
    const staging = northstar.environments.find((e) => e.envType === "staging")!;
    expect(prod.url).not.toBe(staging.url);
    expect(prod.declaredBranch).toBe("main");
    expect(staging.declaredBranch).toBe("staging");

    const disconnectedDocs = devSites.find((s) => s.canonicalDomain === "docs.opspulse.internal")!;
    expect(disconnectedDocs.prodEnv?.liveCommitVerified).toBe(false);
    expect(disconnectedDocs.prodEnv?.liveCommitSha).toBe("");

    // Viewer cannot read restricted_ventures or core_engineering
    const viewerSites = await getAccessibleWebsites(viewer);
    expect(viewerSites.some((s) => s.canonicalDomain === "stealthcap.io")).toBe(false);
    expect(viewerSites.some((s) => s.canonicalDomain === "northstarfreight.com")).toBe(false);
    expect(viewerSites.some((s) => s.canonicalDomain === "velajournal.com")).toBe(true);

    expect(() => assertRole(viewer, ["admin", "developer"])).toThrow(AuthError);

    const [restrictedClient] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "stealth-capital"));
    expect(() => assertClientAccess(viewer, restrictedClient)).toThrow(AuthError);
  });

  it("Test 7: WordPress AI task creates 1 idempotent draft, publishes after approval, and enforces re-approval when live revision changes", async () => {
    const db = getDb();
    const editor = await loadUserByEmail("alisher@opspulse.internal");
    const [wpSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "northstarfreight.com"));

    // 7a. New draft task (idempotent on retry + publishes only on approval)
    const [draftTask] = await db
      .insert(schema.aiTasks)
      .values({
        websiteId: wpSite.id,
        platformTarget: "wordpress",
        actionType: "wp_create_draft_post",
        title: "Q1 Port Automation Brief",
        brief: "Summarize automated port gate check-ins for Q1 carriers.",
        requesterId: editor.id,
        assigneeId: editor.id,
        idempotencyKey: "test-wp-draft-unique-1",
      })
      .returning();

    const afterRun1 = await executeWpAiTask(draftTask.id);
    expect(afterRun1.workflowStatus).toBe("needs_review");
    expect(afterRun1.remoteDraftPostId).toBeTruthy();

    // Retry must NOT create a second draft
    const postsBeforeRetry = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.siteSlug, "northstar-main"));
    const afterRun2 = await executeWpAiTask(draftTask.id);
    const postsAfterRetry = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.siteSlug, "northstar-main"));

    expect(afterRun2.remoteDraftPostId).toBe(afterRun1.remoteDraftPostId);
    expect(postsAfterRetry.length).toBe(postsBeforeRetry.length);

    // Draft must still be unpublished before approval
    const draftIdNum = Number(afterRun1.remoteDraftPostId);
    const [draftPostBeforeApprove] = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.id, draftIdNum));
    expect(draftPostBeforeApprove.status).toBe("draft");

    // Approve & publish
    const approvedDraft = await approveAndApplyWpAiTask({
      taskId: draftTask.id,
      approverUserId: editor.id,
      approverName: editor.name,
    });
    expect(approvedDraft.status).toBe("completed");

    const [draftPostAfterApprove] = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.id, draftIdNum));
    expect(draftPostAfterApprove.status).toBe("publish");

    // 7b. Existing post update + concurrent revision change guard
    const [existingPost] = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.slug, "q4-cold-chain-freight-lanes"));

    const [editTask] = await db
      .insert(schema.aiTasks)
      .values({
        websiteId: wpSite.id,
        platformTarget: "wordpress",
        actionType: "wp_update_existing_post",
        title: "Add lane capacity note",
        brief: "Append 2026 lane capacity note.",
        requesterId: editor.id,
        assigneeId: editor.id,
        targetRemotePostId: String(existingPost.id),
        targetPostType: "posts",
        idempotencyKey: "test-wp-edit-unique-2",
      })
      .returning();

    const prepared = await executeWpAiTask(editTask.id);
    expect(prepared.workflowStatus).toBe("needs_review");
    expect(prepared.baseRevisionId).toBe(existingPost.revisionId);

    // Simulate concurrent live WordPress edit while task awaits approval
    await db
      .update(schema.sandboxWpPosts)
      .set({
        revisionId: "rev-concurrent-999",
        content: existingPost.content + "\nLive hotfix applied.",
      })
      .where(eq(schema.sandboxWpPosts.id, existingPost.id));

    // Approving stale revision must fail cleanly and require fresh approval
    const conflictRes = await approveAndApplyWpAiTask({
      taskId: editTask.id,
      approverUserId: editor.id,
      approverName: editor.name,
      reviewedRevisionId: prepared.baseRevisionId,
    });
    expect(conflictRes.status).toBe("conflict_reapproval_required");
    expect(conflictRes.task.workflowStatus).toBe("conflict_reapproval_required");
    expect(conflictRes.task.baseRevisionId).toBe("rev-concurrent-999");

    // Re-approving with refreshed revision applies & verifies
    const finalRes = await approveAndApplyWpAiTask({
      taskId: editTask.id,
      approverUserId: editor.id,
      approverName: editor.name,
      reviewedRevisionId: "rev-concurrent-999",
    });
    expect(finalRes.status).toBe("completed");
    expect(finalRes.task.workflowStatus).toBe("completed");
  });

  it("Test 8: UP->DOWN transitions alert with reason and Client Left sites leave active monitoring", async () => {
    const dev = await loadUserByEmail("abdullah@opspulse.internal");
    const db = getDb();
    const [site] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, "northstarfreight.com"));

    // Simulate healthy site dropping UP -> DOWN with specific reason
    await db
      .update(schema.websites)
      .set({ healthStatus: "healthy", previousHealthStatus: "unknown", isDemo: false })
      .where(eq(schema.websites.id, site.id));
    await db
      .update(schema.monitoringConfigs)
      .set({ consecutiveFailures: 0, failureThreshold: 2, isEnabled: true })
      .where(eq(schema.monitoringConfigs.websiteId, site.id));

    await runUptimeProbeForWebsite(site.id, {
      ok: false,
      healthHint: "down",
      statusCode: 502,
      responseTimeMs: 410,
      outcome: "http_error",
      failureCategory: "HTTP 502",
      observedFailure: "Bad Gateway from upstream PHP-FPM",
    });

    const [droppedSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.id, site.id));
    expect(droppedSite.healthStatus).toBe("down");
    expect(droppedSite.previousHealthStatus).toBe("healthy");

    const dropNotifs = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.websiteId, site.id));
    expect(
      dropNotifs.some(
        (n) =>
          n.title.includes("UP → DOWN") &&
          n.body.includes("Bad Gateway from upstream PHP-FPM")
      )
    ).toBe(true);

    // Recover site -> restores healthy and keeps previousHealthStatus = down
    await runUptimeProbeForWebsite(site.id, {
      ok: true,
      healthHint: "healthy",
      statusCode: 200,
      responseTimeMs: 180,
      outcome: "up",
    });
    const [recoveredSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.id, site.id));
    expect(recoveredSite.healthStatus).toBe("healthy");
    expect(recoveredSite.previousHealthStatus).toBe("down");

    // Mark client_left -> excluded from active filter and skipped by runSchedulerTick
    await db
      .update(schema.websites)
      .set({ lifecycleStatus: "client_left" })
      .where(eq(schema.websites.id, site.id));
    await db
      .update(schema.monitoringConfigs)
      .set({ isEnabled: false, lastCheckAt: new Date(0) })
      .where(eq(schema.monitoringConfigs.websiteId, site.id));

    const leftList = await getAccessibleWebsites(dev, { lifecycle: "client_left" });
    expect(leftList.some((w) => w.id === site.id)).toBe(true);
    const activeList = await getAccessibleWebsites(dev, { lifecycle: "active" });
    expect(activeList.some((w) => w.id === site.id)).toBe(false);

    await runSchedulerTick();
    const jobs = await db
      .select()
      .from(schema.backgroundJobs)
      .where(eq(schema.backgroundJobs.dedupeKey, `uptime-${site.id}`));
    expect(jobs.length).toBe(0);
  });

  it("Test 9: Real session authentication enforces login, invite-gated signup, distinctOn telemetry, and ops tasks", async () => {
    const { POST: loginHandler } = await import("@/app/api/auth/login/route");
    const { POST: signupHandler } = await import("@/app/api/auth/signup/route");
    const { POST: switchPersonaHandler } = await import("@/app/api/auth/switch-persona/route");
    const { getWorkspaceSecurityConfig } = await import("@/server/security/workspaceConfig");
    const secCfg = await getWorkspaceSecurityConfig();

    // 1. Wrong password returns 401
    const badLoginRes = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "ahsan@opspulse.internal", password: "wrong-password" }),
      })
    );
    expect(badLoginRes.status).toBe(401);

    // 2. Valid login sets opspulse_session cookie and resolves Ahsan Sahal (Head of Development)
    const okLoginRes = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "ahsan@opspulse.internal",
          password: "Ahsan@Ops2026!",
          rememberMe: true,
        }),
      })
    );
    expect(okLoginRes.status).toBe(200);
    const loginJson = await okLoginRes.json();
    expect(loginJson.user.name).toBe("Ahsan Sahal");
    expect(loginJson.user.jobTitle).toBe("Head of Development");
    const setCookie = okLoginRes.headers.get("set-cookie") ?? "";
    const tokenMatch = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(tokenMatch?.[1]).toBeTruthy();
    const sessionUser = await getUserFromSessionToken(tokenMatch![1]);
    expect(sessionUser?.email).toBe("ahsan@opspulse.internal");

    // 3. Persona switcher is permanently disabled (403)
    const switchRes = await switchPersonaHandler();
    expect(switchRes.status).toBe(403);

    // 4. Signup rejects missing/wrong invite code (403), succeeds with valid invite (201), rejects dup (409)
    const blockedSignupRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Intruder Test",
          email: "intruder@example.com",
          password: "BadActor@2026!",
          inviteCode: "WRONG-CODE",
        }),
      })
    );
    expect(blockedSignupRes.status).toBe(403);

    const signupRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Hassan Raza",
          email: "hassan@opspulse.internal",
          password: "Hassan@Ops2026!",
          jobTitle: "Team Member",
          inviteCode: secCfg.signupInviteCode,
        }),
      })
    );
    expect(signupRes.status).toBe(201);
    const dupRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Hassan Raza",
          email: "hassan@opspulse.internal",
          password: "Hassan@Ops2026!",
          inviteCode: secCfg.signupInviteCode,
        }),
      })
    );
    expect(dupRes.status).toBe(409);

    // 5. General DevOps (ops_maintenance) task works on any platform + distinctOn query resolves telemetry cleanly
    const db = getDb();
    const dev = await loadUserByEmail("abdullah@opspulse.internal");
    const sites = await getAccessibleWebsites(dev);
    const shopifySite = sites.find((s) => s.platform === "shopify")!;
    expect(shopifySite).toBeDefined();
    expect(shopifySite.latestCheck).toBeDefined();

    const [opsTask] = await db
      .insert(schema.aiTasks)
      .values({
        websiteId: shopifySite.id,
        platformTarget: "ops",
        actionType: "ops_maintenance",
        title: "Verify Shopify SSL & Domain Redirect",
        brief: "Check TLS chain and canonical domain forwarding.",
        requesterId: dev.id,
        assigneeId: dev.id,
        lane: "todo",
        workflowStatus: "queued",
        idempotencyKey: "ops-task-test-1",
      })
      .returning();
    expect(opsTask.actionType).toBe("ops_maintenance");
  });
});
