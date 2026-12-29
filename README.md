# OneCLI Agent Plugins

Connect AI coding agents to external APIs without managing credentials. The [OneCLI](https://onecli.sh) gateway injects stored credentials into outbound requests automatically, so you don't need API keys in your environment or OAuth flows in your terminal.

This repo ships the OneCLI gateway plugin for six agent platforms:

| Plugin | Platform | Path |
|--------|----------|------|
| **onecli** for Claude Code | [Claude Code](https://claude.com/claude-code) | [`plugins/claude/`](plugins/claude/) |
| **onecli** for Codex | [OpenAI Codex](https://developers.openai.com/codex) | [`plugins/codex/`](plugins/codex/) |
| **onecli** for OpenClaw | [OpenClaw](https://openclaw.ai) | [`plugins/openclaw/`](plugins/openclaw/) |
| **onecli** for Grok Bot and Cursor | [Grok Bot](https://docs.grok.com/grok-bot) and Cursor, over MCP | [`plugins/cursor/`](plugins/cursor/) |
| **onecli** for Orca | [Orca](https://orca.dev) | [`plugins/orca/`](plugins/orca/) |
| **onecli** for Herdr | [Herdr](https://herdr.dev) | [`plugins/herdr/`](plugins/herdr/) |

**Supported services**: GitHub, Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets, Jira, Confluence, AWS, Datadog, Notion, Cloudflare, Todoist, Outlook, Microsoft Word, YouTube, and more.

## How it works

All HTTPS traffic from the agent routes through the OneCLI gateway (`HTTPS_PROXY`), which intercepts requests and injects the right credentials (OAuth tokens, API keys, AWS SigV4 signatures). If a service isn't connected yet, the gateway returns a `connect_url` the agent shows you. Policy rules (block, rate limit, manual approval) are enforced at the gateway on every request.

The gateway reaches the agent through an agent session. `onecli run -- claude` (or `-- codex`) starts one for that run, gives the agent and every command it runs a local forwarder as `HTTPS_PROXY` plus the gateway's CA, and ends the session when the agent exits. The forwarder adds the session's token, so the agent never holds it, and never a key of yours.

The Claude Code and Codex plugins hold no key and make no network call. Their `SessionStart` hook checks whether the agent runs under `onecli run` and either gives the model the gateway rules or tells you the one command to start with. It also removes the `~/.onecli/env.sh` file and the `BASH_ENV` setting that plugin 0.2.x wrote. Removing that setting rewrites `~/.claude/settings.json` once, as 2-space JSON.

On OpenClaw, the gateway is turned on by starting OpenClaw with `onecli run -- openclaw ...`, not by the plugin. The plugin adds three read-only tools over the `onecli` CLI (`onecli_status`, `onecli_services`, `onecli_check`), and a fixed note when a tool result shows that the agent session has no service for a host. It never returns secret values.

## Install on Claude Code

From the Claude Code Directory: **Customize → Directory → Plugins**, search **OneCLI**, click **Install**. Or from the marketplace in this repo:

```
/plugin marketplace add onecli/onecli-plugin
/plugin install onecli@onecli
```

Then quit and start Claude Code with `onecli run -- claude`. `/onecli-setup` walks you through it. See [`plugins/claude/README.md`](plugins/claude/README.md).

## Install on Codex

```bash
codex plugin marketplace add https://github.com/onecli/onecli-plugin.git
codex plugin add onecli@onecli
```

Then start Codex with `onecli run -- codex`. The `onecli-setup` skill (`@onecli:onecli-setup`) walks you through it. See [`plugins/codex/README.md`](plugins/codex/README.md).

## Install on OpenClaw

```bash
openclaw plugins install @onecli/openclaw-plugin
onecli run -- openclaw gateway run
```

Needs the `onecli` CLI, connected to a vault. See [`plugins/openclaw/README.md`](plugins/openclaw/README.md).

## Install on Orca

```bash
orca plugin install onecli.onecli --catalog community
```

Or open [its page in Orca's plugin directory](https://orca.dev/plugins/onecli/onecli-plugin). Orca prints the command that approves the plugin. After that, every agent Orca starts in a terminal on this computer runs through `onecli run`. Needs the `onecli` CLI, signed in. See [`plugins/orca/README.md`](plugins/orca/README.md).

## Install on Herdr

```bash
herdr plugin install onecli/onecli-plugin/plugins/herdr
```

Herdr shows the commands the plugin runs and asks before it installs. After that, the actions **Start Claude Code through OneCLI** and **Start Codex through OneCLI** open a new pane and start the agent with `onecli run`, and **OneCLI status** shows whether OneCLI is ready. Agents you start yourself are not changed. Needs the `onecli` CLI, signed in. See [`plugins/herdr/README.md`](plugins/herdr/README.md).

## Repo layout

```
src/                      TypeScript sources (single source of truth)
  shared/runtime.mts      gateway detection, setup text, removal of 0.2.x files
  shared/gateway-check.mts  the check /onecli-setup and /onecli-status run
  claude/                 Claude Code hook
  codex/                  Codex hook
  openclaw/               OpenClaw plugin entry, CLI wrapper, tool-result note
plugins/
  claude/                 self-contained Claude Code plugin (built hooks and scripts committed)
  codex/                  self-contained Codex plugin (built hooks and scripts committed)
  openclaw/               self-contained OpenClaw plugin package (built dist committed)
  orca/                   self-contained Orca plugin (TypeScript, no build step)
  herdr/                  self-contained Herdr plugin (one sh script, no build step)
.claude-plugin/marketplace.json    Claude Code marketplace → ./plugins/claude
.claude-plugin/plugin.json         root compatibility shim (see below)
hooks/hooks.json                   hooks for the root shim
.agents/plugins/marketplace.json   Codex marketplace → ./plugins/codex
.cursor-plugin/marketplace.json    Grok Bot and Cursor marketplace → ./plugins/cursor
tests/test_workflows.py   tests for the Claude Code and Codex plugins (hooks, manifests, docs)
tests/openclaw.test.mjs   unit tests for the OpenClaw plugin (fake onecli CLI)
```

**Root compatibility shim**: the Anthropic community marketplace (`claude-community`) entry for `onecli` uses a `url` source pinned to a commit of this repo, treating the **repo root** as the plugin. The root `.claude-plugin/plugin.json` therefore remains a valid manifest that points `commands`, `agents`, `skills`, and `hooks` into `./plugins/claude/`, so root installs keep working and Anthropic's CI can continue auto-bumping the SHA pin safely. The shim's `version` must always match `plugins/claude/.claude-plugin/plugin.json` (enforced by tests). It can be removed once the community entry migrates to a `git-subdir` source pointing at `plugins/claude`.

Both platforms copy only the plugin directory into their install cache, so each `plugins/*` directory must stay self-contained: `src/shared` is bundled into every built hook by tsup. **Edit `src/`, never `plugins/*/hooks` directly**, then rebuild.

## Development

```bash
npm install
npm run typecheck   # tsc over src/
npm run build       # tsup: src/ → plugins/*/hooks, plugins/*/scripts and plugins/openclaw/dist
npm run test        # python3 tests/test_workflows.py, then node --test tests/openclaw.test.mjs, then the Orca plugin's tests (plugins/orca/tests), then the Herdr plugin's tests (plugins/herdr/tests)
```

Built hook files are committed (plugins install straight from git). After changing `src/`, run `npm run build` and commit the outputs together with the sources.

## Requirements

- A [OneCLI](https://onecli.sh) account, or a self-hosted OneCLI server with agent sessions
- The `onecli` CLI 3.x
- At least one connected service in the OneCLI dashboard

## License

Apache-2.0
