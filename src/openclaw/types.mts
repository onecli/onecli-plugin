// The small part of OpenClaw's tool and tool-result shapes this plugin uses.
// Kept local so the sources only import `definePluginEntry` from the host
// SDK. They are checked against the real SDK types as a structural match
// (see plugins/openclaw/README.md, Development).
export type ToolContent = { type: "text"; text: string };

export type ToolResult = {
  content: ToolContent[];
  details: Record<string, unknown>;
};

export type OnecliTool = {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<ToolResult>;
};

/** What the middleware reads from any tool's result. Other fields pass through. */
export type AnyToolResult = {
  content?: unknown;
};
