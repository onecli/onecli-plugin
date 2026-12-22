// When the vault has no key for OpenClaw's own model, the agent never starts,
// so no tool can tell the person what to do. OpenClaw then sends its own
// failure message, which sends them to OpenClaw's settings. This replaces that
// message, in a private chat only, with the one link that fixes it.
//
// The link comes from `onecli check`, never from the error: any server can
// print the gateway's answer, so its text proves nothing.
import { runOnecli, validateHttpsUrl, type CliOutcome, type RunOptions } from "./cli.mjs";
import type { MessageContext, ModelCallEnded, ReplyPayload, ReplySending } from "./types.mjs";

const PROVIDERS: Readonly<Record<string, { name: string; urls: readonly string[] }>> = {
  anthropic: { name: "Anthropic", urls: ["https://api.anthropic.com/v1/messages"] },
  google: { name: "Google", urls: ["https://generativelanguage.googleapis.com/v1beta/models"] },
  // A key or a ChatGPT account: OpenClaw does not say which one a run uses.
  openai: {
    name: "OpenAI",
    urls: ["https://api.openai.com/v1/responses", "https://chatgpt.com/backend-api/codex/responses"],
  },
  openrouter: { name: "OpenRouter", urls: ["https://openrouter.ai/api/v1/chat/completions"] },
};
const CHECK_TIMEOUT_MS = 6000;
const MAX_RUNS = 200;
const SIGN_IN_FAILURE = /sign[ -]?in|log ?in|credential|authenticat|unauthorized|\b401\b/i;
const SHARED_SESSION = /:(?:group|channel):/i;
const SHARED_CONVERSATION = /^(?:group|channel|room|thread):/i;
const PRIVATE_SESSION = /^agent:[^:]+:(?:main|(?:[^:]+:){0,2}(?:direct|dm):.+)$/i;

type ModelConfig = string | { primary?: unknown } | undefined;
type HostConfig = {
  agents?: { defaults?: { model?: ModelConfig }; entries?: Record<string, { model?: ModelConfig } | undefined> };
  models?: { providers?: Record<string, { baseUrl?: unknown } | undefined> };
};

/** True only when the chat is known to be one person's: a link must not land in a group. */
export function isPrivateChat(event: Pick<ReplySending, "channel" | "sessionKey">, ctx?: MessageContext): boolean {
  const key = event.sessionKey ?? ctx?.sessionKey ?? "";
  if (SHARED_SESSION.test(key) || SHARED_CONVERSATION.test(ctx?.conversationId ?? "")) {
    return false;
  }
  return (event.channel ?? ctx?.channelId) === "webchat" || PRIVATE_SESSION.test(key);
}

function configuredProvider(config: HostConfig | undefined, sessionKey: string | undefined): string[] {
  const agentId = /^agent:([^:]+):/.exec(sessionKey ?? "")?.[1];
  const model = (agentId ? config?.agents?.entries?.[agentId]?.model : undefined) ?? config?.agents?.defaults?.model;
  const primary = typeof model === "string" ? model : model?.primary;
  return typeof primary === "string" && primary.includes("/") ? [primary.slice(0, primary.indexOf("/"))] : [];
}

function modelUrls(config: HostConfig | undefined, provider: string): readonly string[] {
  const baseUrl = config?.models?.providers?.[provider]?.baseUrl;
  if (typeof baseUrl === "string") {
    const url = validateHttpsUrl(baseUrl);
    return url.ok ? [url.value] : [];
  }
  return Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider]!.urls : [];
}

/** What a person has to fix when OneCLI has no service for a call, or undefined for every other answer. */
export function missingService(outcome: CliOutcome): { url?: string; code?: string } | undefined {
  const answer = outcome.kind === "ok" ? (outcome.data as Record<string, unknown> | null) : null;
  if (answer?.decision !== "no_service") {
    return undefined;
  }
  // An older onecli gives no link.
  const url = validateHttpsUrl(answer.url);
  return {
    ...(url.ok ? { url: url.value } : {}),
    ...(typeof answer.code === "string" ? { code: answer.code } : {}),
  };
}

export function createModelKeyNotice(config: unknown, options: RunOptions = {}) {
  const host = config as HostConfig | undefined;
  const runs = new Map<string, { failed: Set<string>; answered: boolean }>();

  return {
    onModelCallEnded(event: ModelCallEnded): void {
      const run = runs.get(event.runId) ?? { failed: new Set<string>(), answered: false };
      if (event.outcome === "completed") {
        run.answered = true;
      } else {
        run.failed.add(event.provider);
      }
      runs.delete(event.runId);
      runs.set(event.runId, run);
      for (const oldest of runs.keys()) {
        if (runs.size <= MAX_RUNS) {
          break;
        }
        runs.delete(oldest);
      }
    },

    async onReplySending<T extends ReplyPayload>(
      event: ReplySending<T>,
      ctx?: MessageContext,
    ): Promise<{ payload: T } | undefined> {
      const { payload } = event;
      if (event.kind !== "final" || payload.isError !== true || !payload.text || !isPrivateChat(event, ctx)) {
        return undefined;
      }
      const runId = event.runId ?? ctx?.runId;
      const run = runId ? runs.get(runId) : undefined;
      if (run?.answered) {
        return undefined; // a model did reply, so this is some other failure
      }
      // Some runtimes report no model calls. Then only a sign-in failure counts.
      const failed = [...(run?.failed ?? [])];
      if (failed.length === 0 && SIGN_IN_FAILURE.test(payload.text)) {
        failed.push(...configuredProvider(host, event.sessionKey ?? ctx?.sessionKey));
      }
      const urls = failed.map((name) => modelUrls(host, name));
      const [provider] = failed;
      if (!provider || urls.some((list) => list.length === 0)) {
        return undefined;
      }
      // Every model has to lack a key. One that has a key failed for another
      // reason, and OpenClaw's own message names it.
      const missing = await Promise.all(
        urls.flat().map(async (url) =>
          missingService(await runOnecli(["check", "POST", url], { timeoutMs: CHECK_TIMEOUT_MS, ...options })),
        ),
      );
      const [first] = missing;
      if (!first || missing.includes(undefined)) {
        return undefined;
      }
      const name = Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider]!.name : provider;
      const verb = first.code?.startsWith("permission_") ? "Allow" : "Add";
      const step = first.url
        ? `${verb} it here, then try again:\n${first.url}`
        : `${verb} it in OneCLI, then try again.`;
      // The sign-in button and notice belong to the message this replaces.
      return {
        payload: {
          ...payload,
          text: `⚠️ OneCLI has no key for ${name} in this agent session. ${step}`,
          failure: undefined,
          presentation: undefined,
        },
      };
    },
  };
}
