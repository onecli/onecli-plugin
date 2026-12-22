# OneCLI for Claude Code

OneCLI lets Claude Code call APIs without holding their keys. Your keys stay in a OneCLI vault. The OneCLI gateway checks the vault's permissions and rules, adds the credential to each call, and logs it.

## Start

1. Install the `onecli` CLI. See the [quickstart](https://onecli.sh/docs/quickstart).
2. Sign in once with `onecli login`.
3. Start Claude Code with `onecli run -- claude`. Add `--vault <name>` to pick a vault.

Then ask Claude for what you need, such as "check my GitHub pull requests".

## What this plugin contains

This plugin is text only. It has no hooks, no scripts and no dependencies, and it sends nothing on its own.

- `skills/gateway`: how Claude calls APIs through the gateway, and what to do when a call is refused
- `skills/providers`: common services and their endpoints
- `/onecli:setup`: checks the gateway and shows how to start
- `/onecli:status`: shows the agent session and its services
- `agents/integration-architect`: helps plan work across several APIs

## Where your calls go

When you start Claude Code with `onecli run`, its HTTPS calls go through the OneCLI gateway, on OneCLI Cloud or on the server you host. The gateway does not stop a call that your vault's permissions allow. Without `onecli run`, the plugin changes nothing about where calls go.

## License

Apache-2.0
