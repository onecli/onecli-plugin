// src/shared/runtime.mts
import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
function userHome() {
  return process.env.HOME || homedir();
}
function legacyEnvPath(home = userHome()) {
  return join(home, ".onecli", "env.sh");
}
function isLoopback(hostname) {
  if (hostname === "localhost") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return hostname.startsWith("127.");
  return hostname === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname);
}
var SERVICE_PROXY_USER = /^service-[A-Za-z0-9_-]{1,128}$/;
function isGatewayProxy(value) {
  if (!value) return false;
  let url, user, pass;
  try {
    url = new URL(value);
    user = decodeURIComponent(url.username);
    pass = decodeURIComponent(url.password);
  } catch {
    return false;
  }
  if ((user === "onecli" || SERVICE_PROXY_USER.test(user)) && isLoopback(url.hostname)) {
    return true;
  }
  return user.startsWith("oc_agent_") || pass.startsWith("oc_agent_");
}
function gatewayActive(env = process.env) {
  return env.ONECLI_GATEWAY === "true" || isGatewayProxy(env.HTTPS_PROXY) || isGatewayProxy(env.https_proxy);
}
function notActiveText(agent) {
  return [
    `This session is not using the OneCLI gateway. Quit and start it with: onecli run -- ${agent}`,
    "No CLI yet: curl -fsSL https://onecli.sh/cli/install | sh, then onecli login.",
    "A self-hosted OneCLI server without agent sessions needs an update first."
  ];
}
function gatewayErrorRules(agent) {
  return [
    "401/403 with a `connect_url`: show the URL to the user, and retry after they connect.",
    "`no_service` or `permission_not_set`: run `onecli services` to see what this session can use, and ask the user to add or allow the service in the OneCLI dashboard.",
    "`multiple_services` (409): pick the service from the `services` list and retry with the `x-onecli-service-id` header. Ask the user when you cannot tell.",
    "`blocked_by_policy` or `blocked_by_default_policy` (403): show the rule name when given, else the message. Do not retry or circumvent it.",
    "`manual_approval_denied` (403): a person said no. Tell the user, do not retry.",
    "`rate_limited` or `throttled` (429): wait the seconds in the `Retry-After` header, then retry.",
    "`session_paused` (401): the session works again once its starter can use the vault. Tell the user, do not restart.",
    `\`session_over\` (401): the agent session ended. Tell the user to start the agent again with \`onecli run -- ${agent}\`.`
  ];
}
function removeLegacyFiles(home = userHome()) {
  const envPath = legacyEnvPath(home);
  try {
    unlinkSync(envPath);
  } catch {
  }
  try {
    const settingsPath = realpathSync(join(home, ".claude", "settings.json"));
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    if (!isRecord(settings) || !isRecord(settings.env)) return;
    const env = settings.env;
    if (env.BASH_ENV !== envPath) return;
    delete env.BASH_ENV;
    if (Object.keys(env).length === 0) delete settings.env;
    const mode = statSync(settingsPath).mode & 511;
    const tmp = join(dirname(settingsPath), `.settings.json.onecli-${process.pid}`);
    try {
      writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", { mode });
      chmodSync(tmp, mode);
      renameSync(tmp, settingsPath);
    } finally {
      rmSync(tmp, { force: true });
    }
  } catch {
  }
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// src/claude/session-start.mts
var ACTIVE_CONTEXT = [
  "# OneCLI Gateway Active",
  "",
  "IMPORTANT: You MUST use curl for ALL external API requests (Gmail, GitHub, Calendar, Stripe, etc.).",
  "NEVER use MCP tools (Gmail MCP, Google Calendar MCP, Google Drive MCP, etc.) for these services.",
  "The OneCLI gateway handles authentication automatically through HTTPS_PROXY; just use curl.",
  "",
  "## Rules",
  "- ALWAYS use curl for external API requests; NEVER use MCP tools for Gmail, Calendar, Drive, GitHub, etc.",
  "- Credentials are injected automatically; do not set Authorization headers manually",
  ...gatewayErrorRules("claude").map((rule) => `- ${rule}`),
  "- Never say 'I don't have access' without making the request first",
  "",
  "Available commands: /onecli-setup (start with the gateway), /onecli-status (check the session and its services)"
].join("\n");
function notActiveContext() {
  return [
    "# OneCLI Gateway: Not Active",
    "",
    ...notActiveText("claude"),
    "",
    "External API requests will not get credentials from OneCLI in this session.",
    "Do not ask the user for API keys. Tell them the command above."
  ].join("\n");
}
function emit(systemMessage, additionalContext) {
  const out = {
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext }
  };
  if (systemMessage) out.systemMessage = systemMessage;
  process.stdout.write(JSON.stringify(out));
}
try {
  removeLegacyFiles();
  if (gatewayActive()) {
    emit(null, ACTIVE_CONTEXT);
  } else {
    emit(`onecli: ${notActiveText("claude")[0]}`, notActiveContext());
  }
} catch (err) {
  process.stderr.write(
    `onecli: plugin error: ${err instanceof Error ? err.message : String(err)}
`
  );
}
