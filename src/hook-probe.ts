import { readFileSync, writeFileSync } from "node:fs";

type DiagnosticField = {
  path: string;
  present: boolean;
  type: string;
  length: number | null;
};

type Diagnostic = {
  probe: "noah-hook";
  hook_event_name: string | null;
  registered: boolean;
  transcript_opened: false;
  error?: string;
  fields: DiagnosticField[];
};

const REGISTERED_EVENTS = new Set([
  "beforeSubmitPrompt",
  "afterAgentResponse",
  "stop",
  "sessionStart",
]);

const SAFE_EVENT_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const SAFE_KEY = /^[A-Za-z0-9_]+$/;
const MAX_FIELDS = 100;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_KEYS = 30;

function decodeStdin(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString("utf8");
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return buffer.toString("utf8");
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function valueLength(value: unknown): number | null {
  if (typeof value === "string" || Array.isArray(value)) return value.length;
  if (value !== null && typeof value === "object") return Object.keys(value).length;
  return null;
}

function diagnoseValue(value: unknown, path: string, depth: number, fields: DiagnosticField[]): void {
  if (fields.length >= MAX_FIELDS) return;
  fields.push({
    path,
    present: true,
    type: valueType(value),
    length: valueLength(value),
  });
  if (depth >= MAX_DEPTH || fields.length >= MAX_FIELDS) return;

  if (Array.isArray(value)) {
    const count = Math.min(value.length, MAX_ARRAY_ITEMS);
    for (let index = 0; index < count; index += 1) {
      diagnoseValue(value[index], `${path}[${index}]`, depth + 1, fields);
    }
    return;
  }

  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value).slice(0, MAX_KEYS);
    for (const key of keys) {
      if (!SAFE_KEY.test(key)) {
        if (fields.length < MAX_FIELDS) {
          fields.push({
            path: `${path}.<redacted_key>`,
            present: true,
            type: "redacted_key",
            length: key.length,
          });
        }
        continue;
      }
      const childPath = path.length === 0 ? key : `${path}.${key}`;
      diagnoseValue((value as Record<string, unknown>)[key], childPath, depth + 1, fields);
    }
  }
}

function protocolResponse(eventName: string | null): Record<string, unknown> {
  if (eventName === "beforeSubmitPrompt") return { continue: true };
  return {};
}

function safeEventName(value: unknown): string | null {
  if (typeof value !== "string" || !SAFE_EVENT_NAME.test(value)) return null;
  return value;
}

function buildDiagnostic(input: unknown, error?: string): Diagnostic {
  const record = input !== null && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : null;
  const eventName = record === null ? null : safeEventName(record.hook_event_name);
  const fields: DiagnosticField[] = [];
  if (record !== null) {
    const keys = Object.keys(record).slice(0, MAX_KEYS);
    for (const key of keys) {
      if (!SAFE_KEY.test(key)) {
        fields.push({
          path: "<redacted_key>",
          present: true,
          type: "redacted_key",
          length: key.length,
        });
        continue;
      }
      diagnoseValue(record[key], key, 1, fields);
    }
  }
  return {
    probe: "noah-hook",
    hook_event_name: eventName,
    registered: eventName !== null && REGISTERED_EVENTS.has(eventName),
    transcript_opened: false,
    ...(error === undefined ? {} : { error }),
    fields,
  };
}

function writeDiagnostic(diagnostic: Diagnostic): void {
  const encoded = `${JSON.stringify(diagnostic)}\n`;
  const diagFile = process.env.NOAH_HOOK_DIAG_FILE;
  if (diagFile === undefined || diagFile.length === 0) {
    process.stderr.write(encoded);
    return;
  }
  try {
    writeFileSync(diagFile, encoded, { encoding: "utf8" });
  } catch {
    process.stderr.write(`${JSON.stringify({
      probe: "noah-hook",
      hook_event_name: null,
      registered: false,
      transcript_opened: false,
      error: "diag_file_write_failed",
      fields: [],
    })}\n`);
  }
}

function emit(response: Record<string, unknown>, diagnostic: Diagnostic): void {
  process.stdout.write(`${JSON.stringify(response)}\n`);
  writeDiagnostic(diagnostic);
}

function main(): void {
  let buffer: Buffer;
  try {
    buffer = readFileSync(0);
  } catch {
    emit({}, buildDiagnostic(null, "probe_failed"));
    return;
  }

  const text = decodeStdin(buffer).trim();
  if (text.length === 0) {
    emit({}, buildDiagnostic(null, "empty_input"));
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    emit({}, buildDiagnostic(null, "invalid_json"));
    return;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    emit({}, buildDiagnostic(null, "invalid_input"));
    return;
  }

  const eventName = safeEventName((parsed as Record<string, unknown>).hook_event_name);
  emit(protocolResponse(eventName), buildDiagnostic(parsed));
}

main();
