import { z } from "zod";

const booleanFlagSchema = z
  .string()
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const normalized = val.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
    return undefined;
  });

const boundedInt = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((val) => {
      if (!val || !val.trim()) return fallback;
      const n = Number(val.trim());
      if (!Number.isFinite(n)) return fallback;
      return Math.min(max, Math.max(min, Math.trunc(n)));
    });

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().trim().default("pglite://.data/pgdata"),
  APP_URL: z.string().trim().default("http://localhost:3000"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .optional(),
  EMBEDDED_WORKER: booleanFlagSchema.transform((v) => v ?? true),
  DB_POOL_MAX: boundedInt(15, 2, 100),
  DB_IDLE_TIMEOUT_MS: boundedInt(30_000, 1_000, 300_000),
  DB_CONNECT_TIMEOUT_MS: boundedInt(8_000, 1_000, 60_000),
  DISABLE_PLAYWRIGHT_SCRAPER: booleanFlagSchema.transform((v) => v ?? false),
  DISABLE_PYTHON_TRUSTPILOT: booleanFlagSchema.transform((v) => v ?? false),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  return serverEnvSchema.parse({
    NODE_ENV: process.env.NODE_ENV || "development",
    DATABASE_URL: process.env.DATABASE_URL?.trim() || "pglite://.data/pgdata",
    APP_URL: process.env.APP_URL?.trim() || "http://localhost:3000",
    LOG_LEVEL: process.env.LOG_LEVEL?.trim().toLowerCase() || undefined,
    EMBEDDED_WORKER: process.env.EMBEDDED_WORKER,
    DB_POOL_MAX: process.env.DB_POOL_MAX,
    DB_IDLE_TIMEOUT_MS: process.env.DB_IDLE_TIMEOUT_MS,
    DB_CONNECT_TIMEOUT_MS: process.env.DB_CONNECT_TIMEOUT_MS,
    DISABLE_PLAYWRIGHT_SCRAPER: process.env.DISABLE_PLAYWRIGHT_SCRAPER,
    DISABLE_PYTHON_TRUSTPILOT: process.env.DISABLE_PYTHON_TRUSTPILOT,
  });
}
