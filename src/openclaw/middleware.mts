// Tool-result middleware: when a tool result carries one of the OneCLI
// gateway's answers that an agent can act on, append one fixed note.
//   no_service, not_in_session    the session has no service for the host
//   session_over                  the session ended: only its person starts a new one
//   session_paused                the session comes back by itself: do not start another
// A note never repeats the gateway's message, hostname or URL.
import type { AnyToolResult } from "./types.mjs";

export const MISSING_SERVICE_NOTE =
  "[OneCLI] This agent session has no service for this host. Only your person can add it: send them the `url` " +
  "from this result exactly as it is, or the one line `onecli request <app>` prints. Stop until they say it is " +
  "done, then retry the call. Do not configure a local API key, token, or credential file for it.";

export const SESSION_OVER_NOTE =
  "[OneCLI] This agent session has ended or run out, so the call was not sent. Tell your person: only they can " +
  "start a new one, by starting OpenClaw again with `onecli run -- openclaw gateway run`. Do not retry in a loop, " +
  "and do not configure a " +
  "local API key, token, or credential file.";

// A paused session comes back by itself, so a new one would only add a second.
export const SESSION_PAUSED_NOTE =
  "[OneCLI] This agent session is paused, so the call was not sent. Nobody ended it: it works again by itself " +
  "once what started it can use its vault again. Tell your person, and do not start a new session. Do not retry " +
  "in a loop, and do not configure a local API key, token, or credential file.";

// Each pattern matches {"error":"<label>"...} as plain JSON or as JSON nested
// inside a JSON string (escaped quotes).
const label = (names: string): RegExp => new RegExp(`\\\\*"error\\\\*"\\s*:\\s*\\\\*"(?:${names})\\\\*"`);
const NOTES: readonly { pattern: RegExp; note: string }[] = [
  { pattern: label("no_service|not_in_session"), note: MISSING_SERVICE_NOTE },
  { pattern: label("session_over"), note: SESSION_OVER_NOTE },
  { pattern: label("session_paused"), note: SESSION_PAUSED_NOTE },
];
const MAX_SCAN_CHARS = 256 * 1024;

/** The note this result should get, or undefined when it needs none or already has one. */
export function gatewayNoteFor(result: AnyToolResult | undefined): string | undefined {
  if (!result || !Array.isArray(result.content)) {
    return undefined;
  }
  const texts: string[] = [];
  for (const part of result.content as unknown[]) {
    const record = part as { type?: unknown; text?: unknown } | null;
    if (record && record.type === "text" && typeof record.text === "string") {
      texts.push(record.text);
    }
  }
  if (texts.some((text) => NOTES.some(({ note }) => text.includes(note)))) {
    return undefined; // already annotated
  }
  for (const { pattern, note } of NOTES) {
    if (texts.some((text) => pattern.test(text.slice(0, MAX_SCAN_CHARS)))) {
      return note;
    }
  }
  return undefined;
}

export function hasMissingService(result: AnyToolResult | undefined): boolean {
  return gatewayNoteFor(result) === MISSING_SERVICE_NOTE;
}

/** Returns the result with the note appended, or undefined to leave it as is. */
export function gatewayNoteMiddleware<T extends AnyToolResult>(event: { result: T }): { result: T } | undefined {
  const note = gatewayNoteFor(event.result);
  if (!note) {
    return undefined;
  }
  const content = [...(event.result.content as unknown[]), { type: "text", text: note }];
  return { result: { ...event.result, content } };
}

/** Kept under its first name: the same middleware. */
export const missingServiceMiddleware = gatewayNoteMiddleware;
