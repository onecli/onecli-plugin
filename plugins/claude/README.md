# OneCLI Plugin for Claude Code

Connect Claude Code to external APIs without managing credentials. The OneCLI gateway injects stored credentials into outbound requests automatically, so you don't need API keys in your environment or OAuth flows in your terminal.

## What it does

Start Claude Code with `onecli run -- claude` and every request it makes goes through the OneCLI gateway. When you ask Claude to "check my GitHub PRs", "read my emails", or "list Jira tickets", it makes direct HTTP calls and the gateway handles authentication transparently.

All HTTP clients (`curl`, `gh`, `gcloud`, `aws`, language libraries) honor the proxy automatically. Policy rules (block, rate limit, manual approval) are enforced at the gateway level.

## Installation

### From the Claude Code Directory

1. Open Claude Code
2. Go to **Customize → Directory → Plugins**
3. Search for **OneCLI**
4. Click **Install**

### First-time setup

Start the agent through the OneCLI CLI (3.x):

```bash
curl -fsSL https://onecli.sh/cli/install | sh   # once
onecli login                                    # once
onecli run -- claude                            # or: onecli run -- codex
```

Add `--vault <name>` to `onecli run` when you have more than one vault. Run `/onecli-setup` in Claude Code for the same steps.

## Commands

| Command | Description |
|---------|-------------|
| `/onecli-setup` | Check the gateway and show how to start with it |
| `/onecli-status` | Show the agent session and its services |

## How it works

1. `onecli run` starts an agent session for this run and gives Claude Code a local forwarder as `HTTPS_PROXY`, plus the gateway's CA. The forwarder adds the session's token, so Claude Code never holds it. At session start, the plugin's hook checks for this and gives Claude the gateway rules, or tells you the command when it is missing
2. All HTTPS traffic then routes through the gateway, which intercepts requests and injects the right credentials (OAuth tokens, API keys, AWS SigV4 signatures)
3. If a service isn't connected yet, the gateway returns a `connect_url` that Claude shows you. Click it, authorize, and Claude retries automatically
4. The gateway enforces your policy rules (block, rate limit, manual approval) on every request, including CLI tools like `gh`
5. When Claude Code exits, `onecli run` ends the agent session

## What's included

```
skills/
  gateway/       Core skill: teaches Claude how to use the proxy
  providers/     Reference of common services and their endpoints

commands/
  setup.md       /onecli-setup, how to start with the gateway
  status.md      /onecli-status, the agent session and its services

agents/
  integration-architect.md    Helps design multi-service API workflows

hooks/
  session-start  Checks for the gateway on every session (built from ../../src/claude)

scripts/
  gateway-check  The same check, for /onecli-setup and /onecli-status (built from ../../src/shared)
```

Hook and check scripts are built artifacts. Edit the TypeScript sources in `../../src/` and run `npm run build` from the repo root.

## Requirements

- A [OneCLI](https://onecli.sh) account, or a self-hosted OneCLI server with agent sessions
- The `onecli` CLI 3.x
- At least one connected service in the OneCLI dashboard

## License

Apache-2.0
