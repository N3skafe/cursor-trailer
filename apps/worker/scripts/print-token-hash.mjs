import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const token = readFileSync(0, "utf8").trim();
if (token.length < 32 || token.includes("\0")) {
  process.stderr.write("token_invalid\n");
  process.exitCode = 1;
} else {
  process.stdout.write(`${createHash("sha256").update(token).digest("hex")}\n`);
}
