// src/shared/runtime.mts
import { readFileSync, unlinkSync, writeFileSync } from "fs";
import { isIPv4 } from "net";
import { homedir } from "os";
import { join } from "path";
function userHome() {
  return process.env.HOME || homedir();
}
function legacyEnvPath(home = userHome()) {
  return join(home, ".onecli", "env.sh");
}
function isLoopback(host) {
  if (host === "localhost" || host === "[::1]") return true;
  return isIPv4(host) && host.startsWith("127.");
}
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
  if (user === "onecli" && isLoopback(url.hostname)) return true;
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
function removeLegacyFiles(home = userHome()) {
  const envPath = legacyEnvPath(home);
  try {
    unlinkSync(envPath);
  } catch {
  }
  const settingsPath = join(home, ".claude", "settings.json");
  try {
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const env = settings.env;
    if (!env || env.BASH_ENV !== envPath) return;
    delete env.BASH_ENV;
    if (Object.keys(env).length === 0) delete settings.env;
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  } catch {
  }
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
  "- If a request returns 401/403 with a `connect_url` in the JSON response, show that URL to the user to connect the service, then retry",
  "- If a request returns 401/403 WITHOUT a `connect_url`, run `onecli services` to see what this session can use, and ask the user to add the missing service in the OneCLI dashboard",
  "- If the gateway returns `blocked_by_policy` (403), show the rule name; do not retry or circumvent",
  "- If the gateway returns `rate_limited` (429), wait for `retry_after_secs` before retrying",
  "- If the gateway says the session is over, tell the user to start the agent again with `onecli run -- claude`",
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
