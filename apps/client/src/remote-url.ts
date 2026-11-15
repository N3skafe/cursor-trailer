export function redactRemoteUrl(input: string): string | null {
  try {
    const parsed = new URL(input);
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return null;
  }
}
