// The launch decision. One pure function, no I/O, no clock, no globals: the
// worker (main.ts) gathers the facts and this file only decides.
//
// The one rule above all others: never stop an agent from starting. Every
// path here ends in "wrap" or "pass". There is no deny, and when anything is
// unclear the answer is pass (the agent starts exactly as Orca planned it).

import type { OneCliPassReason } from '../src/protocol.ts'

/** Why a launch was left unchanged. The panel shows the text from PASS_REASONS in src/protocol.ts. */
export const PASS_REASON_IDS = [
  'routing-off',
  'agent-skipped',
  'platform-unsupported',
  'cli-not-found',
  'not-signed-in',
  'not-ready',
  'already-under-onecli',
  'workspace-unknown',
  'workspace-remote',
  'command-not-plain'
] as const

export type PassReason = (typeof PASS_REASON_IDS)[number]

// Compile-time check that this list and the table in src/protocol.ts name the
// same reasons, in both directions.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const reasonsMatchProtocol: Same<PassReason, OneCliPassReason> = true
void reasonsMatchProtocol

export interface LaunchInput {
  event: { agent: string; workspaceId: string | null; command: string; env: Record<string, string> }
  settings: { enabled: boolean; vault: string; enforce: boolean; skipAgents: string }
  /**
   * null: onecli was not found.
   * `ready`: a trial `onecli run --dry-run` with the flags of `settings` succeeded (see cli.ts).
   */
  cli: { path: string; signedIn: boolean; ready: boolean } | null
  /** null: the workspace was not found. */
  workspace: { hostId: string | null; path: string } | null
  platform: 'darwin' | 'linux' | 'win32'
}

export type LaunchDecision =
  | { action: 'wrap'; command: string }
  | { action: 'pass'; reason: PassReason }

/** Orca refuses a command longer than this (TERMINAL_INPUT_MAX_BYTES in Orca's source). */
const COMMAND_MAX_BYTES = 16 * 1024 * 1024

const pass = (reason: PassReason): LaunchDecision => ({ action: 'pass', reason })

export function decideLaunch(input: LaunchInput): LaunchDecision {
  try {
    return decide(input)
  } catch {
    // Unreachable as far as the tests can tell. Kept so that a bug here can
    // never become an agent that does not start.
    return pass('command-not-plain')
  }
}

function decide(input: LaunchInput): LaunchDecision {
  const { event, settings, cli, workspace, platform } = input
  const command = typeof event?.command === 'string' ? event.command : ''

  if (settings?.enabled !== true) return pass('routing-off')
  if (skipList(settings.skipAgents).includes(String(event.agent ?? '').trim().toLowerCase())) {
    return pass('agent-skipped')
  }
  // Version 1 writes a POSIX command line. PowerShell and cmd.exe quote differently.
  if (platform !== 'darwin' && platform !== 'linux') return pass('platform-unsupported')

  if (alreadyUnderOneCli(event.env ?? {})) return pass('already-under-onecli')
  const line = readCommandLine(command)
  if (line.plain && isOneCliProgram(line.program)) return pass('already-under-onecli')

  if (!cli || !usablePath(cli.path)) return pass('cli-not-found')
  if (cli.signedIn !== true) return pass('not-signed-in')
  // Signed in, yet a run with these settings would not start (a vault that
  // does not exist, most often). Wrapping would put that error in the agent's
  // terminal in place of the agent.
  if (cli.ready !== true) return pass('not-ready')

  // The worker runs on the desktop. An agent on an SSH host or inside WSL
  // cannot run a program by its desktop path, so those launches are left alone.
  if (event.workspaceId == null || !workspace) return pass('workspace-unknown')
  if (!isThisComputer(workspace)) return pass('workspace-remote')

  if (!line.plain) return pass('command-not-plain')

  const flags = runFlags(settings)
  if (flags.some(hasControlCharacter)) return pass('command-not-plain')
  // The flag names are fixed words. Only the path and the vault name need quoting.
  const words = [quoteWord(cli.path), 'run']
  for (const flag of flags) words.push(flag === '--vault' || flag === '--enforce' ? flag : quoteWord(flag))
  words.push('--')
  const wrapped = `${words.join(' ')} ${line.text}`
  if (byteLength(wrapped) > COMMAND_MAX_BYTES) return pass('command-not-plain')
  return { action: 'wrap', command: wrapped }
}

