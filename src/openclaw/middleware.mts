// Tool-result middleware: when a tool result carries the OneCLI gateway's
// answer for a call this agent session has no service for (`no_service` or
// `not_in_session`), append one fixed note for the agent.
// The note never repeats the gateway's message, hostname or URL.
import type { AnyToolResult } from "./types.mjs";

export const MISSING_SERVICE_NOTE =
  "[OneCLI] This agent session has no service for this host. Run the `request_command` from this result " +
  "(`onecli request ...`): it prints a link for your person and waits for their answer. Show them the link, " +
  "then retry the call. Do not configure a local API key, token, or credential file for it.";

// Matches {"error":"no_service"...} or {"error":"not_in_session"...} as plain
// JSON or as JSON nested inside a JSON string (escaped quotes).
const MISSING_SERVICE = /\\*"error\\*"\s*:\s*\\*"(?:no_service|not_in_session)\\*"/;
const MAX_SCAN_CHARS = 256 * 1024;

export function hasMissingService(result: AnyToolResult | undefined): boolean {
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
  if (texts.some((text) => text.includes(MISSING_SERVICE_NOTE))) {
    return false; // already annotated
  }
  return texts.some((text) => MISSING_SERVICE.test(text.slice(0, MAX_SCAN_CHARS)));
}

/** Returns the result with the note appended, or undefined to leave it as is. */
export function missingServiceMiddleware<T extends AnyToolResult>(event: { result: T }): { result: T } | undefined {
  if (!hasMissingService(event.result)) {
    return undefined;
  }
  const content = [...(event.result.content as unknown[]), { type: "text", text: MISSING_SERVICE_NOTE }];
  return { result: { ...event.result, content } };
}
