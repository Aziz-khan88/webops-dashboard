import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export type UserRole = "admin" | "developer" | "content_editor" | "viewer";
export type PlatformType = "wordpress" | "shopify" | "custom" | "other";
export type OwnershipType = "company_managed" | "client_owned" | "shared";
export type HealthStatus = "healthy" | "degraded" | "down" | "unknown";
export type LifecycleStatus = "active" | "client_left" | "paused" | "archived";
export type AutoRenewStatus = "enabled" | "disabled" | "unknown";
export type SocialPlatform =
  | "facebook"
  | "instagram"
  | "linkedin"
  | "twitter_x"
  | "youtube"
  | "tiktok"
  | "pinterest"
  | "threads"
  | "trustpilot"
  | "other";
export type SocialLinkStatus = "active" | "restricted" | "broken" | "unknown";
export type SocialActivityStatus =
  | "active_recent"
  | "stale"
  | "live_unverified"
  | "broken"
  | "unknown";

export interface FieldProvenanceEntry {
  source: string;
  checkedAt: string;
  status: "verified" | "suggested" | "needs_input";
  manualLocked?: boolean;
}

export interface IncidentTimelineEntry {
  at: string;
  event: string;
  detail: string;
  statusCode?: number | null;
}

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    initials: text("initials").notNull(),
    avatarColor: text("avatar_color").notNull().default("violet"),
    passwordHash: text("password_hash").notNull(),
    jobTitle: text("job_title").notNull().default("Team Member"),
    role: text("role").$type<UserRole>().notNull().default("developer"),
    accessGroups: jsonb("access_groups").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email)]
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sessions_token_hash_idx").on(t.tokenHash)]
);

export const clients = pgTable(
  "clients",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    recordType: text("record_type").$type<"client" | "in_house">().notNull().default("client"),
    niche: text("niche").notNull().default(""),
    audience: text("audience").notNull().default(""),
    internalOwnerId: integer("internal_owner_id").references(() => users.id, {
      onDelete: "set null",
    }),
    accessGroup: text("access_group").notNull().default("core_engineering"),
    isRestricted: boolean("is_restricted").notNull().default(false),
    trustpilotDomain: text("trustpilot_domain").notNull().default(""),
    trustpilotUrl: text("trustpilot_url").notNull().default(""),
    trustpilotBusinessUnitId: text("trustpilot_business_unit_id").notNull().default(""),
    trustpilotEnabled: boolean("trustpilot_enabled").notNull().default(true),
    socialScrapeEnabled: boolean("social_scrape_enabled").notNull().default(true),
    lastSocialScrapedAt: timestamp("last_social_scraped_at", { withTimezone: true }),
    lastTrustpilotCheckedAt: timestamp("last_trustpilot_checked_at", { withTimezone: true }),
    departmentMetadata: jsonb("department_metadata")
      .$type<{
        seo?: Record<string, unknown>;
        smm?: Record<string, unknown>;
        sales?: Record<string, unknown>;
      }>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("clients_slug_idx").on(t.slug)]
);

