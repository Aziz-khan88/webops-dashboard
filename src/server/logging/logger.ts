import pino, { type Logger } from "pino";
import { redactSecrets } from "@/server/security/redaction";

const REDACT_PATHS = [
  "password",
  "passphrase",
  "secret",
  "token",
  "apiKey",
  "api_key",
  "authorization",
  "cookie",
  "passwordHash",
  "password_hash",
  "*.password",
  "*.passphrase",
  "*.secret",
  "*.token",
  "*.apiKey",
  "*.api_key",
  "*.authorization",
  "*.cookie",
  "headers.authorization",
  "headers.cookie",
  "headers[\"x-worker-secret\"]",
  "headers[\"x-webhook-secret\"]",
  "req.headers.authorization",
  "req.headers.cookie",
];

function resolveLogLevel(): string {
  const configured = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (configured) return configured;
  if (process.env.NODE_ENV === "test" || process.env.VITEST === "true") {
    return "silent";
  }
  return "info";
}

export const rootLogger: Logger = pino({
  name: "opspulse-webops",
  level: resolveLogLevel(),
  base: {
    service: "opspulse-webops",
    env: process.env.NODE_ENV ?? "development",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
  formatters: {
    level(label) {
      return { level: label };
    },
  },
});

export function createLogger(moduleName: string): Logger {
  return rootLogger.child({ module: moduleName });
}

export function safeLogPayload<T>(payload: T): T {
  return redactSecrets(payload);
}
