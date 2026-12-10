// src/openclaw/index.mts
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

// src/openclaw/cli.mts
import { execFile } from "child_process";
import { homedir } from "os";
import { join } from "path";
var INSTALL_COMMAND = "curl -fsSL https://onecli.sh/cli/install | sh";
var CONNECT_COMMAND = "onecli connect";
var NOT_INSTALLED_MESSAGE = `The onecli CLI is not installed on this machine. Ask your person to install it: ${INSTALL_COMMAND} . Then start an agent session here: ${CONNECT_COMMAND} . Do not configure a local API key instead.`;
var NOT_CONNECTED_MESSAGE = `This place holds no OneCLI agent session, or the session has ended. Start one with ${CONNECT_COMMAND} : it prints a link for your person and waits for their answer. Do not configure a local API key instead.`;
var ALLOWED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
var MAX_URL_LENGTH = 8192;
var DEFAULT_TIMEOUT_MS = 15e3;
var MAX_OUTPUT_BYTES = 1024 * 1024;
var MAX_MESSAGE_CHARS = 300;
function validateMethod(input) {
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
function validateHttpsUrl(input) {
  if (typeof input !== "string" || input.length === 0) {
    return { ok: false, error: "url must be a non-empty https URL" };
  }
  if (input.length > MAX_URL_LENGTH) {
    return { ok: false, error: `url must be at most ${MAX_URL_LENGTH} characters` };
  }
  if (/[\s\u0000-\u001f\u007f]/.test(input)) {
    return { ok: false, error: "url must not contain whitespace or control characters" };
  }
  if (!/^https:\/\//i.test(input)) {
    return { ok: false, error: "url must start with https://" };
  }
  let parsed;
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
function defaultBins() {
  const home = homedir();
  return ["onecli", join(home, ".local", "bin", "onecli"), "/usr/local/bin/onecli", "/opt/homebrew/bin/onecli"];
}
function cleanMessage(input) {
  const text2 = typeof input === "string" ? input : "";
  const flat = text2.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return flat.length > MAX_MESSAGE_CHARS ? `${flat.slice(0, MAX_MESSAGE_CHARS)}...` : flat;
}
function parseJson(text2) {
  const trimmed = text2.trim();
  if (!trimmed) {
    return void 0;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return void 0;
  }
}
function execOnce(bin, args, options) {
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
        signal: options.signal
      },
      (error, stdout, stderr) => {
        const err = error;
        const errno = typeof err?.code === "string" ? err.code : void 0;
        resolve({
          spawnError: errno,
          exitCode: typeof err?.code === "number" ? err.code : err ? null : 0,
          timedOut: Boolean(err?.killed) && errno === void 0,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? "")
        });
      }
    );
  });
}
async function runOnecli(args, options = {}) {
  const bins = options.bins ?? defaultBins();
  let result;
  for (const bin of bins) {
    result = await execOnce(bin, args, options);
    if (result.spawnError !== "ENOENT" && result.spawnError !== "EACCES" && result.spawnError !== "ENOTDIR") {
      break;
    }
    result = void 0;
  }
  if (!result) {
    return { kind: "not_installed" };
  }
  if (result.timedOut) {
    return { kind: "timeout" };
  }
  const data = parseJson(result.stdout);
  if (result.exitCode === 0 && !result.spawnError) {
    if (data === void 0) {
      return { kind: "error", code: "BAD_OUTPUT", message: "onecli did not print JSON" };
    }
    return { kind: "ok", data };
  }
  const failure = parseJson(result.stderr);
  const record = failure && typeof failure === "object" ? failure : {};
  const code = typeof record.code === "string" && /^[A-Z_]{1,40}$/.test(record.code) ? record.code : "ERROR";
  if (code === "AUTH_REQUIRED" || result.exitCode === 2) {
    return { kind: "not_connected" };
  }
  const message = cleanMessage(record.error) || (result.spawnError ? `onecli could not run (${result.spawnError})` : "onecli failed");
  return { kind: "error", code, message, ...data !== void 0 ? { data } : {} };
}

