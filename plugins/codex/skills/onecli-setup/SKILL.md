---
name: onecli-setup
description: >-
  Start Codex with the OneCLI Gateway. Use when the user asks to set up
  OneCLI, configure OneCLI, or invokes /onecli-setup.
metadata:
  priority: 7
---

# OneCLI Setup

The gateway reaches Codex through an agent session started by the OneCLI CLI:
`onecli run -- codex`. The plugin holds no key and never asks for one. Never
ask the user for an API key or a token.

## Check This Thread

Run the plugin's check. The plugin root is two directories above this
skill's `SKILL.md`:

```bash
node "<plugin root>/scripts/gateway-check.mjs"
```

If you cannot find the script: the gateway is active when `ONECLI_GATEWAY` is
`true`, or when `HTTPS_PROXY` (either casing) carries `oc_agent_`, or its user
is `onecli` (or `service-<id>`) on a loopback host.

If the gateway is active, run `onecli status` and tell the user which vault
the session uses and when it ends. Stop here.

## Check the CLI

```bash
command -v onecli >/dev/null && onecli version || echo "NO_CLI"
```

If the CLI is missing, tell the user to install it:

```bash
curl -fsSL https://onecli.sh/cli/install | sh
```

## Tell the User How to Start

```text
1. Sign in once: onecli login
2. Quit Codex and start it with: onecli run -- codex
   (add --vault <name> to pick a vault when you have more than one)
```

`onecli run` starts an agent session for that run and ends it when Codex
exits. Codex never holds the session's token or any of the user's keys.

A self-hosted OneCLI server without agent sessions needs an update first.
