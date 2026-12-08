// OneCLI plugin for OpenClaw.
//
// Read-only tools over the `onecli` CLI plus a small tool-result note. The
// plugin never reads, returns or stores secret values, makes no network
// calls of its own, and holds no config.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import {
  ALLOWED_METHODS,
  NOT_CONNECTED_MESSAGE,
  NOT_INSTALLED_MESSAGE,
  runOnecli,
  validateHttpsUrl,
  validateMethod,
  type CliOutcome,
  type RunOptions,
} from "./cli.mjs";
import { credentialNotFoundMiddleware } from "./middleware.mjs";
import type { OnecliTool, ToolResult } from "./types.mjs";

export * from "./cli.mjs";
export * from "./middleware.mjs";

export const TOOL_NAMES = ["onecli_status", "onecli_items", "onecli_check"] as const;

const PROMPT_GUIDANCE =
  "## OneCLI vault\n" +
  "API keys live in the OneCLI vault and are added to calls by its gateway. You never hold them. " +
  "Use `onecli_items` to see which services and hosts have a key, `onecli_check` to ask what a call would do " +
  "before sending it, and `onecli_status` to see whether this agent is connected. " +
  "If a key is missing, ask your person to add it to the vault. Never ask for or configure a local API key.";

function text(message: string, details: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text: message }], details };
}

export function outcomeToResult(outcome: CliOutcome): ToolResult {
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
      const hint = outcome.code === "USAGE_ERROR" ? " This needs onecli 3.9 or later: run `onecli update`." : "";
      const answer = outcome.data === undefined ? "" : `\n${JSON.stringify(outcome.data, null, 2)}`;
      return text(`onecli failed (${outcome.code}): ${outcome.message}.${hint}${answer}`, {
        ok: false,
        reason: "error",
        code: outcome.code,
        ...(outcome.data === undefined ? {} : { data: outcome.data }),
      });
    }
  }
}

const NO_PARAMETERS = { type: "object", properties: {}, additionalProperties: false };

export function createOnecliTools(options: RunOptions = {}): OnecliTool[] {
  const run = async (args: string[], signal?: AbortSignal) =>
    outcomeToResult(await runOnecli(args, { ...options, signal: signal ?? options.signal }));
  return [
    {
      name: "onecli_status",
      label: "OneCLI status",
      description:
        "Show whether this agent is connected to the OneCLI vault, as which agent, and to which vault and gateway. Read-only. Never returns secret values.",
      parameters: NO_PARAMETERS,
      execute: (_id, _params, signal) => run(["status"], signal),
    },
    {
      name: "onecli_items",
      label: "OneCLI items",
      description:
        "List the apps and keys in the OneCLI vault that this agent may use, with the hosts each one is for. Names and hosts only. Never returns secret values.",
      parameters: NO_PARAMETERS,
      execute: (_id, _params, signal) => run(["items"], signal),
    },
    {
      name: "onecli_check",
      label: "OneCLI check",
      description:
        "Ask the OneCLI gateway what one HTTPS call would do, without sending it: allowed, no_item (no key in the vault for that host), or needs approval. An unknown answer is never an allow.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["method", "url"],
        properties: {
          method: { type: "string", enum: [...ALLOWED_METHODS], description: "HTTP method of the call." },
          url: { type: "string", description: "Full https URL of the call, for example https://api.github.com/user" },
        },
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
      },
    },
  ];
}

export default definePluginEntry({
  id: "onecli",
  name: "OneCLI",
  description: "Use the OneCLI credential vault from OpenClaw without the agent ever holding a key.",
  register(api) {
    // One registration for the three tools, so the guidance is added once
    // and only while at least one of them is callable.
    const tools = createOnecliTools();
    api.registerTool(() => tools, {
      names: [...TOOL_NAMES],
      promptGuidance: PROMPT_GUIDANCE,
      workspaceAccess: false,
    });
    api.registerAgentToolResultMiddleware(credentialNotFoundMiddleware);
  },
});
