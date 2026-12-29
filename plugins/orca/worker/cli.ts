// Finds the `onecli` command and reads three things from it: its version,
// whether this computer is signed in, and whether a run with the plugin's
// settings would start. Every call has a time limit.
//
// Nothing here runs inside the launch hook. The worker (main.ts) calls
// readCli in the background and the hook reads the last answer.
//
// What this file runs, and nothing else:
//   onecli version
//   onecli whoami --fields email
//   onecli run --dry-run [--vault <name>] [--enforce] -- <the onecli path>
// The third is a trial: with --dry-run, onecli checks the sign-in and the
// vault, prints what it would do and stops. It starts no program and no
// session, and writes no file. It runs only when the second says "signed in".
// Nothing here signs in or changes anything, and nothing opens the folders
// where onecli keeps its keys.

import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** What was last read from the `onecli` command. */
export interface CliReading {
  found: boolean
  /** Full path of the command. Only when found. */
  path?: string
  version?: string
  signedIn: boolean
  /** The email of the signed-in account, when onecli gives one. */
  account?: string
  /** How many readings in a row kept an earlier sign-in answer because onecli gave no clear one. */
  unclear?: number
  /** The trial run succeeded with the flags in `readyFor`. Missing reads as false. */
  ready?: boolean
  /** The flags the trial run was made with, as one text (see flagsKey). */
  readyFor?: string
  /** How many readings in a row kept an earlier `ready` because the trial gave no clear answer. */
  readyUnclear?: number
}

export interface CliOptions {
  /** The `cliPath` setting. Empty: look on PATH, then in the usual folders. */
  cliPath?: string
  /** Defaults to the worker's own environment. */
  env?: Record<string, string | undefined>
  /** Folders to try after PATH. Defaults to usualFolders(home). */
  folders?: string[]
  /** Time limit for each onecli call, in milliseconds. */
  timeoutMs?: number
  /** The reading before this one. Kept when onecli gives no clear answer about the sign-in. */
  previous?: CliReading | null
  /**
   * The flags a launch would give `onecli run` (runFlags in launch.ts), each
   * its own argument. Missing: no trial run, and the reading is not ready.
   */
  runFlags?: string[]
}

/** One text for a list of flags, to tell whether a trial run was made with the same ones. */
export function flagsKey(flags: string[]): string {
  return JSON.stringify(flags)
}

export const CLI_TIMEOUT_MS = 5000
const OUTPUT_MAX_BYTES = 64 * 1024

/**
 * Where onecli usually is when it is not on PATH. A desktop app on macOS often
 * starts with a short PATH that leaves out the folder the installer uses.
 */
export function usualFolders(home: string | undefined): string[] {
  const folders = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  if (home && isAbsolute(home)) {
    folders.unshift(join(home, '.local', 'bin'))
    folders.push(join(home, 'bin'))
  }
  return folders
}

function isProgram(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function expandHome(path: string, home: string | undefined): string {
  if (home && (path === '~' || path.startsWith('~/'))) return join(home, path.slice(1))
  return path
}

/**
 * The full path of onecli, or null.
 * With `cliPath` set, only that path is tried: a person who names a path
 * should not have another copy picked for them without being told.
 */
export function findCli(options: CliOptions = {}): string | null {
  const env = options.env ?? process.env
  const home = env.HOME
  const setting = (options.cliPath ?? '').trim()
  if (setting) {
    const path = expandHome(setting, home)
    return isAbsolute(path) && isProgram(path) ? path : null
  }
  const fromPath = (env.PATH ?? '').split(':').filter((folder) => isAbsolute(folder))
  for (const folder of [...fromPath, ...(options.folders ?? usualFolders(home))]) {
    const path = join(folder, 'onecli')
    if (isProgram(path)) return path
  }
  return null
}

interface RunResult {
  /** The exit code, or null when the program was stopped or could not start. */
  code: number | null
  stdout: string
  timedOut: boolean
}

/** Runs one onecli command with a time limit. Resolves, never rejects. */
function run(
  path: string,
  args: string[],
  env: Record<string, string | undefined>,
  timeoutMs: number
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let done = false
    const finish = (code: number | null, timedOut: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stdout, timedOut })
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(path, args, {
        env: { ...env, NO_COLOR: '1' },
        stdio: ['ignore', 'pipe', 'ignore'],
        // Its own process group, so the time limit also stops anything it started.
        detached: true,
        windowsHide: true
      })
    } catch {
      resolve({ code: null, stdout: '', timedOut: false })
      return
    }
    const stop = (): void => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {
          // Already gone.
        }
      }
      child.stdout?.destroy()
    }
    const timer = setTimeout(() => {
      stop()
      finish(null, true)
    }, timeoutMs)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > OUTPUT_MAX_BYTES) {
        stdout = stdout.slice(0, OUTPUT_MAX_BYTES)
        stop()
      }
    })
    child.on('error', () => finish(null, false))
    child.on('close', (code) => finish(code, false))
    // The worker must be free to stop while a call is still out.
    child.unref()
  })
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** `onecli version` prints {"version":"3.27.0",...}. Anything else: no version. */
export function parseVersion(stdout: string): string | undefined {
  const version = parseObject(stdout)?.version
  return typeof version === 'string' && /^\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,40}$/.test(version)
    ? version
    : undefined
}

