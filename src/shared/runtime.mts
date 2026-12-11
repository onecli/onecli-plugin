import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function userHome(): string {
  return process.env.HOME || homedir();
}

// The file plugin 0.2.x wrote at session start. 0.3.0 writes nothing.
export function legacyEnvPath(home: string = userHome()): string {
  return join(home, ".onecli", "env.sh");
}

export function isOnecliProxy(value: string | undefined): boolean {
  if (!value) return false;
  return value.includes("onecli") || value.includes(":10255") || value.includes("aoc_");
}

// True when the agent runs under `onecli run` (which sets ONECLI_GATEWAY and a
// local forwarder as its proxy) or with a gateway proxy set by `onecli attach`.
export function gatewayActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ONECLI_GATEWAY === "true" || isOnecliProxy(env.HTTPS_PROXY);
}

export function notActiveText(agent: "claude" | "codex"): string[] {
  return [
    `This session is not using the OneCLI gateway. Quit and start it with: onecli run -- ${agent}`,
    "No CLI yet: curl -fsSL https://onecli.sh/cli/install | sh, then onecli login.",
    "A self-hosted OneCLI server without agent sessions needs an update first.",
  ];
}

// Removes what plugin 0.2.x left behind: ~/.onecli/env.sh, and on Claude Code
// the BASH_ENV entry in ~/.claude/settings.json that pointed at it. Only our
// own path is touched. A stale BASH_ENV would source dead proxy settings into
// every shell command.
export function removeLegacyFiles(home: string = userHome()): void {
  const envPath = legacyEnvPath(home);
  try {
    unlinkSync(envPath);
  } catch {
    // Already gone.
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
    // No settings file, or not JSON: nothing of ours to remove.
  }
}
