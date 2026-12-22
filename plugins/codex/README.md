# OneCLI Plugin for Codex

Connect OpenAI Codex to external APIs through the OneCLI gateway without managing service credentials locally. The gateway injects stored credentials (OAuth tokens, API keys, AWS SigV4 signatures) at the proxy boundary.

## Installation

Add this repo as a Codex plugin marketplace, then install:

```bash
codex plugin marketplace add https://github.com/onecli/onecli-plugin.git
codex plugin add onecli@onecli
```

Then start Codex through the OneCLI CLI (3.x):

```bash
curl -fsSL https://onecli.sh/cli/install | sh   # once
onecli login                                    # once
onecli run -- codex
```

Add `--vault <name>` when you have more than one vault. Review and trust the plugin hook definition when prompted. The `@onecli:onecli-setup` skill gives the same steps.

### Updating

Codex has no plugin auto-update. To get a new version, refresh the marketplace snapshot and reinstall:

```bash
codex plugin marketplace upgrade
codex plugin add onecli@onecli
```

Codex caches installed plugins by the `version` in `.codex-plugin/plugin.json`, so every release must bump it (the test suite keeps it in lockstep with the Claude plugin's version).

## Runtime behavior

`onecli run -- codex` starts an agent session for that run, gives Codex and every command it runs a local forwarder as `HTTPS_PROXY` plus the gateway's CA, and ends the session when Codex exits. The forwarder adds the session's token, so Codex never holds it.

The plugin holds no key and makes no network call. Its `SessionStart` hook checks whether Codex runs under `onecli run` and either gives the model the gateway rules or tells you the command to start with. It also removes the `~/.onecli/env.sh` loader that plugin 0.2.x wrote.

## Skills

| Skill | Purpose |
|-------|---------|
| `onecli-setup` | Check the gateway and show how to start with it |
| `onecli-status` | Show the agent session and its services |
| `onecli-gateway` | Core gateway usage rules for the agent |
| `onecli-providers` | Reference of supported services and endpoints |
| `integration-architect` | Design multi-service API workflows |

## Development

The hook (`hooks/session-start.mjs`) and the gateway check the setup and status skills run (`scripts/gateway-check.mjs`) are built artifacts. Edit the TypeScript sources in `../../src/` and run `npm run build` from the repo root. Tests: `npm run test` (covers manifest wiring, the hook's output and the removal of 0.2.x files).

## OpenAI plugin directory package

OpenAI's public plugin directory takes no lifecycle hooks, so the package for it is this plugin without `hooks/`, marked desktop-only because it needs the OneCLI CLI on the same computer. The skills run the gateway check themselves. Build the ZIP from the repo root:

```bash
npm run package:codex-directory
```

It writes `dist/onecli-codex-directory.zip`, the file to upload at platform.openai.com/plugins as a **Skills only** plugin.

## License

Apache-2.0