function parseAccount(stdout: string): string | undefined {
  const email = parseObject(stdout)?.email
  return typeof email === 'string' && /^[^\s@]{1,100}@[^\s@]{1,150}$/.test(email) ? email : undefined
}

/** How many unclear readings in a row may keep an earlier "signed in". */
export const UNCLEAR_READS_KEPT = 1

/**
 * Reads onecli now. The first two calls run side by side and the trial run
 * comes after them, so it takes at most about twice `timeoutMs`.
 *
 * Ready: signed in, and `onecli run --dry-run` with `runFlags` ended with 0.
 * Ended with another code: not ready (a vault that does not exist, most
 * often). No answer in time: an earlier "ready" for the same path and flags is
 * kept, for UNCLEAR_READS_KEPT readings in a row at most.
 *
 * Signed in: `onecli whoami` ended with 0 and printed a JSON object.
 * Not signed in: it ended with 2, the code onecli gives for "not signed in".
 * Anything else (no answer in time, another error, output that is not JSON)
 * says nothing either way. A "signed in" from `previous` is then kept, for the
 * same path and for UNCLEAR_READS_KEPT readings in a row at most, so one slow
 * answer does not switch routing off. After that, and whenever there is no
 * earlier answer, the reading says not signed in: agents start unchanged until
 * a clear answer comes. Wrapping a launch that `onecli run` would then refuse
 * is the worse mistake.
 */
export async function readCli(options: CliOptions = {}): Promise<CliReading> {
  const env = options.env ?? process.env
  const timeoutMs = options.timeoutMs ?? CLI_TIMEOUT_MS
  const path = findCli(options)
  if (!path) return { found: false, signedIn: false }

  const [versionRun, whoamiRun] = await Promise.all([
    run(path, ['version'], env, timeoutMs),
    run(path, ['whoami', '--fields', 'email'], env, timeoutMs)
  ])

  const reading: CliReading = { found: true, path, signedIn: false }
  const version = versionRun.code === 0 ? parseVersion(versionRun.stdout) : undefined
  if (version) reading.version = version

  const previous = options.previous?.found && options.previous.path === path ? options.previous : null
  if (whoamiRun.code === 0 && parseObject(whoamiRun.stdout)) {
    reading.signedIn = true
    const account = parseAccount(whoamiRun.stdout)
    if (account) reading.account = account
  } else if (whoamiRun.code === 2) {
    reading.signedIn = false
  } else if (previous?.signedIn && (previous.unclear ?? 0) < UNCLEAR_READS_KEPT) {
    reading.signedIn = true
    reading.unclear = (previous.unclear ?? 0) + 1
    if (previous.account) reading.account = previous.account
  }

  if (reading.signedIn && options.runFlags) {
    const key = flagsKey(options.runFlags)
    reading.ready = false
    reading.readyFor = key
    // The program named after `--` only has to exist: a dry run never starts
    // it. onecli itself is the one program known to be there.
    const trial = await run(path, ['run', '--dry-run', ...options.runFlags, '--', path], env, timeoutMs)
    if (trial.code === 0) {
      reading.ready = true
    } else if (
      trial.code === null &&
      previous?.ready === true &&
      previous.readyFor === key &&
      (previous.readyUnclear ?? 0) < UNCLEAR_READS_KEPT
    ) {
      // No answer in time, or it could not be started: says nothing either way.
      reading.ready = true
      reading.readyUnclear = (previous.readyUnclear ?? 0) + 1
    }
    // Any other ending is onecli saying no. Its message is not read or kept.
  }
  return reading
}
