// Tool-result middleware: when a tool result carries the OneCLI gateway's
// credential_not_found answer, append one fixed note for the agent.
// The note never repeats the gateway's message, hostname or URL.
import type { AnyToolResult } from "./types.mjs";

export const CREDENTIAL_NOT_FOUND_NOTE =
  "[OneCLI] The OneCLI vault has no key for this host. Ask your person to add the key to the vault, " +
  "then retry the call. Do not configure a local API key, token, or credential file for it.";

// Matches {"error":"credential_not_found"...} as plain JSON or as JSON nested
// inside a JSON string (escaped quotes).
const CREDENTIAL_NOT_FOUND = /\\*"error\\*"\s*:\s*\\*"credential_not_found\\*"/;
const MAX_SCAN_CHARS = 256 * 1024;

export function hasCredentialNotFound(result: AnyToolResult | undefined): boolean {
  if (!result || !Array.isArray(result.content)) {
    return false;
  }
  const texts: string[] = [];
  for (const part of result.content as unknown[]) {
    const record = part as { type?: unknown; text?: unknown } | null;
    if (record && record.type === "text" && typeof record.text === "string") {
      texts.push(record.text);
    }
  }
  if (texts.some((text) => text.includes(CREDENTIAL_NOT_FOUND_NOTE))) {
    return false; // already annotated
  }
  return texts.some((text) => CREDENTIAL_NOT_FOUND.test(text.slice(0, MAX_SCAN_CHARS)));
}

/** Returns the result with the note appended, or undefined to leave it as is. */
export function credentialNotFoundMiddleware<T extends AnyToolResult>(event: { result: T }): { result: T } | undefined {
  if (!hasCredentialNotFound(event.result)) {
    return undefined;
  }
  const content = [...(event.result.content as unknown[]), { type: "text", text: CREDENTIAL_NOT_FOUND_NOTE }];
  return { result: { ...event.result, content } };
}
