# OneCLI Plugin for Herdr

Adds three actions to [Herdr](https://herdr.dev): two that start Claude Code or Codex in a new pane through the [OneCLI](https://onecli.sh) gateway, and one that shows whether OneCLI is ready. OneCLI keeps API keys in a vault and adds them to outbound calls at an HTTPS gateway, so the agent never holds a real key.

## What it does

- **Start Claude Code through OneCLI**: opens a pane to the right of the one you are in, in the folder Herdr has for that pane, and types `/path/to/onecli run -- claude` there. The path is the full path of the `onecli` the plugin just checked, so the `onecli` that passed the checks is the `onecli` that runs. The agent is typed as a bare word, and the new pane's own `PATH` decides which `claude` runs. `onecli run` sets the proxy and the OneCLI certificate, then becomes the agent. Herdr sees the agent as it always does.
- **Start Codex through OneCLI**: the same, with `/path/to/onecli run -- codex`.
- **OneCLI status**: a small window with the state in one line (Ready, Sign in needed, OneCLI is not installed, OneCLI is not ready, or OneCLI did not answer), the one thing to do in that state, and which of the two agents are installed.
- **Checks before it starts anything**: the plugin asks `onecli` whether this computer is signed in and whether a run would start. When the answer is no, it starts nothing and a small window says why, in one line, with the one thing to do.
- **Checks after it types the line**: the plugin looks at which program is in front in the new pane, for about 5 seconds, or up to about 30 while `onecli run` is still getting ready there. It says "Started" only when that program is the agent. Otherwise a small window says the agent is not running and gives the line to type if it has not started. When `onecli run` is still in front after those 30 seconds, the window says the agent is taking a long time to start. An agent that is only slow can get the "is not running" window too, and so can an agent that is started through a wrapper the plugin does not know (for example Node with extra options): the agent is running, so look at the pane first.
- **Never starts an agent without OneCLI on the quiet**: you picked "through OneCLI". When that cannot happen, no agent starts.

## What it does not do

- It does **not** change agents you start yourself. Typing `claude` in a pane starts Claude Code as before. Use the actions, or type `onecli run -- claude`.
- It does **not** cover `herdr agent start`, or the agents Herdr starts again after a restart. Herdr uses the plain agent command for both.
- It does **not** start Herdr itself under `onecli run`, and you should not either: when that first command ends, OneCLI closes its local proxy and every network call in every pane fails.
- It does **not** wrap an agent twice. When Herdr already runs inside OneCLI, the action starts the plain agent and says so.
- It does **not** start other agents. Version 0.1 covers Claude Code and Codex.
- It does **not** find a program that only your shell knows: an alias, a shell function, or a program in a folder that only your shell's own settings add to `PATH`. Start Herdr from the shell where `onecli` and `claude` work.
- It does **not** know when your shell is ready for a command. It waits until the new pane stops changing and types the line with eight spaces in front. A shell start file that asks up to eight one-key questions takes spaces, and the line then runs as it should. A start file that asks more than eight, or that asks for a whole line, takes the typed line as its answer: no agent starts, the window says the agent is not running, and whatever is left of the line may reach your shell.
- It does **not** pick the folder itself for a pane whose folder name has a quote or a backslash in it. Herdr's own new pane folder setting decides there, and by default that is the same folder.
- It does **not** run on Windows. Version 0.1 covers macOS and Linux.
- It does **not** cover agents on another computer. The actions use the `onecli` on the computer Herdr's server runs on.
- It holds no key, makes no network call of its own, and collects nothing. It never reads `~/.onecli` or `~/.config/onecli`. It is one `sh` script. The only programs it runs are `onecli`, in two ways (`onecli whoami --fields email`, to read whether this computer is signed in, and `onecli run --dry-run`, which checks your settings and starts nothing), and `herdr`, to open the pane, type the command, look at the new pane and show the window. It keeps one small file for each Herdr session, `message-pane.` and a number made from that session's socket path, in the state folder Herdr gives the plugin: the id of the message pane it last opened in that session, so it can close that pane before it opens the next. The answer of `onecli whoami` passes through a private temporary folder that is removed before the action ends, unless the action is killed outright.

## Requirements

- Herdr 0.7.5 or later, on macOS or Linux
- The `onecli` CLI 3.x, installed on the computer Herdr runs on. See [Install the CLI](https://onecli.sh/docs/cli/onecli-cli#install)
- A [OneCLI](https://app.onecli.sh) account with at least one connected service
- Claude Code, Codex, or both

Sign in once, on the computer Herdr runs on:

```bash
onecli login
```

## Install

```bash
herdr plugin install onecli/onecli-plugin/plugins/herdr
```

Herdr shows where the plugin comes from and the commands it runs, and asks before it installs. There is no build step.

Then run an action:

```bash
herdr plugin action invoke onecli.status
herdr plugin action invoke onecli.claude
herdr plugin action invoke onecli.codex
```

## Bind a key

Add this to your Herdr config, once for each action you want on a key:

```toml
[[keys.command]]
key = "prefix+o"
type = "plugin_action"
command = "onecli.claude"
description = "start Claude Code through OneCLI"
```

The three commands are `onecli.claude`, `onecli.codex` and `onecli.status`.

## What you will see

| When | The window says | What starts |
|------|-----------------|-------------|
| `onecli` is not on this computer | OneCLI is not installed, with the address to install it from | Nothing |
| This computer is not signed in | Sign in needed. Run `onecli login` in a terminal, then try again | Nothing |
| `onecli` gave no clear answer, or none in 10 seconds | OneCLI did not answer. Check your connection, then try again | Nothing |
| Signed in, but a run would not start | OneCLI is not ready, with the command that shows why | Nothing |
| The agent is not on this computer | Claude Code (or Codex) is not installed | Nothing |
| Herdr already runs inside OneCLI | The agent already runs through OneCLI | The plain agent |
| All is well | No window | `/path/to/onecli run -- claude` or `/path/to/onecli run -- codex` in a new pane |
| The line was typed and the agent is not the program in front in the new pane | Claude Code (or Codex) is not running. Look at the new pane. If it has not started there, type the line the window gives | Whatever the new pane shows. A slow agent may still start there |
| The line was typed and `onecli run` is still in front in the new pane after about 30 seconds | Claude Code (or Codex) is taking a long time to start. Look at the new pane. If it does not start there, type the line the window gives | `onecli run`, still getting ready in the new pane |

The window closes when you press Enter. While one window is open, the next message is a notification if you turned Herdr's notifications on. If you did not, it is a pane split from the pane you are in, in that pane's folder. Your pane keeps the focus, and there is one such pane at most for each Herdr session: the plugin closes the last one before it opens the next. The same lines are in `herdr plugin log list --plugin onecli`.

The plugin looks for `onecli`, `claude` and `codex` on the `PATH` Herdr's server has, then in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. It always types the full path of the `onecli` it found, with eight spaces in front, and the agent as a bare word. A shell set to keep lines that start with a space out of its history will not remember the line.

## Development

The plugin is `herdr-plugin.toml` and `onecli.sh`, plain POSIX `sh`. From the root of this repository:

```bash
node --test plugins/herdr/tests/onecli.test.mjs   # the script against a fake onecli and a fake herdr, under /bin/sh and dash
herdr plugin link plugins/herdr                   # try a local copy
herdr plugin action list --plugin onecli
herdr plugin unlink onecli
```

`npm run test` at the root of this repository runs the first line too. The tests never run the real `onecli`, the real `herdr` or a real agent.

Four settings exist for the tests. The script reads them from the environment of Herdr's server, so they also work in a normal install: `ONECLI_HERDR_FOLDERS` (folders to look in after `PATH`), `ONECLI_HERDR_PLACEMENT` (how the message window opens), `ONECLI_HERDR_TIMEOUT` (seconds one `onecli` call may take) and `ONECLI_HERDR_STEP` (seconds between two looks at the new pane).

## License

Apache-2.0