export const hostingAccounts = pgTable("hosting_accounts", {
  id: serial("id").primaryKey(),
  provider: text("provider")
    .$type<
      "wp_engine" | "kinsta" | "cpanel_whm" | "vercel" | "aws" | "shopify" | "cloudways" | "other"
    >()
    .notNull(),
  displayName: text("display_name").notNull(),
  ownership: text("ownership").$type<"company" | "client">().notNull().default("company"),
  accountIdentifier: text("account_identifier").notNull(),
  serverName: text("server_name").notNull().default(""),
  portalUrl: text("portal_url").notNull().default(""),
  vaultCredentialRef: text("vault_credential_ref").notNull().default(""),
  delegatedSignInSupported: boolean("delegated_signin_supported").notNull().default(false),
  delegatedProviderType: text("delegated_provider_type")
    .$type<"sandbox_delegated" | "whm_session" | "wp_sso" | "none">()
    .notNull()
    .default("none"),
  connectionStatus: text("connection_status")
    .$type<"connected" | "disconnected" | "pending_invite" | "error">()
    .notNull()
    .default("connected"),
  inventoryDomains: jsonb("inventory_domains").$type<string[]>().notNull().default([]),
  hostingExpiryDate: timestamp("hosting_expiry_date", { withTimezone: true }),
  autoRenew: text("auto_renew").$type<AutoRenewStatus>().notNull().default("unknown"),
  renewalOwnerId: integer("renewal_owner_id").references(() => users.id, {
    onDelete: "set null",
  }),
  billingDataAvailable: boolean("billing_data_available").notNull().default(true),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const websites = pgTable(
  "websites",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    canonicalDomain: text("canonical_domain").notNull(),
    platform: text("platform").$type<PlatformType>().notNull().default("wordpress"),
    platformDetail: text("platform_detail").notNull().default(""),
    ownershipType: text("ownership_type")
      .$type<OwnershipType>()
      .notNull()
      .default("company_managed"),
    onboardingStatus: text("onboarding_status")
      .$type<"pending_discovery" | "needs_review" | "waiting_client_access" | "active">()
      .notNull()
      .default("active"),
    healthStatus: text("health_status").$type<HealthStatus>().notNull().default("unknown"),
    previousHealthStatus: text("previous_health_status").$type<HealthStatus>().notNull().default("unknown"),
    lastStatusChangeAt: timestamp("last_status_change_at", { withTimezone: true }),
    lifecycleStatus: text("lifecycle_status").$type<LifecycleStatus>().notNull().default("active"),
    lifecycleNote: text("lifecycle_note").notNull().default(""),
    lastWorkUpdateAt: timestamp("last_work_update_at", { withTimezone: true }),
    lastWorkSummary: text("last_work_summary").notNull().default(""),
    internalOwnerId: integer("internal_owner_id").references(() => users.id, {
      onDelete: "set null",
    }),

    adminUrl: text("admin_url").notNull().default(""),
    humanVaultRef: text("human_vault_ref").notNull().default(""),
    serviceVaultRef: text("service_vault_ref").notNull().default(""),
    delegatedAdminEnabled: boolean("delegated_admin_enabled").notNull().default(false),
    wpConnectorStatus: text("wp_connector_status")
      .$type<"connected" | "disconnected" | "sandbox" | "error">()
      .notNull()
      .default("disconnected"),
    wpApiBaseUrl: text("wp_api_base_url").notNull().default(""),

    hostingAccountId: integer("hosting_account_id").references(() => hostingAccounts.id, {
      onDelete: "set null",
    }),
    hostMatchStatus: text("host_match_status")
      .$type<
        | "matched"
        | "ambiguous_review"
        | "missing_credential"
        | "client_invite_required"
        | "manual_verified"
        | "unmatched"
      >()
      .notNull()
      .default("unmatched"),
    hostMatchCandidates: jsonb("host_match_candidates")
      .$type<Array<{ hostingAccountId: number; displayName: string; provider: string; matchedDomain: string }>>()
      .notNull()
      .default([]),
    missingAccessInstruction: text("missing_access_instruction").notNull().default(""),

    registrarName: text("registrar_name").notNull().default(""),
    registrarPortalUrl: text("registrar_portal_url").notNull().default(""),
    dnsProvider: text("dns_provider").notNull().default(""),
    publicEndpointIp: text("public_endpoint_ip").notNull().default(""),
    originIp: text("origin_ip").notNull().default(""),

    domainExpiryDate: timestamp("domain_expiry_date", { withTimezone: true }),
    domainAutoRenew: text("domain_auto_renew").$type<AutoRenewStatus>().notNull().default("unknown"),
    sslExpiryDate: timestamp("ssl_expiry_date", { withTimezone: true }),
    sslIssuer: text("ssl_issuer").notNull().default(""),
    sslAutoRenew: text("ssl_auto_renew").$type<AutoRenewStatus>().notNull().default("unknown"),
    hostingExpiryDate: timestamp("hosting_expiry_date", { withTimezone: true }),
    hostingAutoRenew: text("hosting_auto_renew").$type<AutoRenewStatus>().notNull().default("unknown"),
    renewalOwnerId: integer("renewal_owner_id").references(() => users.id, {
      onDelete: "set null",
    }),
    billingDataAvailable: boolean("billing_data_available").notNull().default(false),

    fieldProvenance: jsonb("field_provenance")
      .$type<Record<string, FieldProvenanceEntry>>()
      .notNull()
      .default({}),
    needsVaultLink: boolean("needs_vault_link").notNull().default(false),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("websites_canonical_domain_idx").on(t.canonicalDomain)]
);

export const websiteDomains = pgTable(
  "website_domains",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websites.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    isCanonical: boolean("is_canonical").notNull().default(false),
    isConfirmedAlias: boolean("is_confirmed_alias").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("website_domains_domain_idx").on(t.domain)]
);

