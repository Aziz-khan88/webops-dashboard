import crypto from "node:crypto";

/**
 * Constant-time string equality check using SHA-256 digests so
 * secret comparison never leaks length or byte-position timing info.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Resolves a runtime secret from process.env.
 * In production (NODE_ENV === "production"), fails fast if the env var is missing
 * unless ALLOW_INSECURE_DEV_SECRETS=true is explicitly set for local production demos.
 */
export function resolveRuntimeSecret(envVarName: string, devFallback: string): string {
  const val = process.env[envVarName]?.trim();
  if (val && val.length > 0) {
    return val;
  }

  const isProd = process.env.NODE_ENV === "production";
  const allowFallback = process.env.ALLOW_INSECURE_DEV_SECRETS === "true";

  if (isProd && !allowFallback) {
    throw new Error(
      `[OpsPulse Security] Required secret "${envVarName}" is not configured in production.`
    );
  }

  return devFallback;
}

/**
 * Sandbox routes (/api/sandbox/*) are enabled in development/test and disabled
 * in production unless ALLOW_SANDBOX_ROUTES=true is explicitly enabled.
 */
export function isSandboxEnabled(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return process.env.ALLOW_SANDBOX_ROUTES === "true";
}
