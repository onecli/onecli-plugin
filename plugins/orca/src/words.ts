// Everything the panel says, and the logic that picks it. No I/O and no import
// from `orca`, so it runs in plain Node (tests/panel/words.test.mjs).
//
// Only erasable TypeScript here: Node strips the types to run the tests, and
// Orca does the same when it loads the panel.
import type { OneCliLaunchRecord, OneCliPassReason, OneCliStatus } from './protocol'

/** Where a person installs the `onecli` command (the page the other OneCLI plugins link to). */
export const INSTALL_URL = 'https://onecli.sh/docs/cli/onecli-cli#install'
/** The OneCLI dashboard: vaults, connected apps and agent sessions. */
export const DASHBOARD_URL = 'https://app.onecli.sh'
/** The command that signs this computer in. */
export const LOGIN_COMMAND = 'onecli login'

export type PanelStateKind = 'not-installed' | 'sign-in' | 'not-ready' | 'off' | 'on'

export type PanelAction =
  | { kind: 'link'; label: string; url: string }
  | { kind: 'command'; label: string; command: string }
  | { kind: 'check'; label: string }
  | { kind: 'switch'; label: string; checked: boolean; link?: { label: string; url: string } }

export type PanelState = {
  kind: PanelStateKind
  /** The state in a few words. */
  title: string
  /** One sentence under it. */
  detail: string
  tone: 'success' | 'neutral' | 'warning'
  /** The one thing to do in this state. */
  action: PanelAction
}

const SWITCH_LABEL = 'Start agents through OneCLI'

/** Said wherever OneCLI is signed in but would not start with the plugin's settings. */
export const NOT_READY_WORDS =
  'OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.'

/**
 * The state the panel shows. The first thing that stops agents from going
 * through OneCLI wins: no `onecli` command, then no sign-in, then settings
 * OneCLI cannot start with, then the switch. The status bar item uses the
 * same order (summary in worker/main.ts).
 */
export function panelState(status: OneCliStatus): PanelState {
  if (!status.cli.found) {
    return {
      kind: 'not-installed',
      title: 'OneCLI not installed',
      detail: status.settings.cliPath.trim()
        ? 'No onecli command was found at the path in this plugin\u2019s settings. Agents start as usual.'
        : 'Agents start as usual until OneCLI is installed on this computer.',
      tone: 'warning',
      action: { kind: 'link', label: 'Install OneCLI', url: INSTALL_URL }
    }
  }
  if (!status.cli.signedIn) {
    return {
      kind: 'sign-in',
      title: 'Sign in needed',
      detail: 'Agents start as usual until this computer is signed in to OneCLI.',
      tone: 'warning',
      action: {
        kind: 'command',
        label: 'Run this in a terminal, then press Check again',
        command: LOGIN_COMMAND
      }
    }
  }
  // Only a clear `false` counts: a worker from before this field says nothing.
  if (status.cli.ready === false) {
    return {
      kind: 'not-ready',
      title: 'OneCLI is not ready',
      detail: NOT_READY_WORDS,
      tone: 'warning',
      action: { kind: 'check', label: 'Check again' }
    }
  }
  if (!status.settings.enabled) {
    return {
      kind: 'off',
      title: 'Off',
      detail: 'Agents start without OneCLI.',
      tone: 'neutral',
      action: { kind: 'switch', label: SWITCH_LABEL, checked: false }
    }
  }
  return {
    kind: 'on',
    title: 'On',
    detail: status.cli.account
      ? `Agents started in a terminal go through OneCLI, signed in as ${status.cli.account}. Chat agents do not.`
      : 'Agents started in a terminal go through OneCLI. Chat agents do not.',
    tone: 'success',
    action: {
      kind: 'switch',
      label: SWITCH_LABEL,
      checked: true,
      link: { label: 'Open the OneCLI dashboard', url: DASHBOARD_URL }
    }
  }
}

/** Why a launch was left unchanged, in plain words. One line per reason the worker can give. */
export const REASON_WORDS: Record<OneCliPassReason, string> = {
  'routing-off': 'Routing was turned off',
  'agent-skipped': 'This agent is on your list of agents to leave alone',
  'cli-not-found': 'OneCLI is not installed on this computer',
  'not-signed-in': 'OneCLI is not signed in on this computer',
  // The sentence ends with its own full stop in launchLine.
  'not-ready': NOT_READY_WORDS.slice(0, -1),
  'workspace-unknown': 'Orca could not tell where this agent runs',
  'workspace-remote': 'This agent runs on another computer',
  'platform-unsupported': 'This plugin works on macOS and Linux only',
  'already-under-onecli': 'It was already running through OneCLI',
  'command-not-plain': 'Its start command could not be changed safely'
}

/**
 * A launch that came before the worker's first reading of OneCLI (STILL_STARTING in ./protocol).
 * Spelled out here because this module imports nothing at run time.
 */
export const STILL_STARTING_REASON = 'still-starting'
export const STILL_STARTING_WORDS = 'OneCLI was still being checked when it started'

/** For a reason this panel does not know (a newer worker). */
export const UNKNOWN_REASON_WORDS = 'It was left unchanged'

export function reasonWords(reason: string | undefined): string {
  if (reason === STILL_STARTING_REASON) {
    return STILL_STARTING_WORDS
  }
  return reason !== undefined && Object.hasOwn(REASON_WORDS, reason)
    ? REASON_WORDS[reason as OneCliPassReason]
    : UNKNOWN_REASON_WORDS
}

// Names as their owners write them. Any other agent shows under the id Orca gives it.
const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor'
}

export function agentName(agent: string): string {
  const id = agent.trim()
  if (!id) {
    return 'Agent'
  }
  return Object.hasOwn(AGENT_NAMES, id) ? AGENT_NAMES[id] : id
}

export type LaunchLine = {
  agent: string
  at: number
  /** True when the agent runs through OneCLI. */
  through: boolean
  text: string
}

/** One row of the launch list. */
export function launchLine(record: OneCliLaunchRecord): LaunchLine {
  const agent = agentName(record.agent)
  if (record.action === 'wrap') {
    return { agent, at: record.at, through: true, text: 'Went through OneCLI' }
  }
  // Left unchanged because OneCLI was already there: for the person, it went through.
  if (record.reason === 'already-under-onecli') {
    return { agent, at: record.at, through: true, text: 'Went through OneCLI. ' + reasonWords(record.reason) + '.' }
  }
  return {
    agent,
    at: record.at,
    through: false,
    text: 'Did not go through OneCLI. ' + reasonWords(record.reason) + '.'
  }
}

/** The fixed words of the panel that belong to no state. */
export const WORDS = {
  loading: 'Checking OneCLI',
  checkAgain: 'Check again',
  readFailedTitle: 'Could not read the OneCLI status',
  readFailedDetail: 'The plugin did not answer. Agents start as usual.',
  tryAgain: 'Try again',
  saveFailed: 'The switch could not be saved. Try again, or change it in this plugin\u2019s settings.',
  launchesTitle: 'Last launches',
  launchesEmpty: 'No agent has started in a terminal since Orca opened. Start one and it shows up here.'
} as const
