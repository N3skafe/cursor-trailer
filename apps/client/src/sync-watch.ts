import { unwatchFile, watchFile } from "node:fs";

export async function watchSync(input: {
  directory: string;
  signal: AbortSignal;
  pollIntervalMs: number;
  debounceMs?: number;
  run: () => Promise<void>;
}): Promise<void> {
  const debounceMs = input.debounceMs ?? 50;
  await input.run();
  let dirty = false;
  watchFile(input.directory, { interval: input.debounceMs ?? 100, persistent: false }, () => {
    dirty = true;
  });
  try {
    while (!input.signal.aborted) {
      const reason = await waitForChange(input.pollIntervalMs, input.signal, () => dirty);
      if (reason === "abort" || input.signal.aborted) return;
      if (reason === "dirty") {
        const stopped = await wait(debounceMs, input.signal);
        if (stopped) return;
      }
      dirty = false;
      await input.run();
    }
  } finally {
    unwatchFile(input.directory);
  }
}

function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function waitForChange(ms: number, signal: AbortSignal, isDirty: () => boolean): Promise<"dirty" | "poll" | "abort"> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve("abort");
      return;
    }
    const timer = setInterval(() => {
      if (!isDirty()) return;
      cleanup();
      resolve("dirty");
    }, 20);
    const poll = setTimeout(() => {
      cleanup();
      resolve("poll");
    }, ms);
    const onAbort = (): void => {
      cleanup();
      resolve("abort");
    };
    const cleanup = (): void => {
      clearInterval(timer);
      clearTimeout(poll);
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
