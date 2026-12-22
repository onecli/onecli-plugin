// Minimal local view of the OpenClaw plugin SDK entry this plugin imports.
// The real module is provided by the OpenClaw host at runtime and is kept
// external to the bundle. A narrow shim avoids a 300 MB dev dependency just
// for types. Source of truth: openclaw docs/plugins/sdk-entrypoints and
// src/plugins/agent-tool-result-middleware-types.ts.
declare module "openclaw/plugin-sdk/plugin-entry" {
  type Tool = import("./types.mjs").OnecliTool;

  type ReplyPayload = import("./types.mjs").ReplyPayload;
  type MessageContext = import("./types.mjs").MessageContext;
  type ModelCallEnded = import("./types.mjs").ModelCallEnded;

  export type OpenClawPluginApi = {
    config: unknown;
    on(hook: "model_call_ended", handler: (event: ModelCallEnded) => void): void;
    on(
      hook: "reply_payload_sending",
      handler: <T extends ReplyPayload>(
        event: import("./types.mjs").ReplySending<T>,
        ctx: MessageContext
      ) => Promise<{ payload: T } | undefined>
    ): void;
    registerTool: (
      tool: Tool | (() => Tool[]),
      options?: { name?: string; names?: string[]; promptGuidance?: string; workspaceAccess?: boolean | "execute" }
    ) => void;
    registerAgentToolResultMiddleware: (
      handler: (
        event: { toolName: string; result: { content: any[]; details: unknown } },
        ctx: { runtime: "openclaw" | "codex" | "agentsapi" }
      ) => { result: any } | void,
      options?: { runtimes?: ("openclaw" | "codex" | "agentsapi")[]; matcher?: string[] }
    ) => void;
  };

  export function definePluginEntry(entry: {
    id: string;
    name: string;
    description: string;
    register: (api: OpenClawPluginApi) => void;
  }): unknown;
}
