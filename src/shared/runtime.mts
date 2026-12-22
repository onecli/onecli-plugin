import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function userHome(): string {
  return process.env.HOME || homedir();
}

// The file plugin 0.2.x wrote at session start. 0.3.0 writes nothing.
export function legacyEnvPath(home: string = userHome()): string {
  return join(home, ".onecli", "env.sh");
}

// localhost, or any loopback IP: 127.0.0.0/8, ::1 in any spelling, and 127.x
// written as an IPv4-mapped IPv6 address. `hostname` comes from the URL
// parser, which writes IPv4 as four decimal parts and IPv6 in brackets in its
// shortest form (::1, and ::ffff:7fxx:xxxx for a mapped 127.x).
function isLoopback(hostname: string): boolean {
  if (hostname === "localhost") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return hostname.startsWith("127.");
  return hostname === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname);
}

// The forwarder user inside `onecli exec --service-id <id>`: "service-<id>".
const SERVICE_PROXY_USER = /^service-[A-Za-z0-9_-]{1,128}$/;

// The CLI's rule for a proxy that leads to the OneCLI gateway: one that
// carries an agent session token (`onecli attach`), or a loopback forwarder
// of `onecli run` or `onecli exec`, whose user is `onecli` or a service proxy
// user. Anything else is not the gateway.
function isGatewayProxy(value: string | undefined): boolean {
  if (!value) return false;
  let url: URL, user: string, pass: string;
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

// True when the agent runs under `onecli run` (which sets ONECLI_GATEWAY and a
// local forwarder as its proxy) or with a gateway proxy set by `onecli attach`
// (which sets both casings). The hooks, and the check the setup and status
// docs run, both use this one rule.
export function gatewayActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.ONECLI_GATEWAY === "true" ||
    isGatewayProxy(env.HTTPS_PROXY) ||
    isGatewayProxy(env.https_proxy)
  );
}

export function notActiveText(agent: "claude" | "codex"): string[] {
  return [
    `This session is not using the OneCLI gateway. Quit and start it with: onecli run -- ${agent}`,
    "No CLI yet: curl -fsSL https://onecli.sh/cli/install | sh, then onecli login.",
    "A self-hosted OneCLI server without agent sessions needs an update first.",
  ];
}

// What to do with each gateway error, for the model. Both hooks give it.
export function gatewayErrorRules(agent: "claude" | "codex"): string[] {
  return [
    "401/403 with a `connect_url`: show the URL to the user, and retry after they connect.",
    "`no_service` or `permission_not_set`: run `onecli services` to see what this session can use, and ask the user to add or allow the service in the OneCLI dashboard.",
    "`multiple_services` (409): pick the service from the `services` list and retry with the `x-onecli-service-id` header. Ask the user when you cannot tell.",
    "`blocked_by_policy` or `blocked_by_default_policy` (403): show the rule name when given, else the message. Do not retry or circumvent it.",
    "`manual_approval_denied` (403): a person said no. Tell the user, do not retry.",
    "`rate_limited` or `throttled` (429): wait the seconds in the `Retry-After` header, then retry.",
    "`session_paused` (401): the session works again once its starter can use the vault. Tell the user, do not restart.",
    `\`session_over\` (401): the agent session ended. Tell the user to start the agent again with \`onecli run -- ${agent}\`.`,
  ];
}

// Removes what plugin 0.2.x left behind: ~/.onecli/env.sh, and the BASH_ENV
// entry in ~/.claude/settings.json that pointed at it. Only our own path is
// touched. A stale BASH_ENV would source dead proxy settings into every shell
// command. The Codex hook runs this too: 0.2.x of either plugin wrote the same
// env.sh, and the Claude Code entry is dead whichever plugin removes the file.
export function removeLegacyFiles(home: string = userHome()): void {
  const envPath = legacyEnvPath(home);
  try {
    unlinkSync(envPath);
  } catch {
    // Already gone.
  }

  try {
    // Write through a symlinked settings.json, never over the link.
    const settingsPath = realpathSync(join(home, ".claude", "settings.json"));
    const settings: unknown = JSON.parse(readFileSync(settingsPath, "utf-8"));
    if (!isRecord(settings) || !isRecord(settings.env)) return;
    const env = settings.env;
    if (env.BASH_ENV !== envPath) return;
    delete env.BASH_ENV;
    if (Object.keys(env).length === 0) delete settings.env;
    // Claude Code reads this file as it starts, so replace it in one step.
    // The rewrite is 2-space JSON, once, on this migration only.
    // The new file keeps the old one's mode (often 0600), whatever the umask.
    const mode = statSync(settingsPath).mode & 0o777;
    const tmp = join(dirname(settingsPath), `.settings.json.onecli-${process.pid}`);
    try {
      writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n", { mode });
      chmodSync(tmp, mode);
      renameSync(tmp, settingsPath);
    } finally {
      // Gone after a rename. Left only when a step failed.
      rmSync(tmp, { force: true });
    }
  } catch {
    // No settings file, or not JSON: nothing of ours to remove.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
