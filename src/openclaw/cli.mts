// Safe wrapper around the `onecli` CLI for the OpenClaw plugin.
//
// Only three read-only commands are ever run: `status`, `services` and
// `check <METHOD> <URL>`. The CLI prints JSON when stdout is not a terminal
// and never prints secret values. Commands run with execFile (no shell),
// a timeout, and a bounded output buffer.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

export const GUIDE_URL = "https://onecli.sh/docs/guides/assistants/openclaw";
export const RUN_COMMAND = "onecli run -- openclaw gateway run";

export const NOT_INSTALLED_MESSAGE =
  "The onecli CLI is not installed on this machine. Ask your person to install it and set it up: " +
  `${GUIDE_URL} . Do not configure a local API key instead.`;

export const NOT_CONNECTED_MESSAGE =
  "OpenClaw has no OneCLI agent session, or the session has ended. Ask your person to start OpenClaw with " +
  `\`${RUN_COMMAND}\`, which starts one. If this computer is not set up yet, the steps are at ${GUIDE_URL} . ` +
  "Do not configure a local API key instead.";

export const ALLOWED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type AllowedMethod = (typeof ALLOWED_METHODS)[number];

const MAX_URL_LENGTH = 8192; // same limit as `onecli check`
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_MESSAGE_CHARS = 300;

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateMethod(input: unknown): Validated<AllowedMethod> {
  if (typeof input !== "string") {
    return { ok: false, error: `method must be one of: ${ALLOWED_METHODS.join(", ")}` };
  }
  const upper = input.trim().toUpperCase();
  const match = ALLOWED_METHODS.find((method) => method === upper);
  if (!match) {
    return { ok: false, error: `method must be one of: ${ALLOWED_METHODS.join(", ")}` };
  }
  return { ok: true, value: match };
}

export function validateHttpsUrl(input: unknown): Validated<string> {
  if (typeof input !== "string" || input.length === 0) {
    return { ok: false, error: "url must be a non-empty https URL" };
  }
  if (input.length > MAX_URL_LENGTH) {
    return { ok: false, error: `url must be at most ${MAX_URL_LENGTH} characters` };
  }
  // No whitespace or control characters: the value becomes one argv entry.
  if (/[\s\u0000-\u001f\u007f]/.test(input)) {
    return { ok: false, error: "url must not contain whitespace or control characters" };
  }
  if (!/^https:\/\//i.test(input)) {
    return { ok: false, error: "url must start with https://" };
  }
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: "url does not parse as a URL" };
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    return { ok: false, error: "url must be an https URL with a host" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "url must not contain a username or password" };
  }
  return { ok: true, value: parsed.href };
}

export type CliOutcome =
  | { kind: "ok"; data: unknown }
  | { kind: "not_installed" }
  | { kind: "not_connected" }
  | { kind: "timeout" }
  | { kind: "error"; code: string; message: string; data?: unknown };

export type RunOptions = {
  /** Candidate binaries, tried in order until one exists. */
  bins?: string[];
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
};

/** `onecli` on PATH first, then the usual install locations. */
export function defaultBins(): string[] {
  const home = homedir();
  return ["onecli", join(home, ".local", "bin", "onecli"), "/usr/local/bin/onecli", "/opt/homebrew/bin/onecli"];
}

function cleanMessage(input: unknown): string {
  const text = typeof input === "string" ? input : "";
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return flat.length > MAX_MESSAGE_CHARS ? `${flat.slice(0, MAX_MESSAGE_CHARS)}...` : flat;
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

type ExecResult = {
  spawnError?: string;
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
};

function execOnce(bin: string, args: string[], options: RunOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        shell: false,
        windowsHide: true,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: "utf8",
        env: options.env ?? process.env,
        signal: options.signal,
      },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        const errno = typeof err?.code === "string" ? err.code : undefined;
        resolve({
          spawnError: errno,
          exitCode: typeof err?.code === "number" ? err.code : err ? null : 0,
          timedOut: Boolean(err?.killed) && errno === undefined,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
        });
      }
    );
  });
}

/** Runs one onecli command and maps the result. Never throws. */
export async function runOnecli(args: string[], options: RunOptions = {}): Promise<CliOutcome> {
  const bins = options.bins ?? defaultBins();
  let result: ExecResult | undefined;
  for (const bin of bins) {
    result = await execOnce(bin, args, options);
    if (result.spawnError !== "ENOENT" && result.spawnError !== "EACCES" && result.spawnError !== "ENOTDIR") {
      break;
    }
    result = undefined;
  }
  if (!result) {
    return { kind: "not_installed" };
  }
  if (result.timedOut) {
    return { kind: "timeout" };
  }
  const data = parseJson(result.stdout);
  if (result.exitCode === 0 && !result.spawnError) {
    if (data === undefined) {
      return { kind: "error", code: "BAD_OUTPUT", message: "onecli did not print JSON" };
    }
    return { kind: "ok", data };
  }
  // Errors are JSON on stderr: {"error": "...", "code": "...", "action": "..."}.
  const failure = parseJson(result.stderr);
  const record = failure && typeof failure === "object" ? (failure as Record<string, unknown>) : {};
  const code = typeof record.code === "string" && /^[A-Z_]{1,40}$/.test(record.code) ? record.code : "ERROR";
  // A paused session exits 2 as well, but it is not over: starting again does not help.
  if (code === "AUTH_REQUIRED" || (result.exitCode === 2 && code !== "SESSION_PAUSED")) {
    return { kind: "not_connected" };
  }
  const message = cleanMessage(record.error) || (result.spawnError ? `onecli could not run (${result.spawnError})` : "onecli failed");
  return { kind: "error", code, message, ...(data !== undefined ? { data } : {}) };
}
