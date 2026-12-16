import { runMigrations } from "../src/server/db/migrate";

async function main() {
  await runMigrations();
  console.log("Database migrations completed cleanly.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
