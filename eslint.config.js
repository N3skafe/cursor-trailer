import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/node_modules/**"],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "no-console": "error",
    },
  },
  {
    files: [
      "packages/protocol/src/**/*.ts",
      "packages/core/src/**/*.ts",
      "apps/worker/src/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: ["node:*"],
      }],
    },
  },
  {
    files: ["apps/client/**/*.ts"],
    ignores: ["apps/client/src/vault-db.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: ["node:sqlite", "node:zlib", "better-sqlite3"],
      }],
    },
  },
  {
    files: ["apps/client/src/vault-db.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: ["node:zlib", "better-sqlite3"],
      }],
    },
  },
);
