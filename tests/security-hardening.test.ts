import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetDbForTesting } from "@/server/db";
import { seedDemoData } from "@/server/db/seed";
import {
  isSandboxEnabled,
  resolveRuntimeSecret,
  timingSafeEqualStrings,
} from "@/server/security/secrets";
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  recordFailedLoginAttempt,
} from "@/server/security/rateLimit";
import {
  loginBodySchema,
  parseJsonBody,
  parsePositiveIntId,
  ValidationError,
} from "@/server/api/validation";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as sampleCsvGet } from "@/app/api/imports/sample/route";
import { getBrandMonitorOverview } from "@/server/brands/trustpilot";
import { getServerEnv } from "@/server/config/env";
import { createLogger, safeLogPayload } from "@/server/logging/logger";
import { getDb, schema } from "@/server/db";

describe("Security, Validation & Production Hardening", () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    await resetDbForTesting();
    await seedDemoData({ force: true });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("compares secrets in constant time and fails fast in production when missing", () => {
    expect(timingSafeEqualStrings("super-secret-123", "super-secret-123")).toBe(true);
    expect(timingSafeEqualStrings("super-secret-123", "super-secret-124")).toBe(false);
    expect(timingSafeEqualStrings("short", "much-longer-string")).toBe(false);

    // Development/test allows fallback
    delete process.env.TEST_MISSING_SECRET;
    expect(resolveRuntimeSecret("TEST_MISSING_SECRET", "dev-fallback")).toBe("dev-fallback");

    // Production without ALLOW_INSECURE_DEV_SECRETS fails fast
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.ALLOW_INSECURE_DEV_SECRETS;
    expect(() => resolveRuntimeSecret("TEST_MISSING_SECRET", "dev-fallback")).toThrow(
      /Required secret "TEST_MISSING_SECRET"/
    );
    expect(isSandboxEnabled()).toBe(false);

    // Explicit env secret succeeds in production
    process.env.TEST_MISSING_SECRET = "prod-strong-secret-value";
    expect(resolveRuntimeSecret("TEST_MISSING_SECRET", "dev-fallback")).toBe(
      "prod-strong-secret-value"
    );
  });

  it("enforces Zod request body validation and strict positive integer ID parsing", async () => {
    const badReq = new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", password: "" }),
    });

    await expect(parseJsonBody(badReq, loginBodySchema)).rejects.toThrow(ValidationError);

    const goodReq = new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ali@opspulse.internal", password: "Ali@Ops2026!" }),
    });

    const parsed = await parseJsonBody(goodReq, loginBodySchema);
    expect(parsed.email).toBe("ali@opspulse.internal");
    expect(parsed.rememberMe).toBe(false);

    expect(parsePositiveIntId("42", "brand ID")).toBe(42);
    expect(() => parsePositiveIntId("42abc", "brand ID")).toThrow(ValidationError);
    expect(() => parsePositiveIntId("-1", "brand ID")).toThrow(ValidationError);
    expect(() => parsePositiveIntId("0", "brand ID")).toThrow(ValidationError);
  });

  it("persists login brute-force rate limits in PostgreSQL and clears on successful login", async () => {
    const key = "203.0.113.10:ali@opspulse.internal";

    for (let i = 0; i < 3; i++) {
      await recordFailedLoginAttempt(key, 60_000);
    }

    const blocked = await checkLoginRateLimit(key, 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.attempts).toBe(3);
    expect(blocked.retryAfterMinutes).toBeGreaterThanOrEqual(1);

    await clearLoginRateLimit(key);
    const cleared = await checkLoginRateLimit(key, 3);
    expect(cleared.allowed).toBe(true);
    expect(cleared.attempts).toBe(0);
  });

  it("serves /api/health with live database connectivity and protects /api/imports/sample behind auth", async () => {
    const healthRes = await healthGet();
    expect(healthRes.status).toBe(200);
    const body = await healthRes.json();
    expect(body.ok).toBe(true);
    expect(body.dbDriver).toBe("pglite");
    expect(typeof body.dbLatencyMs).toBe("number");

    // Unauthenticated call to /api/imports/sample must return 401
    const sampleRes = await sampleCsvGet();
    expect(sampleRes.status).toBe(401);
  });

  it("pushes brand monitor overview filtering down to SQL inArray()", async () => {
    const db = getDb();
    const clients = await db.select({ id: schema.clients.id }).from(schema.clients).limit(2);
    const [c1, c2] = clients;

    await db.insert(schema.brandSocialLinks).values([
      { clientId: c1.id, platform: "instagram", url: "https://www.instagram.com/c1", handle: "@c1" },
      { clientId: c2.id, platform: "instagram", url: "https://www.instagram.com/c2", handle: "@c2" },
    ]);

    const overview = await getBrandMonitorOverview([c1.id]);
    expect(overview.socialByClient.get(c1.id)?.length).toBe(1);
    expect(overview.socialByClient.get(c2.id)).toBeUndefined();
  });

  it("redacts sensitive credentials in Pino structured logging payloads", () => {
    const logger = createLogger("test-module");
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.error).toBe("function");

    const sanitized = safeLogPayload({
      user: "ali@opspulse.internal",
      password: "SuperSecretPassword123!",
      apiKey: "tp_live_secret_999",
      nested: {
        token: "ghp_secretTokenValue",
        note: "Authorization: Bearer abc.def.ghi and apikey=mysecret123",
      },
    });

    expect(sanitized.user).toBe("ali@opspulse.internal");
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect(sanitized.nested.token).toBe("[REDACTED]");
    expect(sanitized.nested.note).not.toContain("abc.def.ghi");
    expect(sanitized.nested.note).not.toContain("mysecret123");
  });

  it("validates and clamps typed server environment configuration via getServerEnv()", () => {
    const prevMax = process.env.DB_POOL_MAX;
    const prevWorker = process.env.EMBEDDED_WORKER;
    try {
      process.env.DB_POOL_MAX = "9999";
      process.env.EMBEDDED_WORKER = "false";
      const env = getServerEnv();
      expect(env.DB_POOL_MAX).toBe(100);
      expect(env.EMBEDDED_WORKER).toBe(false);
      expect(env.DB_IDLE_TIMEOUT_MS).toBeGreaterThanOrEqual(1000);
    } finally {
      if (prevMax === undefined) delete process.env.DB_POOL_MAX;
      else process.env.DB_POOL_MAX = prevMax;
      if (prevWorker === undefined) delete process.env.EMBEDDED_WORKER;
      else process.env.EMBEDDED_WORKER = prevWorker;
    }
  });
});
