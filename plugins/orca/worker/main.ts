// The OneCLI worker for Orca.
//
// What it does: when Orca is about to start an agent on this computer, it puts
// `onecli run --` in front of the launch command, so the agent's calls go
// through the OneCLI gateway. That is all. It holds no key, opens no network
// connection of its own and keeps nothing on disk.
//
// What it must never do: stop an agent from starting. The hook below only ever
// answers "go on" (with the command changed or not). It has no deny path, and
// anything that goes wrong inside it ends in "go on, unchanged".
//
//   launch.ts   the decision, a pure function
//   cli.ts      finding onecli and reading its version and sign-in state
//   main.ts     this file: the hook, the cache it reads, commands, status bar

// Types only, written into .orca/types by `orca plugin types`. Nothing is loaded from 'orca/worker' when this runs.
import type { OrcaWorkerApi } from 'orca/worker'

import type { OneCliLaunchRecord, OneCliSettings, OneCliStatus } from '../src/protocol.ts'
import { flagsKey, readCli, type CliOptions, type CliReading } from './cli.ts'
import { decideLaunch, runFlags, type LaunchDecision } from './launch.ts'

type Disposable = { dispose(): void }

/** One row of `workspace.list`, as far as this file reads it. */
export interface WorkspaceRow {
  id: string
  projectId: string | null
  path: string
  hostId: string | null
}

export interface WorkerOptions {
  /** Reads onecli. Tests pass a stand-in. */
  readCli?: (options: CliOptions) => Promise<CliReading>
  platform?: string
  now?: () => number
  /** Milliseconds between background readings. 0: no timer. */
  refreshEveryMs?: number
  /** Longest the hook waits for Orca to list workspaces, in milliseconds. */
  workspaceLookupMs?: number
}

export const STATUS_BAR_ID = 'onecli-status'
export const LAST_LAUNCHES_KEPT = 20
/** The reason for a launch that came before the first reading of onecli. Same word as STILL_STARTING in src/protocol.ts. */
export const STILL_STARTING = 'still-starting'

const REFRESH_EVERY_MS = 60_000
// Orca gives a hook 2 seconds and then starts the agent unchanged. This stays
// well inside that, so the decision is always this plugin's own.
const WORKSPACE_LOOKUP_MS = 1000

export const DEFAULT_SETTINGS: OneCliSettings = {
  enabled: true,
  vault: '',
  enforce: false,
  skipAgents: '',
  cliPath: ''
}

/** Settings as Orca returns them, with anything missing or of the wrong type read as its default. */
export function readSettings(raw: unknown): OneCliSettings {
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const text = (key: 'vault' | 'skipAgents' | 'cliPath'): string =>
    typeof value[key] === 'string' ? (value[key] as string) : DEFAULT_SETTINGS[key]
  const flag = (key: 'enabled' | 'enforce'): boolean =>
    typeof value[key] === 'boolean' ? (value[key] as boolean) : DEFAULT_SETTINGS[key]
  return {
    enabled: flag('enabled'),
    vault: text('vault'),
    enforce: flag('enforce'),
    skipAgents: text('skipAgents'),
    cliPath: text('cliPath')
  }
}

/** The rows of a `workspace.list` answer that are well formed. Anything else is left out. */
export function readWorkspaces(answer: unknown): WorkspaceRow[] {
  const list =
    typeof answer === 'object' && answer !== null ? (answer as { workspaces?: unknown }).workspaces : null
  if (!Array.isArray(list)) return []
  const rows: WorkspaceRow[] = []
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    if (typeof row.id !== 'string' || typeof row.path !== 'string') continue
    if (row.hostId !== null && typeof row.hostId !== 'string') continue
    rows.push({
      id: row.id,
      projectId: typeof row.projectId === 'string' ? row.projectId : null,
      path: row.path,
      hostId: row.hostId
    })
  }
  return rows
}

