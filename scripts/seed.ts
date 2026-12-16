import { seedDemoData } from "../src/server/db/seed";

async function main() {
  const force = process.argv.includes("--force");
  const result = await seedDemoData({ force });
  console.log("Seed result:", JSON.stringify(result));
  process.exit(0);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