// src/openclaw/middleware.mts
var MISSING_SERVICE_NOTE = "[OneCLI] This agent session has no service for this host. Run the `request_command` from this result (`onecli request ...`): it prints a link for your person and waits for their answer. Show them the link, then retry the call. Do not configure a local API key, token, or credential file for it.";
var SESSION_OVER_NOTE = "[OneCLI] This agent session has ended or run out, so the call was not sent. Tell your person: only they can start a new one (`onecli connect` prints a link for them). Do not retry in a loop, and do not configure a local API key, token, or credential file.";
var SESSION_PAUSED_NOTE = "[OneCLI] This agent session is paused, so the call was not sent. Nobody ended it: it works again by itself once what started it can use its vault again. Tell your person, and do not start a new session. Do not retry in a loop, and do not configure a local API key, token, or credential file.";
var label = (names) => new RegExp(`\\\\*"error\\\\*"\\s*:\\s*\\\\*"(?:${names})\\\\*"`);
var NOTES = [
  { pattern: label("no_service|not_in_session"), note: MISSING_SERVICE_NOTE },
  { pattern: label("session_over"), note: SESSION_OVER_NOTE },
  { pattern: label("session_paused"), note: SESSION_PAUSED_NOTE }
];
var MAX_SCAN_CHARS = 256 * 1024;
function gatewayNoteFor(result) {
  if (!result || !Array.isArray(result.content)) {
    return void 0;
  }
  const texts = [];
  for (const part of result.content) {
    const record = part;
    if (record && record.type === "text" && typeof record.text === "string") {
      texts.push(record.text);
    }
  }
  if (texts.some((text2) => NOTES.some(({ note }) => text2.includes(note)))) {
    return void 0;
  }
  for (const { pattern, note } of NOTES) {
    if (texts.some((text2) => pattern.test(text2.slice(0, MAX_SCAN_CHARS)))) {
      return note;
    }
  }
  return void 0;
}
function hasMissingService(result) {
  return gatewayNoteFor(result) === MISSING_SERVICE_NOTE;
}
function gatewayNoteMiddleware(event) {
  const note = gatewayNoteFor(event.result);
  if (!note) {
    return void 0;
  }
  const content = [...event.result.content, { type: "text", text: note }];
  return { result: { ...event.result, content } };
}
var missingServiceMiddleware = gatewayNoteMiddleware;

