import { NextResponse } from "next/server";
import { AuthError } from "@/server/security/auth";
import { SsrfBlockedError } from "@/server/security/ssrf";
import { ValidationError } from "@/server/api/validation";

export function apiErrorResponse(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof ValidationError) {
    return NextResponse.json(
      { error: err.message, code: "VALIDATION_ERROR", issues: err.issues },
      { status: err.status }
    );
  }
  if (err instanceof SsrfBlockedError) {
    return NextResponse.json({ error: err.message, code: "SSRF_BLOCKED" }, { status: 400 });
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json({ error: message }, { status: 400 });
}