export const websiteEnvironments = pgTable("website_environments", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websites.id, { onDelete: "cascade" }),
  envType: text("env_type").$type<"production" | "staging" | "preview">().notNull(),
  url: text("url").notNull(),
  repoUrl: text("repo_url").notNull().default(""),
  providerType: text("provider_type")
    .$type<"github" | "vercel" | "aws_amplify" | "manual">()
    .notNull()
    .default("manual"),
  providerProjectId: text("provider_project_id").notNull().default(""),
  accountOrTeam: text("account_or_team").notNull().default(""),
  awsService: text("aws_service").notNull().default(""),
  awsRegion: text("aws_region").notNull().default(""),
  declaredBranch: text("declared_branch").notNull().default(""),
  liveCommitSha: text("live_commit_sha").notNull().default(""),
  liveCommitVerified: boolean("live_commit_verified").notNull().default(false),
  lastDeployedAt: timestamp("last_deployed_at", { withTimezone: true }),
  deploymentStatus: text("deployment_status")
    .$type<"ready" | "building" | "failed" | "disconnected" | "stale" | "manual">()
    .notNull()
    .default("manual"),
  deploymentPortalUrl: text("deployment_portal_url").notNull().default(""),
  connectionStatus: text("connection_status")
    .$type<"connected" | "disconnected" | "stale" | "error">()
    .notNull()
    .default("disconnected"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export const monitoringConfigs = pgTable(
  "monitoring_configs",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websites.id, { onDelete: "cascade" }),
    isEnabled: boolean("is_enabled").notNull().default(true),
    uptimeIntervalMinutes: integer("uptime_interval_minutes").notNull().default(5),
    failureThreshold: integer("failure_threshold").notNull().default(2),
    performanceSchedule: text("performance_schedule")
      .$type<"daily" | "weekly" | "manual">()
      .notNull()
      .default("daily"),
    renewalReminderDays: jsonb("renewal_reminder_days")
      .$type<number[]>()
      .notNull()
      .default([30, 14, 7]),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastCheckAt: timestamp("last_check_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    lastPerformanceAt: timestamp("last_performance_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("monitoring_configs_website_idx").on(t.websiteId)]
);

export const uptimeChecks = pgTable("uptime_checks", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websites.id, { onDelete: "cascade" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  statusCode: integer("status_code"),
  responseTimeMs: integer("response_time_ms"),
  outcome: text("outcome")
    .$type<"up" | "dns_error" | "tls_error" | "http_error" | "timeout">()
    .notNull(),
  failureCategory: text("failure_category").notNull().default(""),
  observedFailure: text("observed_failure").notNull().default(""),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  rootCause: text("root_cause").notNull().default("unknown"),
});

