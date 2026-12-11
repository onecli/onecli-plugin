import { gatewayActive, notActiveText, removeLegacyFiles } from "../shared/runtime.mjs";

const ACTIVE_CONTEXT = [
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
  "Available commands: /onecli-setup (start with the gateway), /onecli-status (check the session and its services)",
].join("\n");

function notActiveContext(): string {
  return [
    "# OneCLI Gateway: Not Active",
    "",
    ...notActiveText("claude"),
    "",
    "External API requests will not get credentials from OneCLI in this session.",
    "Do not ask the user for API keys. Tell them the command above.",
  ].join("\n");
}

// SessionStart structured output: `systemMessage` is shown to the user in the
// UI, `additionalContext` goes to the model.
function emit(systemMessage: string | null, additionalContext: string): void {
  const out: Record<string, unknown> = {
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext },
  };
  if (systemMessage) out.systemMessage = systemMessage;
  process.stdout.write(JSON.stringify(out));
}

try {
  removeLegacyFiles();
  if (gatewayActive()) {
    // `onecli run` already announced the session, so only the model hears it.
    emit(null, ACTIVE_CONTEXT);
  } else {
    emit(`onecli: ${notActiveText("claude")[0]}`, notActiveContext());
  }
} catch (err) {
  process.stderr.write(
    `onecli: plugin error: ${err instanceof Error ? err.message : String(err)}\n`
  );
}
