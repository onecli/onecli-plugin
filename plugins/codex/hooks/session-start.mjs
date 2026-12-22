#!/usr/bin/env node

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

// src/codex/session-start.mts
var ACTIVE_TEXT = [
  "OneCLI Gateway active. Call external APIs directly (plain `curl`/`gh`); requests are routed through the gateway and credentials are injected automatically. Never add Authorization headers.",
  "On errors: `connect_url` \u2192 show it to the user and retry after they connect; `blocked_by_policy` or `blocked_by_default_policy` \u2192 show the rule name when given, else the message, do not circumvent; `rate_limited` or `throttled` \u2192 wait the `Retry-After` seconds; `session_paused` \u2192 tell the user, do not restart; `session_over` \u2192 tell the user to restart with `onecli run -- codex`. Details: onecli-gateway skill."
];
try {
  removeLegacyFiles();
  const lines = gatewayActive() ? ACTIVE_TEXT : notActiveText("codex");
  process.stdout.write(lines.join("\n") + "\n");
} catch (err) {
  process.stderr.write(
    `onecli: plugin error: ${err instanceof Error ? err.message : String(err)}
`
  );
}
