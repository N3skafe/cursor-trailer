import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(fullPath));
    else if (entry.name.endsWith(".ts")) files.push(fullPath);
  }
  return files;
}

function specifiers(source: string): string[] {
  const found: string[] = [];
  const pattern = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[1];
    if (specifier !== undefined) found.push(specifier);
  }
  return found;
}

test("protocol, core, and worker source do not import Node-only modules", () => {
  const directories = ["packages/protocol/src", "packages/core/src", "apps/worker/src"];
  const banned = ["node:", "better-sqlite3", "@modelcontextprotocol/", "node:sqlite", "node:crypto"];
  for (const directory of directories) {
    for (const file of sourceFiles(path.join(root, directory))) {
      const source = readFileSync(file, "utf8");
      for (const specifier of specifiers(source)) {
        for (const prefix of banned) {
          assert.equal(specifier.startsWith(prefix), false, `${file} imports ${specifier}`);
        }
      }
    }
  }
});

test("the Windows client uses node:crypto and keeps sqlite inside the vault database", () => {
  const files = sourceFiles(path.join(root, "apps/client/src"));
  for (const file of files) {
    const imported = specifiers(readFileSync(file, "utf8"));
    assert.equal(imported.some((specifier) => specifier.includes("zlib")), false);
    assert.equal(imported.some((specifier) => specifier.includes("better-sqlite3")), false);
    if (imported.some((specifier) => specifier.includes("sqlite"))) {
      assert.equal(file.endsWith(`${path.sep}vault-db.ts`), true);
    }
  }
  const all = files.flatMap((file) => specifiers(readFileSync(file, "utf8")));
  assert.equal(all.includes("node:crypto"), true);
});