export const incidents = pgTable("incidents", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websites.id, { onDelete: "cascade" }),
  status: text("status").$type<"open" | "resolved">().notNull().default("open"),
  severity: text("severity").$type<"critical" | "degraded">().notNull().default("critical"),
  title: text("title").notNull(),
  observedFailure: text("observed_failure").notNull(),
  rootCause: text("root_cause").notNull().default("unknown"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  timeline: jsonb("timeline").$type<IncidentTimelineEntry[]>().notNull().default([]),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  failureCount: integer("failure_count").notNull().default(2),
});

export const performanceRuns = pgTable("performance_runs", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websites.id, { onDelete: "cascade" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  measurementSource: text("measurement_source")
    .$type<"lighthouse_psi" | "synthetic_http_probe" | "demo_seeded">()
    .notNull(),
  performanceScore: integer("performance_score"),
  ttfbMs: integer("ttfb_ms"),
  lcpMs: integer("lcp_ms"),
  clsScore: text("cls_score"),
  rawSummary: jsonb("raw_summary").$type<Record<string, unknown>>().notNull().default({}),
});

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id").references(() => websites.id, { onDelete: "cascade" }),
    category: text("category")
      .$type<
        | "incident"
        | "recovery"
        | "renewal_domain"
        | "renewal_ssl"
        | "renewal_hosting"
        | "task_review"
        | "onboarding"
        | "trustpilot_change"
        | "social_health"
      >()
      .notNull(),
    severity: text("severity").$type<"info" | "warning" | "critical">().notNull().default("info"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    actionUrl: text("action_url").notNull().default("/"),
    dedupeKey: text("dedupe_key").notNull(),
    isRead: boolean("is_read").notNull().default(false),
    alertDispatched: boolean("alert_dispatched").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notifications_dedupe_key_idx").on(t.dedupeKey)]
);

export const providerIntegrations = pgTable(
  "provider_integrations",
  {
    id: serial("id").primaryKey(),
    providerKey: text("provider_key").notNull(),
    displayName: text("display_name").notNull(),
    status: text("status")
      .$type<"connected" | "disconnected" | "sandbox" | "stale" | "error">()
      .notNull()
      .default("disconnected"),
    configMeta: jsonb("config_meta").$type<Record<string, unknown>>().notNull().default({}),
    coverageCount: integer("coverage_count").notNull().default(0),
    lastSuccessfulSyncAt: timestamp("last_successful_sync_at", { withTimezone: true }),
    lastError: text("last_error").notNull().default(""),
  },
  (t) => [uniqueIndex("provider_integrations_key_idx").on(t.providerKey)]
);

