import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import process from "node:process";
import path from "node:path";

const files = [];

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
      continue;
    }
    if (entry.name.endsWith(".test.ts")) files.push(fullPath);
  }
}

walk(process.cwd());
files.sort();

if (files.length === 0) {
  process.stderr.write("no test files\n");
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ["--test", "--test-reporter=spec", ...files],
  { stdio: "inherit" },
);

process.exit(result.status === null ? 1 : result.status);
