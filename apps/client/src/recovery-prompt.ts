import { timingSafeEqual } from "node:crypto";
import { RECOVERY_SECRET_BYTES } from "./backup.js";
import { decodeBase64Url } from "@noah/protocol";

export interface HiddenInput {
  isTTY: boolean;
  setRawMode(mode: boolean): void;
  resume(): void;
  pause(): void;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  off(event: "data", listener: (chunk: Buffer) => void): void;
}

export interface HiddenOutput {
  write(text: string): void;
}

function sameText(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  if (leftBytes.length !== rightBytes.length) return false;
  return timingSafeEqual(leftBytes, rightBytes);
}

export async function confirmRecoverySecret(
  readHidden: (prompt: string) => Promise<string>,
): Promise<{ ok: true; secret: Uint8Array } | { ok: false; reason: "confirmation_mismatch" | "invalid_recovery_secret" }> {
  const first = (await readHidden("복구 비밀을 입력하세요.")).trim();
  const second = (await readHidden("복구 비밀을 다시 입력하세요.")).trim();
  if (!sameText(first, second)) return { ok: false, reason: "confirmation_mismatch" };
  const decoded = decodeBase64Url(first);
  if (decoded === null || decoded.byteLength !== RECOVERY_SECRET_BYTES) {
    return { ok: false, reason: "invalid_recovery_secret" };
  }
  return { ok: true, secret: decoded };
}

export function createHiddenLineReader(stdin: HiddenInput, stdout: HiddenOutput): (prompt: string) => Promise<string> {
  return (prompt) => new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(Object.assign(new Error("hidden_input_unavailable"), { code: "hidden_input_unavailable" }));
      return;
    }
    stdout.write(`${prompt}\n`);
    stdin.setRawMode(true);
    stdin.resume();
    let value = "";
    const onData = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      for (const character of text) {
        if (character === "\u0003") {
          cleanup();
          reject(Object.assign(new Error("hidden_input_cancelled"), { code: "hidden_input_cancelled" }));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (character < " ") continue;
        value += character;
      }
    };
    function cleanup(): void {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
    }
    stdin.on("data", onData);
  });
}