export const importBatches = pgTable("import_batches", {
  id: serial("id").primaryKey(),
  uploadedById: integer("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
  fileName: text("file_name").notNull(),
  totalRows: integer("total_rows").notNull().default(0),
  createdCount: integer("created_count").notNull().default(0),
  updatedCount: integer("updated_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  conflictCount: integer("conflict_count").notNull().default(0),
  skippedSecretColumns: jsonb("skipped_secret_columns").$type<string[]>().notNull().default([]),
  missingVaultRecords: jsonb("missing_vault_records").$type<string[]>().notNull().default([]),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiTasks = pgTable(
  "ai_tasks",
  {
    id: serial("id").primaryKey(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websites.id, { onDelete: "cascade" }),
    environmentId: integer("environment_id").references(() => websiteEnvironments.id, {
      onDelete: "set null",
    }),
    platformTarget: text("platform_target")
      .$type<"wordpress" | "shopify" | "git_pr" | "ops">()
      .notNull()
      .default("wordpress"),
    actionType: text("action_type")
      .$type<
        | "wp_create_draft_post"
        | "wp_update_existing_post"
        | "shopify_page_draft"
        | "git_content_pr"
        | "ops_maintenance"
      >()
      .notNull(),
    title: text("title").notNull(),
    brief: text("brief").notNull(),
    requesterId: integer("requester_id").references(() => users.id, { onDelete: "set null" }),
    assigneeId: integer("assignee_id").references(() => users.id, { onDelete: "set null" }),
    lane: text("lane").$type<"todo" | "in_progress" | "done">().notNull().default("todo"),
    workflowStatus: text("workflow_status")
      .$type<
        | "queued"
        | "running"
        | "needs_review"
        | "approved_applying"
        | "conflict_reapproval_required"
        | "completed"
        | "failed"
      >()
      .notNull()
      .default("queued"),
    idempotencyKey: text("idempotency_key").notNull(),
    targetRemotePostId: text("target_remote_post_id").notNull().default(""),
    targetPostType: text("target_post_type").$type<"posts" | "pages">().notNull().default("posts"),
    remoteDraftPostId: text("remote_draft_post_id").notNull().default(""),
    baseRevisionId: text("base_revision_id").notNull().default(""),
    baseTitle: text("base_title").notNull().default(""),
    baseContent: text("base_content").notNull().default(""),
    proposedTitle: text("proposed_title").notNull().default(""),
    proposedContent: text("proposed_content").notNull().default(""),
    diffSummary: jsonb("diff_summary")
      .$type<Array<{ type: "unchanged" | "added" | "removed"; line: string }>>()
      .notNull()
      .default([]),
    previewUrl: text("preview_url").notNull().default(""),
    approvedById: integer("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedRevisionId: text("approved_revision_id").notNull().default(""),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    appliedRevisionId: text("applied_revision_id").notNull().default(""),
    liveVerifiedUrl: text("live_verified_url").notNull().default(""),
    verificationReport: jsonb("verification_report").$type<Record<string, unknown>>().notNull().default({}),
    errorMessage: text("error_message").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_tasks_idempotency_idx").on(t.idempotencyKey)]
);

export const activityLogs = pgTable("activity_logs", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id").references(() => websites.id, { onDelete: "cascade" }),
  clientId: integer("client_id").references(() => clients.id, { onDelete: "cascade" }),
  actorUserId: integer("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorLabel: text("actor_label").notNull(),
  eventType: text("event_type")
    .$type<
      | "import"
      | "field_change"
      | "portal_launch"
      | "delegated_signin_issued"
      | "provider_confirmed_signin"
      | "wp_site_activity"
      | "provider_sync"
      | "deployment_update"
      | "incident_opened"
      | "incident_resolved"
      | "work_update"
      | "lifecycle_change"
      | "ai_task"
      | "brand_social_scrape"
      | "trustpilot_check"
    >()
    .notNull(),
  summary: text("summary").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const backgroundJobs = pgTable("background_jobs", {
  id: serial("id").primaryKey(),
  jobType: text("job_type")
    .$type<
      | "website_discovery"
      | "hosting_match"
      | "uptime_probe"
      | "daily_performance"
      | "deployment_sync"
      | "renewal_scan"
      | "wp_ai_task_execute"
      | "wp_ai_task_apply"
      | "brand_social_scrape"
      | "brand_trustpilot_check"
    >()
    .notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status")
    .$type<"queued" | "running" | "completed" | "failed">()
    .notNull()
    .default("queued"),
  dedupeKey: text("dedupe_key").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error").notNull().default(""),
  result: jsonb("result").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const schedulerState = pgTable(
  "scheduler_state",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [uniqueIndex("scheduler_state_key_idx").on(t.key)]
);

export const sandboxWpPosts = pgTable("sandbox_wp_posts", {
  id: serial("id").primaryKey(),
  siteSlug: text("site_slug").notNull(),
  postType: text("post_type").$type<"posts" | "pages">().notNull().default("posts"),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  status: text("status").$type<"draft" | "publish">().notNull().default("draft"),
  revisionId: text("revision_id").notNull(),
  authorName: text("author_name").notNull().default("OpsPulse Bot"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sandboxDelegatedTickets = pgTable(
  "sandbox_delegated_tickets",
  {
    id: serial("id").primaryKey(),
    ticketHash: text("ticket_hash").notNull(),
    websiteId: integer("website_id")
      .notNull()
      .references(() => websites.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").$type<"admin" | "hosting">().notNull(),
    providerLabel: text("provider_label").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sandbox_delegated_ticket_hash_idx").on(t.ticketHash)]
);

export const brandSocialLinks = pgTable(
  "brand_social_links",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    websiteId: integer("website_id").references(() => websites.id, { onDelete: "set null" }),
    platform: text("platform").$type<SocialPlatform>().notNull().default("other"),
    url: text("url").notNull(),
    handle: text("handle").notNull().default(""),
    source: text("source").$type<"scraped" | "manual">().notNull().default("scraped"),
    linkStatus: text("link_status").$type<SocialLinkStatus>().notNull().default("unknown"),
    activityStatus: text("activity_status")
      .$type<SocialActivityStatus>()
      .notNull()
      .default("unknown"),
    httpStatus: integer("http_status"),
    finalUrl: text("final_url").notNull().default(""),
    profileTitle: text("profile_title").notNull().default(""),
    activitySummary: text("activity_summary").notNull().default(""),
    followerHint: text("follower_hint").notNull().default(""),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("brand_social_links_client_url_idx").on(t.clientId, t.url)]
);

export const brandTrustpilotRuns = pgTable("brand_trustpilot_runs", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  trustpilotUrl: text("trustpilot_url").notNull().default(""),
  scrapeStatus: text("scrape_status")
    .$type<"ok" | "not_found" | "blocked" | "error">()
    .notNull()
    .default("ok"),
  trustScore: text("trust_score").notNull().default(""),
  totalReviews: integer("total_reviews"),
  starsDistribution: jsonb("stars_distribution").$type<Record<string, number>>().notNull().default({}),
  scrapedReviewCount: integer("scraped_review_count").notNull().default(0),
  pagesScraped: integer("pages_scraped").notNull().default(0),
  isBaseline: boolean("is_baseline").notNull().default(false),
  addedCount: integer("added_count").notNull().default(0),
  removedCount: integer("removed_count").notNull().default(0),
  addedReviewIds: jsonb("added_review_ids").$type<string[]>().notNull().default([]),
  removedReviewIds: jsonb("removed_review_ids").$type<string[]>().notNull().default([]),
  errorMessage: text("error_message").notNull().default(""),
});

export const brandTrustpilotReviews = pgTable(
  "brand_trustpilot_reviews",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    externalReviewId: text("external_review_id").notNull(),
    authorName: text("author_name").notNull().default(""),
    rating: integer("rating").notNull().default(5),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    reviewUrl: text("review_url").notNull().default(""),
    replyText: text("reply_text").notNull().default(""),
    status: text("status").$type<"active" | "removed">().notNull().default("active"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    firstSeenRunId: integer("first_seen_run_id").references(() => brandTrustpilotRuns.id, {
      onDelete: "set null",
    }),
    removedInRunId: integer("removed_in_run_id").references(() => brandTrustpilotRuns.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    uniqueIndex("brand_trustpilot_reviews_client_ext_idx").on(t.clientId, t.externalReviewId),
  ]
);

export const brandTrustpilotEvents = pgTable("brand_trustpilot_events", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  runId: integer("run_id")
    .notNull()
    .references(() => brandTrustpilotRuns.id, { onDelete: "cascade" }),
  reviewId: integer("review_id").references(() => brandTrustpilotReviews.id, {
    onDelete: "set null",
  }),
  externalReviewId: text("external_review_id").notNull(),
  eventType: text("event_type").$type<"added" | "removed" | "reappeared">().notNull(),
  authorName: text("author_name").notNull().default(""),
  rating: integer("rating").notNull().default(5),
  title: text("title").notNull().default(""),
  bodySnippet: text("body_snippet").notNull().default(""),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
});

export const loginRateLimits = pgTable(
  "login_rate_limits",
  {
    id: serial("id").primaryKey(),
    rateKey: text("rate_key").notNull(),
    attempts: integer("attempts").notNull().default(0),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("login_rate_limits_key_idx").on(t.rateKey)]
);
