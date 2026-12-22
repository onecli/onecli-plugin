---
description: Check whether the OneCLI gateway is on and show how to start with it.
allowed-tools: Bash(printenv ONECLI_GATEWAY), Bash(onecli status), Bash(onecli version)
---

# OneCLI setup

The gateway reaches Claude Code through an agent session that
`onecli run -- claude` starts. Never ask the user for a key or a token.

1. Run `printenv ONECLI_GATEWAY`. If it prints `true`, run `onecli status`, tell
   the user which vault the session uses and when it ends, and stop.
2. Run `onecli version`. If the command is missing, send the user to
   https://onecli.sh/docs/quickstart to install it.
3. Tell the user:

> 1. Sign in once: `onecli login`
> 2. Quit this session and start Claude Code with `onecli run -- claude`.
>    Add `--vault <name>` to pick a vault when you have more than one.
