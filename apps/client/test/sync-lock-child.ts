import { acquireSyncLock } from "@noah/client";

const lock = await acquireSyncLock();
if (!lock.ok) {
  process.stdout.write(`${lock.reason}\n`);
  process.exit(2);
}
process.stdout.write("acquired\n");
await new Promise<void>((resolve) => {
  process.stdin.on("end", () => resolve());
  process.stdin.resume();
});
await lock.release();
