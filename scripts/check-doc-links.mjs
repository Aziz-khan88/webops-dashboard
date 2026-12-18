#!/usr/bin/env node
/**
 * Verifies every relative Markdown link across root docs and docs/*.md
 * so broken internal documentation references are caught in CI.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const mdFiles = [
  path.join(root, "README.md"),
  path.join(root, "AGENTS.md"),
  ...fs
    .readdirSync(path.join(root, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => path.join(root, "docs", f)),
];

const linkRegex = /\[[^\]]+\]\(([^)]+)\)/g;
let totalChecked = 0;
const broken = [];

for (const file of mdFiles) {
  if (!fs.existsSync(file)) continue;
  const content = fs.readFileSync(file, "utf8");
  const dir = path.dirname(file);
  let match;
  while ((match = linkRegex.exec(content)) !== null) {
    const rawTarget = match[1].trim();
    if (
      !rawTarget ||
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("#") ||
      rawTarget.startsWith("mailto:")
    ) {
      continue;
    }
    const cleanTarget = decodeURIComponent(rawTarget.split("#")[0].split("?")[0]);
    if (!cleanTarget) continue;
    totalChecked++;
    const resolved = path.resolve(dir, cleanTarget);
    if (!fs.existsSync(resolved)) {
      broken.push({
        file: path.relative(root, file),
        target: rawTarget,
        resolved: path.relative(root, resolved),
      });
    }
  }
}

if (broken.length > 0) {
  console.error(`Found ${broken.length} broken markdown link(s):`);
  for (const item of broken) {
    console.error(`  - ${item.file} -> ${item.target} (missing: ${item.resolved})`);
  }
  process.exit(1);
}

console.log(`All ${totalChecked} relative markdown links across ${mdFiles.length} files are valid.`);