/**
 * The row for the `workspaceId` of a launch.
 *
 * The hook's `workspaceId` is Orca's own workspace id: `<projectId>::<path>`
 * for a Git worktree, `folder:<id>` for a folder. `workspace.list` gives the
 * same id for most rows, and `identity:<key>` for a worktree that has a
 * host identity. So a row matches by id, or by project and path together.
 * (Orca: spawn-agent-launch-plugin-hook.ts, plugin-host-workspace-list.ts,
 * pluginWorkspaceId in plugin-host-api-workspace-methods.ts.)
 * Two rows that both match and disagree: no answer, so the launch is left alone.
 */
export function findWorkspace(rows: WorkspaceRow[], workspaceId: string): WorkspaceRow | null {
  const byId = rows.filter((row) => row.id === workspaceId)
  const matches = byId.length
    ? byId
    : rows.filter((row) => row.projectId !== null && `${row.projectId}::${row.path}` === workspaceId)
  if (matches.length === 0) return null
  const [first] = matches
  return matches.every((row) => row.hostId === first.hostId && row.path === first.path) ? first : null
}

interface LaunchEvent {
  agent: string
  workspaceId: string | null
  command: string
  env: Record<string, string>
}

function readEvent(event: unknown): LaunchEvent | null {
  if (typeof event !== 'object' || event === null) return null
  const value = event as Record<string, unknown>
  if (typeof value.command !== 'string' || typeof value.agent !== 'string') return null
  const env: Record<string, string> = {}
  if (typeof value.env === 'object' && value.env !== null) {
    for (const [key, item] of Object.entries(value.env)) {
      if (typeof item === 'string') env[key] = item
    }
  }
  return {
    agent: value.agent,
    workspaceId: typeof value.workspaceId === 'string' ? value.workspaceId : null,
    command: value.command,
    env
  }
}

function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      }
    )
  })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Builds the worker on an `orca` object. `activate` calls it; tests call it with stand-ins. */
