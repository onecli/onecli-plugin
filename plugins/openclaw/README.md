# OneCLI Plugin for OpenClaw

Helps an OpenClaw agent use the [OneCLI](https://onecli.sh) credential vault well. OneCLI keeps API keys in a vault and adds them to outbound calls at an HTTPS gateway, so the agent never holds a real key.

## What it does

- **Tools** that wrap the `onecli` CLI. All are read-only and never return secret values:

| Tool | Purpose |
|------|---------|
| `onecli_status` | The agent session this place holds: its name, its vault, and when it ends |
| `onecli_services` | The services (apps and keys) the session can use, with their hosts (names and hosts only) |
| `onecli_check` | What one call would do without sending it: `allowed`, `needs_approval`, or `no_service`. Takes `method` and an `https` `url` |

- **Tool-result note**: when any tool result contains the gateway's `no_service` or `not_in_session` answer, one fixed line is appended. It tells the agent to run the `request_command` from that result (`onecli request ...`), which asks you for the service by a link, and not to configure a local key. The gateway's message, hostname and URL are not repeated.
- **Ended or paused session**: when a tool result contains the gateway's `session_over` answer, a fixed line tells the agent the session has ended, to tell you, and not to retry or configure a local key. For `session_paused` the line says the session comes back by itself, so the agent should not start a new one.
- **End date**: `onecli_status` adds one line saying when the session ends, so the agent can tell you, or ask for more time, while the session is still live.

If `onecli` is not installed or not connected, the tools return a short instruction instead of failing.

## What it does not do

- It is **not** a SecretRef provider and never returns, reads, or stores a secret value. Handing keys to OpenClaw would defeat the vault.
- It does **not** ship the `onecli-gateway` skill. `onecli run` already installs that skill into `~/.openclaw/skills` and keeps it current, so a second copy here would only be shadowed.
- It does **not** replace `onecli run`. The proxy and CA are set when the process starts, so a plugin cannot turn the gateway on afterwards.
- It has no config, makes no network calls of its own, and sends no telemetry. The only thing it runs is `onecli status`, `onecli services` and `onecli check <METHOD> <URL>`, without a shell, with a 15 second timeout.

## Requirements

- OpenClaw 2026.12.3 or later
- The `onecli` CLI 3.10 or later, and an agent session in this place:

```bash
curl -fsSL https://onecli.sh/cli/install | sh
onecli connect
```

### An agent that is always on

An agent session stops working at its end date, and OpenClaw can run at any hour. For an OpenClaw that stays on, pick **When I end it** when you approve the session, or a long end date. You can change the end date in OneCLI while the session is live.

## Install

```bash
openclaw plugins install @onecli/openclaw-plugin
```

Then start OpenClaw through the gateway:

```bash
onecli run -- openclaw gateway run
```

The tool-result note uses OpenClaw's tool-result middleware, a host-trusted surface that sees every tool result. OpenClaw only allows it for installed plugins that are explicitly enabled (`openclaw plugins enable onecli`) and that declare `contracts.agentToolResultMiddleware`. If the plugin is not explicitly enabled, the tools still work and only the note is skipped.

Check what was loaded:

```bash
openclaw plugins inspect onecli --runtime --json
```

## Development

`dist/index.js` is a built artifact. Edit the TypeScript sources in `../../src/openclaw/` and run `npm run build` from the repo root. Tests: `npm run test` (argument validation, CLI-missing behaviour, the tool-result note, manifest wiring).

The repo typechecks against a small local shim of the SDK entry (`src/openclaw/openclaw-sdk.d.ts`) so it does not need `openclaw` as a dev dependency. To check against the real SDK types, copy `src/openclaw/*.mts` next to an installed `openclaw` package and run `tsc --noEmit` there.

Test the package the way users get it:

```bash
npm pack --pack-destination /tmp
openclaw plugins install npm-pack:/tmp/onecli-openclaw-plugin-0.1.0.tgz --force
openclaw plugins inspect onecli --runtime --json
```

## License

Apache-2.0
