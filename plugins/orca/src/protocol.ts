// The contract between the panel and the worker, declared once.
// The panel (src/panel.tsx) asks with plugin.request(name, {}) and the worker
// (worker/main.ts) answers with orca.panels.handle(name, ...).
// Types, plus one table of the reasons a launch is left unchanged. No other code.

/** The plugin's settings, as declared in orca-plugin.json (contributes.settings). */
export interface OneCliSettings {
  /** Start agents through OneCLI. */
  enabled: boolean
  /** Vault to use. Empty: the one `onecli run` picks. */
  vault: string
  /** Pass `--enforce`: the agent can reach nothing but the gateway. */
  enforce: boolean
  /** Agents to leave alone, comma separated. */
  skipAgents: string
  /** Full path to `onecli`. Empty: find it. */
  cliPath: string
}

/** What the worker last read from the `onecli` command. */
export interface OneCliCliStatus {
  found: boolean
  path?: string
  version?: string
  signedIn: boolean
  account?: string
  /**
   * Signed in, and a trial run with the current vault and enforce settings
   * succeeded. False while signed in: OneCLI would not start with these settings.
   */
  ready: boolean
}

/** One agent launch the hook saw. It never holds the command text or the environment. */
export interface OneCliLaunchRecord {
  agent: string
  /** Milliseconds since the epoch. */
  at: number
  action: 'wrap' | 'pass'
  /** Why the launch was left unchanged. Only when `action` is 'pass'. */
  reason?: string
}

/** The answer to `status.get` and `status.refresh`. `last` holds at most 20 launches, newest first. */
export interface OneCliStatus {
  cli: OneCliCliStatus
  settings: OneCliSettings
  last: OneCliLaunchRecord[]
}

/**
 * Each reason the launch decision can give, with a text the panel can show for it.
 * The worker's PassReason type (worker/launch.ts) is checked against these keys.
 */
export const PASS_REASONS = {
  'routing-off': 'Routing is turned off',
  'agent-skipped': 'This agent is on the skip list',
  'cli-not-found': 'The onecli command was not found',
  'not-signed-in': 'This computer is not signed in to OneCLI',
  'not-ready': 'OneCLI could not start with these settings',
  'workspace-unknown': 'Orca did not say which workspace this is',
  'workspace-remote': 'The workspace is not on this computer',
  'platform-unsupported': 'This operating system is not supported yet. Version 1 covers macOS and Linux',
  'already-under-onecli': 'The agent already runs through OneCLI',
  'command-not-plain': 'The launch command is not a single plain command'
} as const

export type OneCliPassReason = keyof typeof PASS_REASONS

/**
 * One more value `reason` can take. The worker gives it for a launch that came
 * before its first reading of onecli was back (the first seconds after Orca or
 * the plugin starts). It is not one of the decisions above, so it is kept apart.
 */
export const STILL_STARTING = 'still-starting'
export const STILL_STARTING_TEXT = 'OneCLI was still being checked when this agent started'

declare module 'orca' {
  interface PluginRequests {
    'status.get': { input: Record<string, never>; output: OneCliStatus }
    'status.refresh': { input: Record<string, never>; output: OneCliStatus }
  }
}