/**
 * The flags `onecli run` gets for these settings, as separate arguments, not
 * yet quoted. The wrap and the trial run in cli.ts both use this one list, so
 * what was tried is what is typed.
 */
export function runFlags(settings: { vault?: unknown; enforce?: unknown }): string[] {
  const flags: string[] = []
  const vault = typeof settings?.vault === 'string' ? settings.vault.trim() : ''
  if (vault) flags.push('--vault', vault)
  if (settings?.enforce === true) flags.push('--enforce')
  return flags
}

function skipList(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
}

function usablePath(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith('/') && !hasControlCharacter(path)
}

function hasControlCharacter(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(value)
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

// ---------------------------------------------------------------------------
// Is the workspace on this computer?
// The rule is Orca's own (docs/reference/plugin-authoring.md): rewrite only
// when hostId is `local` or null and the path is not a WSL path.
// ---------------------------------------------------------------------------

const WSL_PATH_PREFIXES = ['\\\\wsl.localhost\\', '\\\\wsl$\\', '//wsl.localhost/']

function isThisComputer(workspace: { hostId: string | null; path: string }): boolean {
  if (workspace.hostId !== null && workspace.hostId !== 'local') return false
  if (typeof workspace.path !== 'string') return false
  const path = workspace.path.toLowerCase()
  return !WSL_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))
}

// ---------------------------------------------------------------------------
// Does the agent already run under OneCLI?
// `gatewayActive` below is the same rule as `gatewayActive` in
// src/shared/runtime.mts of this repository (the Claude Code and Codex hooks
// use it). Orca installs only plugins/orca/, so the rule cannot be imported
// and is written out again here. tests/worker/launch.test.mjs runs both
// against the same cases. Change one, change the other.
// ---------------------------------------------------------------------------

function isLoopback(hostname: string): boolean {
  if (hostname === 'localhost') return true
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return hostname.startsWith('127.')
  return hostname === '[::1]' || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname)
}

const SERVICE_PROXY_USER = /^service-[A-Za-z0-9_-]{1,128}$/

function isGatewayProxy(value: string | undefined): boolean {
  if (!value) return false
  let url: URL, user: string, password: string
  try {
    url = new URL(value)
    user = decodeURIComponent(url.username)
    password = decodeURIComponent(url.password)
  } catch {
    return false
  }
  if ((user === 'onecli' || SERVICE_PROXY_USER.test(user)) && isLoopback(url.hostname)) {
    return true
  }
  return user.startsWith('oc_agent_') || password.startsWith('oc_agent_')
}

export function gatewayActive(env: Record<string, string | undefined>): boolean {
  return (
    env.ONECLI_GATEWAY === 'true' ||
    isGatewayProxy(env.HTTPS_PROXY) ||
    isGatewayProxy(env.https_proxy)
  )
}

// `onecli run` also sets ONECLI_RUN_SESSION for the agent it starts.
// Orca hands the hook an empty `env` (it never shows the agent's own
// environment), so this only sees what a plugin earlier in the chain added.
function alreadyUnderOneCli(env: Record<string, string | undefined>): boolean {
  const session = env.ONECLI_RUN_SESSION
  return (typeof session === 'string' && session !== '') || gatewayActive(env)
}

function isOneCliProgram(program: string): boolean {
  const name = program.split('/').pop() ?? ''
  return name === 'onecli'
}

// ---------------------------------------------------------------------------
// Is the command one plain command line?
//
// Orca types `command` into the terminal's shell. On macOS and Linux it is
// written so that sh, bash, zsh, dash and fish all read it the same way, and
// most of the time it is a program and its arguments: `claude`,
// `codex -c disable_paste_burst=true 'fix the test'`, `kiro-cli chat --tui`.
// Putting `/path/to/onecli run -- ` in front of such a line keeps every word
// after it meaning what it meant.
//
// That is not true of everything Orca (or a person's own command setting) can
// send: `cd 'dir' && claude`, `FOO=1 claude`, `env -u FOO claude`,
// `pi; command test -n "$fish_pid" && ...`. Those lines pass unchanged.
// ---------------------------------------------------------------------------

type CommandLine = { plain: true; text: string; program: string } | { plain: false }

