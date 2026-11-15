export const OWNED_HOOK_MARKER = "noah-memory-bridge-hook";
const OWNED_HOOKS = ["sessionStart", "beforeSubmitPrompt", "afterAgentResponse", "stop"] as const;

export interface HookCommand {
  command: string;
  [key: string]: unknown;
}

export interface HooksDocument {
  version: number;
  hooks: Record<string, HookCommand[]>;
}

export interface HookPlan {
  dryRun: true;
  adds: string[];
  keeps: string[];
  removes: string[];
  merged: HooksDocument;
  rollback: HooksDocument;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseHooksDocument(value: unknown): HooksDocument {
  if (!isRecord(value) || !isRecord(value.hooks)) return { version: 1, hooks: {} };
  const hooks: Record<string, HookCommand[]> = {};
  for (const [name, commands] of Object.entries(value.hooks)) {
    if (!Array.isArray(commands)) continue;
    hooks[name] = commands.flatMap((command) => {
      if (!isRecord(command) || typeof command.command !== "string") return [];
      return [{ ...command, command: command.command }];
    });
  }
  return { version: typeof value.version === "number" ? value.version : 1, hooks };
}

export function isOwnedHookCommand(command: string): boolean {
  return command.includes(OWNED_HOOK_MARKER);
}

export function planHookInstall(existing: unknown, command: string): HookPlan {
  const rollback = parseHooksDocument(existing);
  const merged: HooksDocument = {
    version: rollback.version,
    hooks: Object.fromEntries(Object.entries(rollback.hooks).map(([name, commands]) => [name, commands.map((item) => ({ ...item }))])),
  };
  const adds: string[] = [];
  const keeps: string[] = [];
  const removes: string[] = [];
  for (const [name, commands] of Object.entries(merged.hooks)) {
    if (!OWNED_HOOKS.includes(name as typeof OWNED_HOOKS[number])) {
      keeps.push(...commands.map((item) => `${name}:${item.command}`));
    }
  }
  for (const name of OWNED_HOOKS) {
    const current = merged.hooks[name] ?? [];
    const preserved = current.filter((item) => !isOwnedHookCommand(item.command));
    const owned = current.filter((item) => isOwnedHookCommand(item.command));
    keeps.push(...preserved.map((item) => `${name}:${item.command}`));
    if (owned.length !== 1 || owned[0]?.command !== command) {
      removes.push(...owned.map((item) => `${name}:${item.command}`));
      adds.push(name);
    } else {
      keeps.push(`${name}:${command}`);
    }
    merged.hooks[name] = [...preserved, { command }];
  }
  return { dryRun: true, adds, keeps, removes, merged, rollback };
}
