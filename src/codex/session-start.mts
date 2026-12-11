#!/usr/bin/env node
import { gatewayActive, notActiveText, removeLegacyFiles } from "../shared/runtime.mjs";

// Codex shows this text verbatim in the thread, so keep it terse. Details
// live in the onecli-gateway skill.
const ACTIVE_TEXT = [
  "OneCLI Gateway active. Call external APIs directly (plain `curl`/`gh`); requests are routed through the gateway and credentials are injected automatically. Never add Authorization headers.",
  "On errors: `connect_url` → show it to the user and retry after they connect; `blocked_by_policy` or `blocked_by_default_policy` → show the rule name when given, else the message, do not circumvent; `rate_limited` or `throttled` → wait the `Retry-After` seconds; `session_paused` → tell the user, do not restart; `session_over` → tell the user to restart with `onecli run -- codex`. Details: onecli-gateway skill.",
];

try {
  removeLegacyFiles();
  const lines = gatewayActive() ? ACTIVE_TEXT : notActiveText("codex");
  process.stdout.write(lines.join("\n") + "\n");
} catch (err) {
  process.stderr.write(
    `onecli: plugin error: ${err instanceof Error ? err.message : String(err)}\n`
  );
}
