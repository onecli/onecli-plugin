#!/usr/bin/env node

// src/shared/runtime.mts
import { readFileSync, unlinkSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
function userHome() {
  return process.env.HOME || homedir();
}
function legacyEnvPath(home = userHome()) {
  return join(home, ".onecli", "env.sh");
}
function isOnecliProxy(value) {
  if (!value) return false;
  return value.includes("onecli") || value.includes(":10255") || value.includes("aoc_");
}
function gatewayActive(env = process.env) {
  return env.ONECLI_GATEWAY === "true" || isOnecliProxy(env.HTTPS_PROXY);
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

// src/codex/session-start.mts
var ACTIVE_TEXT = [
  "OneCLI Gateway active. Call external APIs directly (plain `curl`/`gh`); requests are routed through the gateway and credentials are injected automatically. Never add Authorization headers.",
  "On errors: `connect_url` \u2192 show it to the user and retry after they connect; `blocked_by_policy` \u2192 report the rule, do not circumvent; `rate_limited` \u2192 wait `retry_after_secs`. Details: onecli-gateway skill."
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
