import { readFileSync } from "node:fs";
import process from "node:process";
import { tokenFromLocalInput, tokenHash } from "@noah/worker";

const token = tokenFromLocalInput(readFileSync(0, "utf8"));
if (token === null) {
  process.stderr.write("token_invalid\n");
  process.exitCode = 1;
} else {
  process.stdout.write(`${await tokenHash(token)}\n`);
}
