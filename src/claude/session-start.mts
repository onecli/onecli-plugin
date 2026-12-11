import {
  gatewayActive,
  gatewayErrorRules,
  notActiveText,
  removeLegacyFiles,
} from "../shared/runtime.mjs";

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
  ...gatewayErrorRules("claude").map((rule) => `- ${rule}`),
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
