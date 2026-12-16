import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type AppDatabase =
  | PgliteDatabase<typeof schema>
  | NodePgDatabase<typeof schema>;

type GlobalDbState = typeof globalThis & {
  __opsPulsePglite?: PGlite;
  __opsPulsePgPool?: Pool;
  __opsPulseDb?: AppDatabase;
  __opsPulseRawExec?: (sql: string) => Promise<void>;
  __opsPulseDbDriver?: "pglite" | "postgres";
};

const g = globalThis as GlobalDbState;

function resolvePgliteDir(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url && url.startsWith("pglite://")) {
    const rel = url.slice("pglite://".length);
    if (rel === ":memory:" || rel === "memory") return ":memory:";
    return path.isAbsolute(rel) ? rel : path.resolve(/*turbopackIgnore: true*/ process.cwd(), rel);
  }
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), ".data", "pgdata");
}

export function isPostgresUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

export function getDb(): AppDatabase {
  if (g.__opsPulseDb) {
    return g.__opsPulseDb;
  }

  const dbUrl = process.env.DATABASE_URL?.trim();

  if (isPostgresUrl(dbUrl)) {
    const pool = g.__opsPulsePgPool ?? new Pool({ connectionString: dbUrl });
    g.__opsPulsePgPool = pool;
    const db = drizzlePg(pool, { schema });
    g.__opsPulseDb = db;
    g.__opsPulseDbDriver = "postgres";
    g.__opsPulseRawExec = async (sql: string) => {
      await pool.query(sql);
    };
    return db;
  }

  const dir = resolvePgliteDir();
  if (dir !== ":memory:") {
    fs.mkdirSync(dir, { recursive: true });
  }

  const client =
    g.__opsPulsePglite ??
    (dir === ":memory:" ? new PGlite() : new PGlite(dir));
  g.__opsPulsePglite = client;

  const db = drizzlePglite(client, { schema });
  g.__opsPulseDb = db;
  g.__opsPulseDbDriver = "pglite";
  g.__opsPulseRawExec = async (sql: string) => {
    await client.exec(sql);
  };
  return db;
}

export async function execRawSql(sql: string): Promise<void> {
  getDb();
  if (!g.__opsPulseRawExec) {
    throw new Error("Database raw executor not initialized");
  }
  await g.__opsPulseRawExec(sql);
}

export function getDbDriver(): "pglite" | "postgres" {
  getDb();
  return g.__opsPulseDbDriver ?? "pglite";
}

/**
 * Used by tests to isolate each suite in an in-memory PGlite instance.
 */
export async function resetDbForTesting(client?: PGlite): Promise<AppDatabase> {
  if (g.__opsPulsePglite) {
    try {
      await g.__opsPulsePglite.close();
    } catch {
      // ignore close errors on already-closed instance
    }
  }
  const instance = client ?? new PGlite();
  g.__opsPulsePglite = instance;
  const db = drizzlePglite(instance, { schema });
  g.__opsPulseDb = db;
  g.__opsPulseDbDriver = "pglite";
  g.__opsPulseRawExec = async (sql: string) => {
    await instance.exec(sql);
  };
  return db;
}

export { schema };
