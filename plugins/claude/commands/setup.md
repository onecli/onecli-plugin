---
description: Start Claude Code with the OneCLI gateway. Checks the session and gives the one command to run.
---

# OneCLI Setup

The gateway reaches Claude Code through an agent session started by the
OneCLI CLI: `onecli run -- claude`. The plugin holds no key and never asks for
one. Never ask the user for an API key or a token.

## Steps

### 1. Check this session

```bash
case "$ONECLI_GATEWAY|${HTTPS_PROXY:-$https_proxy}" in
  true\|*|*oc_agent_*) echo "GATEWAY: active" ;;
  *) echo "GATEWAY: not active" ;;
esac
```

If the gateway is active, run `onecli status` and tell the user which vault
the session uses and when it ends. Stop here.

### 2. Check the CLI

```bash
command -v onecli >/dev/null && onecli version || echo "NO_CLI"
```

If the CLI is missing, tell the user to install it:

```bash
curl -fsSL https://onecli.sh/cli/install | sh
```

### 3. Tell the user how to start

Tell the user, word for word:

> 1. Sign in once: `onecli login`
> 2. Quit this session and start Claude Code with: `onecli run -- claude`
>    (add `--vault <name>` to pick a vault when you have more than one)
>
> `onecli run` starts an agent session for that run and ends it when Claude
> Code exits. Claude Code never holds the session's token or any of your keys.

A self-hosted OneCLI server without agent sessions needs an update first.
