# OneCLI Plugin for Orca

Starts the agents Orca launches in a terminal on this computer through the [OneCLI](https://onecli.sh) gateway, by changing the launch command from `claude ...` to `onecli run -- claude ...`. OneCLI keeps API keys in a vault and adds them to outbound calls at an HTTPS gateway, so the agent never holds a real key.

## What it does

- **Launch command**: when Orca is about to start an agent, the plugin puts `onecli run --` in front of the command. `onecli run` sets the proxy and the OneCLI certificate, then becomes the agent. Nothing else about the launch changes.
- **Never blocks a launch**: when the plugin cannot do this safely, the agent starts exactly as Orca planned it, and the panel says why.
- **Panel**: one look tells you whether agents go through OneCLI. It shows the state (On, Off, OneCLI is not ready, Sign in needed, or OneCLI not installed), the one thing to do in that state, and the last 20 launches with whether each went through OneCLI.
- **Status bar**: `OneCLI on`, `OneCLI off`, `OneCLI: check settings`, `OneCLI: sign in` or `OneCLI: not installed`. It names the same state as the panel.
- **Checks before it changes anything**: the plugin asks `onecli` whether a run with your vault and enforce settings would start. Until the answer is yes, agents start unchanged and the panel says "OneCLI is not ready".
- **Commands**: `OneCLI: show status` and `OneCLI: turn routing on or off`.

## What it does not do

- It does **not** cover agents opened in Orca's Chat view. Only agents started in a terminal go through OneCLI.
- It does **not** change Pi and OMP drafts, or a command with settings or shell operators in front, such as `FOO=1 claude` or `cd dir && claude`. Those start unchanged.
- It does **not** use a `claude` that is a shell alias or a shell function. The program on your `PATH` runs in its place.
- It does **not** see a sign-in made only with `ONECLI_AUTH_KEY`. A computer signed in that way reads as not signed in, and agents start unchanged.
- It does **not** cover agents on another computer. A workspace on an SSH host, a paired machine or inside WSL starts its agent unchanged, because the `onecli` on this computer is not there.
- It does **not** run on Windows. Version 1 covers macOS and Linux.
- It does **not** change sessions Orca restores. Orca does not pass a restored session through plugins, so an agent restored after a restart runs as it did before. Start a new agent to go through OneCLI.
- It does **not** change agents you start yourself in a terminal. Start those with `onecli run -- <agent>`.
- It does **not** wrap an agent twice. A launch that already runs under `onecli run` is left alone.
- It holds no key, makes no network call of its own, and collects nothing. It never reads `~/.onecli` or `~/.config/onecli`. The only program it runs is `onecli`, without a shell and with a time limit, in three ways: `onecli version` and `onecli whoami --fields email`, to read whether it is installed and whether this computer is signed in, and `onecli run --dry-run`, which checks your vault and enforce settings and starts nothing. The launch list lives in memory only, holds the agent name, the time and the outcome, and never the command text or the environment.

## Requirements

- Orca 1.4.248 or later, on macOS or Linux
- The `onecli` CLI 3.x, installed on the computer Orca runs on. See [Install the CLI](https://onecli.sh/docs/cli/onecli-cli#install)
- A [OneCLI](https://app.onecli.sh) account with at least one connected service

Sign in once, on the computer Orca runs on:

```bash
onecli login
```

## Install

The plugin is in Orca's plugin directory. Open [its page](https://orca.dev/plugins/onecli/onecli-plugin) and choose **Open in Orca**, or install it from a terminal:

```bash
orca plugin install onecli.onecli --catalog community
```

Orca shows what the plugin is allowed to do and prints the command that approves it. Nothing is installed before that.

`orca plugin install onecli/onecli-plugin` does not work: this repo holds several plugins, and the Orca one is in `plugins/orca`.

Then start a new agent in a terminal. The panel shows it under **Last launches** as "Went through OneCLI".

## Settings

Under the plugin in Orca's Settings:

| Setting | Default | Meaning |
|---------|---------|---------|
| `enabled` | on | Start agents through OneCLI. The switch in the panel changes the same setting |
| `vault` | empty | The vault to use. Empty: the one `onecli run` picks |
| `enforce` | off | Pass `--enforce` to `onecli run`, so the agent can reach nothing but the gateway |
| `skipAgents` | empty | Agents to leave alone, by the name Orca gives them, comma separated. Example: `codex, gemini` |
| `cliPath` | empty | Full path to `onecli`. Empty: the plugin finds it |

## Development

The plugin ships its TypeScript source and has no build step. From `plugins/orca/`:

```bash
orca plugin validate .   # the manifest checks Orca's directory runs
orca plugin check .      # draws the panel in every state in src/panel.check.ts, with no Orca window
orca plugin test .       # tests/panel/panel.test.tsx: the panel, pressed and switched as a person would
node --test tests/worker/*.test.mjs tests/panel/words.test.mjs   # the launch decision, the worker, and the panel's wording, Node 22.18 or later
```

`npm run test` at the root of this repository runs the last line too.

Everything the panel says is in `src/words.ts`. The tests never run the real `onecli`: the panel tests answer for the worker themselves, and the worker tests use a fake `onecli` on a temporary `PATH`.

To try a local copy, open **Settings → Plugins → Development folders…** in Orca and add `plugins/orca`.

## License

Apache-2.0