const NOT_PLAIN: CommandLine = { plain: false }

// A first word the shell itself would act on, or that starts another program
// with its own environment or its own reading of the rest of the line.
// `onecli run -- cd` would look for a program called cd.
const NOT_A_PROGRAM = new Set([
  '.', '!', '[', '[[', '{', '}', 'alias', 'begin', 'builtin', 'case', 'cd', 'command', 'coproc',
  'declare', 'do', 'doas', 'done', 'elif', 'else', 'end', 'env', 'esac', 'eval', 'exec', 'exit',
  'export', 'fi', 'for', 'function', 'if', 'in', 'local', 'nice', 'noglob', 'nohup', 'popd',
  'pushd', 'read', 'readonly', 'select', 'set', 'setenv', 'source', 'su', 'sudo', 'then', 'time',
  'trap', 'typeset', 'unalias', 'unset', 'until', 'wait', 'while'
])

/** Reads `command` the way a POSIX shell would split it, far enough to say whether it is one plain command. */
export function readCommandLine(command: string): CommandLine {
  if (typeof command !== 'string') return NOT_PLAIN
  const text = command.trim()
  if (!text) return NOT_PLAIN

  let quote: "'" | '"' | null = null
  let firstWordEnd = -1
  let wordStart = true
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (quote === '"') {
      if (ch === '"') quote = null
      // Inside double quotes the shell still runs `...` and $(...).
      else if (ch === '`') return NOT_PLAIN
      else if (ch === '$' && text[i + 1] === '(') return NOT_PLAIN
      else if (ch === '\\') {
        if (i + 1 >= text.length) return NOT_PLAIN
        i++
      }
      continue
    }
    // Outside quotes.
    if (ch === ' ' || ch === '\t') {
      if (firstWordEnd === -1) firstWordEnd = i
      wordStart = true
      continue
    }
    // A raw line break or any other control character ends or edits the line.
    if (ch < ' ' || ch === '\u007f') return NOT_PLAIN
    // Operators, redirections, subshells, substitutions.
    if (';&|<>()`'.includes(ch)) return NOT_PLAIN
    // A comment would swallow the rest of the line.
    if (ch === '#' && wordStart) return NOT_PLAIN
    wordStart = false
    if (ch === '\\') {
      // A trailing backslash, or one before a line break, continues the line.
      if (i + 1 >= text.length || text[i + 1] === '\n' || text[i + 1] === '\r') return NOT_PLAIN
      i++
    } else if (ch === "'" || ch === '"') {
      quote = ch
    }
  }
  if (quote !== null) return NOT_PLAIN

  const firstWord = firstWordEnd === -1 ? text : text.slice(0, firstWordEnd)
  // `NAME=value program`: an assignment, not a program.
  if (/^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(firstWord)) return NOT_PLAIN
  // The program must be spelled out: no quotes, variables, patterns or escapes
  // that would make it something this function cannot name.
  if (!/^~?[A-Za-z0-9_@%+:.,/-]+$/.test(firstWord) || firstWord.startsWith('-')) return NOT_PLAIN
  if (NOT_A_PROGRAM.has(firstWord)) return NOT_PLAIN
  return { plain: true, text, program: firstWord }
}

// ---------------------------------------------------------------------------
// Quoting, for the two words this plugin adds (the onecli path and the vault).
// Same form Orca uses for its own words (quotePortableUnixArg in Orca's
// tui-agent-startup-shell.ts): single quotes, with ' and \ each in a
// double-quoted piece, because fish reads \ and ' inside single quotes
// differently from sh. sh, bash, zsh, dash and fish all read the result the
// same way.
// ---------------------------------------------------------------------------

export function quoteWord(value: string): string {
  if (/^[A-Za-z0-9_@%+:.,/-]+$/.test(value) && !value.startsWith('-')) return value
  if (!value) return "''"
  const parts: string[] = []
  let literal = ''
  const flush = (): void => {
    if (literal) {
      parts.push(`'${literal}'`)
      literal = ''
    }
  }
  for (const ch of value) {
    if (ch === "'") {
      flush()
      parts.push(`"'"`)
    } else if (ch === '\\') {
      flush()
      parts.push('"\\\\"')
    } else {
      literal += ch
    }
  }
  flush()
  return parts.join('')
}
