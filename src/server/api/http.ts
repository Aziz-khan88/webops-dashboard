import { NextResponse } from "next/server";
import { AuthError } from "@/server/security/auth";
import { SsrfBlockedError } from "@/server/security/ssrf";
import { ValidationError } from "@/server/api/validation";
import { createLogger, safeLogPayload } from "@/server/logging/logger";

const log = createLogger("api");

export function apiErrorResponse(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    if (err.status >= 401) {
      log.warn({ status: err.status, reason: safeLogPayload(err.message) }, "Auth rejection");
    }
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof ValidationError) {
    log.warn(
      { status: err.status, issuesCount: err.issues.length, reason: safeLogPayload(err.message) },
      "Request validation failed"
    );
    return NextResponse.json(
      { error: err.message, code: "VALIDATION_ERROR", issues: err.issues },
      { status: err.status }
    );
  }
  if (err instanceof SsrfBlockedError) {
    log.warn({ code: "SSRF_BLOCKED", reason: safeLogPayload(err.message) }, "Blocked outbound URL");
    return NextResponse.json({ error: err.message, code: "SSRF_BLOCKED" }, { status: 400 });
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  log.error({ errMessage: safeLogPayload(message) }, "Unhandled API error");
  return NextResponse.json({ error: message }, { status: 400 });
}
