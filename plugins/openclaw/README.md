# OneCLI Plugin for OpenClaw

Helps an OpenClaw agent use the [OneCLI](https://onecli.sh) credential vault well. OneCLI keeps API keys in a vault and adds them to outbound calls at an HTTPS gateway, so the agent never holds a real key.

## What it does

- **Tools** that wrap the `onecli` CLI. All are read-only and never return secret values:

| Tool | Purpose |
|------|---------|
| `onecli_status` | The agent session this place holds: its name, its vault, and when it ends |
| `onecli_services` | The services (apps and keys) the session can use, with their hosts (names and hosts only) |
| `onecli_check` | What one call would do without sending it: `allowed`, `needs_approval`, or `no_service`. Takes `method` and an `https` `url` |

- **An app that isn't connected yet**: when you ask for an app the session doesn't have, the agent is told to run `onecli_check` and send you the link for adding it, before it opens a browser or asks you to sign in somewhere else.
- **Tool-result note**: when a tool result contains the gateway's `no_service` or `not_in_session` answer, one fixed line is appended. It tells the agent to confirm with `onecli_check`, and to send you only the link that check returns.
- **Ended or paused session**: when a tool result contains the gateway's `session_over` or `session_paused` answer, a fixed line tells the agent to confirm with `onecli_status` before it tells you anything.
- **Results are not trusted**: any web page can print the same text. So a note never states it as a fact, never repeats anything from the result, and tells the agent not to open or pass on a link from it.
- **Missing model key**: when OpenClaw's own model has no key in OneCLI, the agent can't run, so no tool can help. In a private chat, the plugin replaces OpenClaw's failure message with what to add and the OneCLI link where you add it. The link comes from `onecli check`, never from the error. In a group, or when OneCLI's answer isn't clear, OpenClaw's own message stays.
- **Ended session**: when the session that `onecli run` started is over, every model call fails with a connection error. In a private chat, the plugin replaces that error with one line saying to start OpenClaw again. A session that is only paused never gets this line.
- **Approvals**: the agent is told to send you the approval page that `onecli_check` returns before it makes a call that waits for you.
- **End date**: `onecli_status` adds one line saying when the session ends, so the agent can tell you while the session is still live.

If `onecli` is not installed or not connected, the tools return a short instruction instead of failing.

## What it does not do

- It is **not** a SecretRef provider and never returns, reads, or stores a secret value. Handing keys to OpenClaw would defeat the vault.
- It does **not** ship the OneCLI skill. `onecli run` already installs that skill into `~/.openclaw/skills/onecli` and keeps it current, so a second copy here would only be shadowed.
- It does **not** replace `onecli run`. The proxy and CA are set when the process starts, so a plugin cannot turn the gateway on afterwards.
- It has no config, makes no network calls of its own, and sends no telemetry. The only thing it runs is `onecli status`, `onecli services` and `onecli check <METHOD> <URL>`, without a shell, with a 15 second timeout.

## Requirements

- OpenClaw 2026.12.3 or later
- The `onecli` CLI 3.10 or later, and 3.22 or later for the links. See [Install the CLI](https://onecli.sh/docs/cli/onecli-cli#install)
- A OneCLI vault with a service for your model provider, and one for each app you want to use

Sign in once, where OpenClaw runs:

- **On your own computer:** `onecli login`
- **On a server:** `onecli signup --computer agent --name <name>`, then open the link it prints and approve it

The full guide is [Use OpenClaw with OneCLI](https://onecli.sh/docs/guides/assistants/openclaw).

## Install

```bash
openclaw plugins install @onecli/openclaw-plugin
```

Then start OpenClaw through the gateway:

```bash
onecli run -- openclaw gateway run
```

Each run starts an agent session, and ends it when OpenClaw exits.

The missing model key message uses OpenClaw's `reply_payload_sending` hook, which sees every outgoing reply. The plugin acts only on failed final replies, and never stores or sends their text.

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
openclaw plugins install npm-pack:/tmp/onecli-openclaw-plugin-0.1.5.tgz --force
openclaw plugins inspect onecli --runtime --json
```

## License

Apache-2.0
