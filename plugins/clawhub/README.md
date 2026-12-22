# OneCLI skill for ClawHub

`onecli/` is the skill published at https://clawhub.ai/onecli/skills/onecli, for OpenClaw. It is text only.

It is the skill served at https://api.onecli.sh/v2/skill, with these changes in `SKILL.md`:

- a description that names the apps people search for on ClawHub
- a "With OpenClaw" section
- a "Links for your person" section, because ClawHub shows bare addresses as plain text
- the `metadata.openclaw` block that ClawHub reads, and no `license` line, because ClawHub publishes every skill under MIT-0

It also asks the person before installing the CLI, before saving the memory line, and before using
a third-party MCP bridge (`placeholders.md`), and names no bridge to download. These answer ClawHub's scan of 1.0.1.

When the served skill changes, copy the change here and publish again.

## Publish

Sign in with `npx clawhub login`, as a member of the `onecli` organization on ClawHub. Then, from the repository root:

```bash
npx clawhub skill publish plugins/clawhub/onecli --slug onecli --name OneCLI --owner onecli --dry-run
npx clawhub skill publish plugins/clawhub/onecli --slug onecli --name OneCLI --owner onecli --changelog "What changed"
```

ClawHub picks the next patch version, and shows the release once its security scans pass.