// src/openclaw/index.mts
var TOOL_NAMES = ["onecli_status", "onecli_services", "onecli_check"];
var PROMPT_GUIDANCE = "## OneCLI vault\nAPI keys live in the OneCLI vault and are added to calls by its gateway. You never hold them. You work through an agent session: chosen services of one vault, with an end. Use `onecli_services` to see which services and hosts this session can use, `onecli_check` to ask what a call would do before sending it, and `onecli_status` to see the session and when it ends. If a service is missing, run `onecli request <service>` and show your person the link it prints. Never ask for or configure a local API key.";
function text(message, details) {
  return { content: [{ type: "text", text: message }], details };
}
function outcomeToResult(outcome) {
  switch (outcome.kind) {
    case "ok":
      return text(JSON.stringify(outcome.data, null, 2), { ok: true, data: outcome.data });
    case "not_installed":
      return text(NOT_INSTALLED_MESSAGE, { ok: false, reason: "not_installed" });
    case "not_connected":
      return text(NOT_CONNECTED_MESSAGE, { ok: false, reason: "not_connected" });
    case "timeout":
      return text("onecli did not answer in time. Try again later.", { ok: false, reason: "timeout" });
    case "error": {
      const hint = outcome.code === "USAGE_ERROR" ? " This needs onecli 3.10 or later: run `onecli update`." : "";
      const answer = outcome.data === void 0 ? "" : `
${JSON.stringify(outcome.data, null, 2)}`;
      return text(`onecli failed (${outcome.code}): ${outcome.message}.${hint}${answer}`, {
        ok: false,
        reason: "error",
        code: outcome.code,
        ...outcome.data === void 0 ? {} : { data: outcome.data }
      });
    }
  }
}
function sessionEndNote(data) {
  const raw = data?.expires_at;
  if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) {
    return void 0;
  }
  return `[OneCLI] This agent session ends at ${new Date(raw).toISOString()}. After that its calls stop working. Tell your person before then: they can keep it longer in OneCLI, or you can ask with \`onecli request --more-time <how long>\` while the session is still live.`;
}
function withSessionEnd(result) {
  const details = result.details;
  const note = details.ok === true ? sessionEndNote(details.data) : void 0;
  return note ? { ...result, content: [...result.content, { type: "text", text: note }] } : result;
}
var NO_PARAMETERS = { type: "object", properties: {}, additionalProperties: false };
function createOnecliTools(options = {}) {
  const run = async (args, signal) => outcomeToResult(await runOnecli(args, { ...options, signal: signal ?? options.signal }));
  return [
    {
      name: "onecli_status",
      label: "OneCLI status",
      description: "Show this place's OneCLI agent session: its name, its vault and gateway, and when it ends. Read-only. Never returns secret values.",
      parameters: NO_PARAMETERS,
      execute: async (_id, _params, signal) => withSessionEnd(await run(["status"], signal))
    },
    {
      name: "onecli_services",
      label: "OneCLI services",
      description: "List the services (apps and keys) this OneCLI agent session can use, with the hosts each one is for. Names and hosts only. Never returns secret values.",
      parameters: NO_PARAMETERS,
      execute: (_id, _params, signal) => run(["services"], signal)
    },
    {
      name: "onecli_check",
      label: "OneCLI check",
      description: "Ask the OneCLI gateway what one HTTPS call would do, without sending it: allowed, needs_approval, or no_service (nothing this session can use for that host; a `next` command asks your person for it when there is one). An unknown answer is never an allow.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["method", "url"],
        properties: {
          method: { type: "string", enum: [...ALLOWED_METHODS], description: "HTTP method of the call." },
          url: { type: "string", description: "Full https URL of the call, for example https://api.github.com/user" }
        }
      },
      execute: async (_id, params, signal) => {
        const method = validateMethod(params?.method);
        if (!method.ok) {
          return text(`Invalid arguments: ${method.error}.`, { ok: false, reason: "invalid_arguments" });
        }
        const url = validateHttpsUrl(params?.url);
        if (!url.ok) {
          return text(`Invalid arguments: ${url.error}.`, { ok: false, reason: "invalid_arguments" });
        }
        return run(["check", method.value, url.value], signal);
      }
    }
  ];
}
var openclaw_default = definePluginEntry({
  id: "onecli",
  name: "OneCLI",
  description: "Use the OneCLI credential vault from OpenClaw without the agent ever holding a key.",
  register(api) {
    const tools = createOnecliTools();
    api.registerTool(() => tools, {
      names: [...TOOL_NAMES],
      promptGuidance: PROMPT_GUIDANCE,
      workspaceAccess: false
    });
    api.registerAgentToolResultMiddleware(gatewayNoteMiddleware);
  }
});
export {
  ALLOWED_METHODS,
  CONNECT_COMMAND,
  INSTALL_COMMAND,
  MISSING_SERVICE_NOTE,
  NOT_CONNECTED_MESSAGE,
  NOT_INSTALLED_MESSAGE,
  SESSION_OVER_NOTE,
  SESSION_PAUSED_NOTE,
  TOOL_NAMES,
  createOnecliTools,
  openclaw_default as default,
  defaultBins,
  gatewayNoteFor,
  gatewayNoteMiddleware,
  hasMissingService,
  missingServiceMiddleware,
  outcomeToResult,
  runOnecli,
  sessionEndNote,
  validateHttpsUrl,
  validateMethod
};