export function createWorker(orca: OrcaWorkerApi, options: WorkerOptions = {}) {
  const read = options.readCli ?? readCli
  const now = options.now ?? Date.now
  const platform = options.platform ?? process.platform
  const refreshEveryMs = options.refreshEveryMs ?? REFRESH_EVERY_MS
  const workspaceLookupMs = options.workspaceLookupMs ?? WORKSPACE_LOOKUP_MS

  // Everything the hook reads. Filled in the background, never by the hook
  // (except the workspace list, when a launch names a workspace not yet seen).
  let settings: OneCliSettings = { ...DEFAULT_SETTINGS }
  let cli: CliReading | null = null
  let workspaces: WorkspaceRow[] = []
  const last: OneCliLaunchRecord[] = []

  let reading: Promise<void> | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let stopped = false
  const disposables: Disposable[] = []

  const log = (message: string): void => {
    try {
      orca.log(message)
    } catch {
      // Logging must never be the thing that fails.
    }
  }

  // --- background readings -------------------------------------------------

  async function loadSettings(): Promise<void> {
    try {
      settings = readSettings(await orca.settings.get())
    } catch (error) {
      log(`could not read settings, keeping the last ones: ${messageOf(error)}`)
    }
  }

  async function loadWorkspaces(): Promise<WorkspaceRow[] | null> {
    try {
      const rows = readWorkspaces(await orca.host.call('workspace.list', {}))
      workspaces = rows
      return rows
    } catch (error) {
      log(`could not list workspaces: ${messageOf(error)}`)
      return null
    }
  }

  async function loadCli(): Promise<void> {
    try {
      cli = await read({ cliPath: settings.cliPath, previous: cli, runFlags: runFlags(settings) })
    } catch (error) {
      // readCli does not throw. If it ever does, the safe reading is "not found".
      cli = { found: false, signedIn: false }
      log(`could not read onecli: ${messageOf(error)}`)
    }
  }

  /** Reads settings, onecli and the workspace list again. One at a time: a second caller joins the first. */
  function refresh(): Promise<void> {
    reading ??= (async () => {
      try {
        await loadSettings()
        await Promise.all([loadCli(), loadWorkspaces()])
        await showStatusBar()
      } finally {
        reading = null
      }
    })()
    return reading
  }

  /** The trial run succeeded, and it was made with the vault and enforce settings as they are now. */
  function ready(): boolean {
    return cli?.ready === true && cli.readyFor === flagsKey(runFlags(settings))
  }

  // --- what a person sees ---------------------------------------------------

  // Same order as the panel (panelState in src/words.ts): not installed, sign
  // in, not ready, then on or off. The first thing in the way is the one shown.
  function summary(): { text: string; tone: 'success' | 'neutral' | 'warning'; tooltip: string } {
    if (platform !== 'darwin' && platform !== 'linux') {
      return {
        text: 'OneCLI off',
        tone: 'warning',
        tooltip: 'Agents start without OneCLI. This plugin works on macOS and Linux only.'
      }
    }
    if (!cli) {
      return { text: 'OneCLI off', tone: 'neutral', tooltip: 'Checking onecli.' }
    }
    if (!cli.found) {
      return {
        text: 'OneCLI: not installed',
        tone: 'warning',
        tooltip: 'Agents start without OneCLI. The onecli command was not found.'
      }
    }
    if (!cli.signedIn) {
      return {
        text: 'OneCLI: sign in',
        tone: 'warning',
        tooltip: 'Agents start without OneCLI. Run onecli login in a terminal.'
      }
    }
    if (!ready()) {
      return {
        text: 'OneCLI: check settings',
        tone: 'warning',
        tooltip:
          'Agents start without OneCLI. OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.'
      }
    }
    if (!settings.enabled) {
      return { text: 'OneCLI off', tone: 'neutral', tooltip: 'Agents start without OneCLI. Routing is turned off.' }
    }
    return {
      text: 'OneCLI on',
      tone: 'success',
      tooltip: cli.account
        ? `Agents started in a terminal go through OneCLI, signed in as ${cli.account}.`
        : 'Agents started in a terminal go through OneCLI.'
    }
  }

  async function showStatusBar(): Promise<void> {
    if (stopped) return
    try {
      await orca.host.call('statusBar.update', { id: STATUS_BAR_ID, ...summary() })
    } catch {
      // No status bar here (a browser client), or Orca is closing. Nothing to do.
    }
  }

  function status(): OneCliStatus {
    const reading: OneCliStatus['cli'] = {
      found: cli?.found === true,
      signedIn: cli?.signedIn === true,
      ready: cli?.found === true && cli.signedIn === true && ready()
    }
    if (cli?.found) {
      if (cli.path) reading.path = cli.path
      if (cli.version) reading.version = cli.version
      if (cli.signedIn && cli.account) reading.account = cli.account
    }
    return { cli: reading, settings: { ...settings }, last: last.map((record) => ({ ...record })) }
  }

  /** Adds a launch to the list. It takes the agent name and the outcome, and never the command or the environment. */
  function remember(agent: string, action: 'wrap' | 'pass', reason?: string): void {
    const record: OneCliLaunchRecord = { agent: agent.slice(0, 64), at: now(), action }
    if (action === 'pass' && reason) record.reason = reason
    last.unshift(record)
    last.length = Math.min(last.length, LAST_LAUNCHES_KEPT)
  }

  // --- the hook --------------------------------------------------------------

  async function decide(event: LaunchEvent): Promise<LaunchDecision | { action: 'pass'; reason: string }> {
    if (settings.enabled && !cli) return { action: 'pass', reason: STILL_STARTING }
    const facts = {
      event,
      settings,
      cli: cli?.found && cli.path ? { path: cli.path, signedIn: cli.signedIn, ready: ready() } : null,
      platform: platform as 'darwin' | 'linux' | 'win32'
    }
    const known = event.workspaceId ? findWorkspace(workspaces, event.workspaceId) : null
    if (known || !event.workspaceId) return decideLaunch({ ...facts, workspace: known })

    // The workspace is not in the last list (a new one, most likely). Ask Orca
    // only when the answer can change the outcome: that is, when the launch
    // would be wrapped if the workspace turns out to be on this computer.
    const ifLocal = decideLaunch({ ...facts, workspace: { hostId: 'local', path: '/' } })
    if (ifLocal.action !== 'wrap') return ifLocal
    const rows = await within(loadWorkspaces(), workspaceLookupMs)
    return decideLaunch({ ...facts, workspace: rows ? findWorkspace(rows, event.workspaceId) : null })
  }

  disposables.push(
    orca.hooks.on('agent.launch.before', async (event, next) => {
      // Whatever happens in here, the answer is next(...): the launch goes on.
      try {
        const launch = readEvent(event)
        if (launch) {
          const decision = await decide(launch)
          if (decision.action === 'wrap') {
            remember(launch.agent, 'wrap')
            return next({ ...event, command: decision.command })
          }
          remember(launch.agent, 'pass', decision.reason)
        }
      } catch (error) {
        log(`launch left unchanged after an error: ${messageOf(error)}`)
      }
      return next(event)
    })
  )

  // --- panel requests --------------------------------------------------------

  disposables.push(
    orca.panels.handle('status.get', async () => {
      // The first reading takes a few seconds. Answering before it is in would say "not installed".
      if (!cli) await started
      return status()
    }),
    orca.panels.handle('status.refresh', async () => {
      await refresh()
      return status()
    })
  )

  // --- commands ----------------------------------------------------------------

  disposables.push(
    // Orca shows the text a command returns.
    orca.commands.register('onecli.status', async () => {
      await refresh()
      const { text, tooltip } = summary()
      return `${text}. ${tooltip}`
    }),
    orca.commands.register('onecli.toggle', async () => {
      await loadSettings()
      const enabled = !settings.enabled
      await orca.settings.set('enabled', enabled)
      settings = { ...settings, enabled }
      await showStatusBar()
      const { text, tooltip } = summary()
      return `${text}. ${tooltip}`
    })
  )

  // --- settings changed in Orca's Settings or in the panel --------------------

  disposables.push(
    orca.settings.onDidChange(({ key }) => {
      void (async () => {
        const before = settings
        await loadSettings()
        // A new path means a new program to read, and a new vault or enforce
        // setting means a new trial run. Until it is back, launches start
        // unchanged (ready() is false for settings not yet tried).
        const again =
          key === 'cliPath' ||
          key === 'vault' ||
          key === 'enforce' ||
          settings.cliPath !== before.cliPath ||
          flagsKey(runFlags(settings)) !== flagsKey(runFlags(before))
        if (again) {
          await showStatusBar()
          // A reading already under way may have started with the old settings.
          if (reading) await reading.catch(() => {})
          await refresh()
        } else await showStatusBar()
      })().catch((error) => log(`could not apply a settings change: ${messageOf(error)}`))
    })
  )

  // --- start and stop ----------------------------------------------------------

  const started = refresh().catch((error) => log(`first reading failed: ${messageOf(error)}`))
  if (refreshEveryMs > 0) {
    timer = setInterval(() => {
      void refresh().catch((error) => log(`reading failed: ${messageOf(error)}`))
    }, refreshEveryMs)
    // The timer alone must not keep the worker's process alive.
    timer.unref?.()
  }

  return {
    /** Resolves when the first reading is in. */
    started,
    refresh,
    status,
    stop(): void {
      stopped = true
      if (timer) clearInterval(timer)
      timer = null
      for (const disposable of disposables.splice(0)) {
        try {
          disposable.dispose()
        } catch {
          // Already gone.
        }
      }
    }
  }
}

let running: ReturnType<typeof createWorker> | null = null

/**
 * Orca calls this once when the worker starts, with `orca` alone. It returns at
 * once: the first reading runs in the background. `options` is for tests, so
 * that they never reach the real onecli.
 */
export default function activate(orca: OrcaWorkerApi, options: WorkerOptions = {}): void {
  running?.stop()
  running = createWorker(orca, options)
}

export function deactivate(): void {
  running?.stop()
  running = null
}
