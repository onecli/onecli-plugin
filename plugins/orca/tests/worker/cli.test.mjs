// Tests for finding and reading onecli (worker/cli.ts).
// The "onecli" here is always a small shell script in a temporary folder.
// The real onecli on this computer is never run: PATH and HOME point into
// the temporary folder, and one test checks that.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { findCli, flagsKey, parseVersion, readCli, usualFolders, UNCLEAR_READS_KEPT } from '../../worker/cli.ts'

const tmp = mkdtempSync(join(tmpdir(), 'onecli-orca-cli-'))
after(() => rmSync(tmp, { recursive: true, force: true }))

let counter = 0
/** A fresh folder holding a fake onecli. It writes each call's arguments to `<path>.calls`. */
function fake(script, { name = 'onecli', mode = 0o755, folder } = {}) {
  const dir = folder ?? join(tmp, `bin-${++counter}`)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${path}.calls"\n${script}\n`)
  chmodSync(path, mode)
  return { dir, path, calls: () => (existsSync(`${path}.calls`) ? readFileSync(`${path}.calls`, 'utf8').trim().split('\n') : []) }
}

const SIGNED_IN = `
case "$1" in
  version) echo '{"version":"3.27.0","os":"darwin","arch":"arm64"}' ;;
  whoami) echo '{"email":"sam@acme.com"}' ;;
  *) echo "unexpected: $*" >&2; exit 64 ;;
esac`

const NOT_SIGNED_IN = `
case "$1" in
  version) echo '{"version":"3.27.0"}' ;;
  whoami) echo '{"error":{"code":"AUTH_REQUIRED","message":"sign in"}}' >&2; exit 2 ;;
esac`

/** An environment that cannot reach the real onecli. */
const envWith = (...folders) => ({ PATH: [...folders, '/usr/bin', '/bin'].join(':'), HOME: join(tmp, 'home') })
const NO_FOLDERS = []

test('found on PATH, with version, sign-in and account', async () => {
  const cli = fake(SIGNED_IN)
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS })
  assert.deepEqual(reading, {
    found: true,
    path: cli.path,
    version: '3.27.0',
    signedIn: true,
    account: 'sam@acme.com'
  })
})

test('only reads: the two calls made are version and whoami', async () => {
  const cli = fake(SIGNED_IN)
  await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS })
  assert.deepEqual(cli.calls().sort(), ['version', 'whoami --fields email'])
})

test('not found', async () => {
  const reading = await readCli({ env: envWith(join(tmp, 'empty')), folders: NO_FOLDERS })
  assert.deepEqual(reading, { found: false, signedIn: false })
  assert.equal(findCli({ env: { PATH: '', HOME: join(tmp, 'home') }, folders: NO_FOLDERS }), null)
  assert.equal(findCli({ env: {}, folders: NO_FOLDERS }), null)
})

test('a file that cannot be run, or a folder with that name, is not onecli', () => {
  const notRunnable = fake(SIGNED_IN, { mode: 0o644 })
  assert.equal(findCli({ env: envWith(notRunnable.dir), folders: NO_FOLDERS }), null)
  const dir = join(tmp, 'has-folder')
  mkdirSync(join(dir, 'onecli'), { recursive: true })
  assert.equal(findCli({ env: envWith(dir), folders: NO_FOLDERS }), null)
})

test('PATH comes before the usual folders, and the usual folders are tried when PATH has none', () => {
  const onPath = fake(SIGNED_IN)
  const usual = fake(SIGNED_IN)
  assert.equal(findCli({ env: envWith(onPath.dir), folders: [usual.dir] }), onPath.path)
  assert.equal(findCli({ env: envWith(join(tmp, 'empty')), folders: [usual.dir] }), usual.path)
  // A relative PATH entry is skipped: the command must get a full path.
  assert.equal(findCli({ env: { PATH: `relative:.:${onPath.dir}`, HOME: tmp }, folders: NO_FOLDERS }), onPath.path)
})

test('the usual folders start with ~/.local/bin', () => {
  assert.deepEqual(usualFolders('/Users/dana'), [
    '/Users/dana/.local/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/Users/dana/bin'
  ])
  assert.deepEqual(usualFolders(undefined), ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])
  const home = join(tmp, 'home-with-cli')
  const cli = fake(SIGNED_IN, { folder: join(home, '.local', 'bin') })
  // A short PATH, as a desktop app gets on macOS.
  assert.equal(findCli({ env: { PATH: '/usr/bin:/bin', HOME: home } }), cli.path)
})

test('the cliPath setting wins, and a wrong one is not replaced by another copy', async () => {
  const onPath = fake(SIGNED_IN)
  const chosen = fake(NOT_SIGNED_IN, { name: 'onecli-beta' })
  const env = envWith(onPath.dir)
  assert.equal(findCli({ cliPath: chosen.path, env, folders: NO_FOLDERS }), chosen.path)
  assert.equal(findCli({ cliPath: `  ${chosen.path}  `, env, folders: NO_FOLDERS }), chosen.path)
  assert.equal(findCli({ cliPath: join(tmp, 'nowhere', 'onecli'), env, folders: [onPath.dir] }), null)
  assert.equal(findCli({ cliPath: 'onecli', env, folders: [onPath.dir] }), null)
  assert.equal(findCli({ cliPath: '   ', env, folders: NO_FOLDERS }), onPath.path)

  const home = join(tmp, 'home-tilde')
  const inHome = fake(SIGNED_IN, { folder: join(home, 'tools') })
  assert.equal(findCli({ cliPath: '~/tools/onecli', env: { PATH: '', HOME: home }, folders: NO_FOLDERS }), inHome.path)

  const reading = await readCli({ cliPath: chosen.path, env, folders: NO_FOLDERS })
  assert.equal(reading.path, chosen.path)
  assert.equal(reading.signedIn, false)
  assert.deepEqual(onPath.calls(), [])
})

test('a path with spaces works', async () => {
  const cli = fake(SIGNED_IN, { folder: join(tmp, 'dana cohen', "it's here") })
  const reading = await readCli({ cliPath: cli.path, env: envWith(), folders: NO_FOLDERS })
  assert.equal(reading.path, cli.path)
  assert.equal(reading.signedIn, true)
})

test('not signed in', async () => {
  const cli = fake(NOT_SIGNED_IN)
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS })
  assert.deepEqual(reading, { found: true, path: cli.path, version: '3.27.0', signedIn: false })
  // A clear "not signed in" also replaces an earlier "signed in".
  const again = await readCli({
    env: envWith(cli.dir),
    folders: NO_FOLDERS,
    previous: { found: true, path: cli.path, signedIn: true, account: 'sam@acme.com' }
  })
  assert.equal(again.signedIn, false)
  assert.equal(again.account, undefined)
})

test('signed in without an email (a machine key)', async () => {
  const cli = fake(`case "$1" in version) echo '{"version":"3.27.0"}' ;; whoami) echo '{}' ;; esac`)
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS })
  assert.deepEqual(reading, { found: true, path: cli.path, version: '3.27.0', signedIn: true })
})

test('hangs: the time limit ends the wait and the reading says not signed in', async () => {
  const cli = fake('sleep 30')
  const started = Date.now()
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, timeoutMs: 300 })
  const took = Date.now() - started
  assert.deepEqual(reading, { found: true, path: cli.path, signedIn: false })
  assert.ok(took >= 250 && took < 3000, `took ${took} ms`)
})

test('hangs after printing a good answer: still no answer', async () => {
  const cli = fake(`case "$1" in version) echo '{"version":"3.27.0"}' ;; whoami) echo '{"email":"sam@acme.com"}'; sleep 30 ;; esac`)
  // Long enough for the version call to finish: the first run of a new file can be slow on macOS.
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, timeoutMs: 1500 })
  assert.deepEqual(reading, { found: true, path: cli.path, version: '3.27.0', signedIn: false })
})

test('prints garbage', async () => {
  const scripts = [
    'echo "<html>502 Bad Gateway</html>"',
    'echo "{not json"',
    'echo "[1,2,3]"',
    'echo \'"signed in"\'',
    'echo null',
    'head -c 300000 /dev/zero | tr "\\0" x',
    'exit 0',
    'echo \'{"email":"sam@acme.com"}\'; exit 1',
    'echo \'{"version":"3.27.0"}\'; exit 7',
    'kill -9 $$'
  ]
  for (const script of scripts) {
    const cli = fake(script)
    const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, timeoutMs: 2000 })
    assert.deepEqual(reading, { found: true, path: cli.path, signedIn: false }, script)
  }
})

test('garbage in single fields is dropped, not shown', async () => {
  const cli = fake(`case "$1" in
    version) echo '{"version":"<script>alert(1)</script>"}' ;;
    whoami) printf '%s\\n' '{"email":"not an email\\nwith a line break"}' ;;
  esac`)
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS })
  assert.deepEqual(reading, { found: true, path: cli.path, signedIn: true })
  assert.equal(parseVersion('{"version":"3.27.0-beta.1"}'), '3.27.0-beta.1')
  assert.equal(parseVersion('{"version":3}'), undefined)
  assert.equal(parseVersion('3.27.0'), undefined)
  assert.equal(parseVersion(''), undefined)
})

test('an unclear answer keeps an earlier "signed in" once, then lets go', async () => {
  const cli = fake(`case "$1" in version) echo '{"version":"3.27.0"}' ;; whoami) echo '{"error":{"code":"UNAVAILABLE"}}' >&2; exit 1 ;; esac`)
  const options = { env: envWith(cli.dir), folders: NO_FOLDERS }
  let reading = { found: true, path: cli.path, signedIn: true, account: 'sam@acme.com' }
  for (let i = 0; i < UNCLEAR_READS_KEPT; i++) {
    reading = await readCli({ ...options, previous: reading })
    assert.equal(reading.signedIn, true, `reading ${i + 1}`)
    assert.equal(reading.account, 'sam@acme.com')
  }
  reading = await readCli({ ...options, previous: reading })
  assert.equal(reading.signedIn, false)
  assert.equal(reading.account, undefined)
  reading = await readCli({ ...options, previous: reading })
  assert.equal(reading.signedIn, false)

  // An earlier answer about another copy of onecli says nothing about this one.
  const other = await readCli({
    ...options,
    previous: { found: true, path: '/somewhere/else/onecli', signedIn: true }
  })
  assert.equal(other.signedIn, false)
  // And "not signed in" is never turned into "signed in" by an unclear answer.
  const stillOut = await readCli({ ...options, previous: { found: true, path: cli.path, signedIn: false } })
  assert.equal(stillOut.signedIn, false)
})

test('a clear answer after unclear ones starts the count again', async () => {
  const cli = fake(SIGNED_IN)
  const reading = await readCli({
    env: envWith(cli.dir),
    folders: NO_FOLDERS,
    previous: { found: true, path: cli.path, signedIn: true, unclear: UNCLEAR_READS_KEPT }
  })
  assert.equal(reading.signedIn, true)
  assert.equal(reading.unclear, undefined)
})

test('the fake gets no token from this test run', async () => {
  const cli = fake(`env > "${join(tmp, 'seen-env')}"; echo '{}'`)
  await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, runFlags: [] })
  const seen = readFileSync(join(tmp, 'seen-env'), 'utf8')
  assert.match(seen, /^NO_COLOR=1$/m)
  assert.doesNotMatch(seen, /ONECLI_(API|AUTH)_KEY|ONECLI_AGENT_TOKEN/)
})

// ---------------------------------------------------------------------------
// The trial run: `onecli run --dry-run` with the flags a launch would use.
// The fake answers it like the real one: 0 and a line of JSON when the run
// would start, another code and a message on stderr when it would not.
// ---------------------------------------------------------------------------

/** Signed in. `run` ends as `runScript` says, and writes its arguments one per line to `<path>.args`. */
const withRun = (runScript) => `
case "$1" in
  version) echo '{"version":"3.27.0"}' ;;
  whoami) echo '{"email":"sam@acme.com"}' ;;
  run) printf '%s\\n' "$@" > "$0.args"; ${runScript} ;;
  *) exit 64 ;;
esac`
const RUN_OK = `echo '{"dry_run":true,"binary":"/x","config":"sign-in"}'`
const RUN_NO_VAULT = `echo '{"error":{"code":"NOT_FOUND","message":"vault \\"Nope\\" not found at /Users/dana/.onecli"}}' >&2; exit 4`
const argsOf = (cli) => readFileSync(`${cli.path}.args`, 'utf8').trimEnd().split('\n')

test('ready: the trial run succeeds, with exactly the flags given and nothing to start', async () => {
  const cli = fake(withRun(RUN_OK))
  const options = { env: envWith(cli.dir), folders: NO_FOLDERS }

  let reading = await readCli({ ...options, runFlags: [] })
  assert.deepEqual(reading, {
    found: true, path: cli.path, version: '3.27.0', signedIn: true, account: 'sam@acme.com', ready: true, readyFor: '[]'
  })
  assert.deepEqual(argsOf(cli), ['run', '--dry-run', '--', cli.path])

  // A vault name with a space stays one argument: there is no shell in between.
  const flags = ['--vault', "Dana's Team Vault", '--enforce']
  reading = await readCli({ ...options, runFlags: flags })
  assert.equal(reading.ready, true)
  assert.equal(reading.readyFor, flagsKey(flags))
  assert.deepEqual(argsOf(cli), ['run', '--dry-run', '--vault', "Dana's Team Vault", '--enforce', '--', cli.path])
})

test('every run call is a dry run', async () => {
  const cli = fake(withRun(RUN_OK))
  for (const runFlags of [[], ['--enforce'], ['--vault', 'P'], ['--vault', '--help'], ['--vault', '; rm -rf /']]) {
    await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, runFlags })
  }
  const runs = cli.calls().filter((call) => call.startsWith('run'))
  assert.equal(runs.length, 5)
  for (const call of runs) assert.match(call, /^run --dry-run /, call)
  // Nothing but the three commands this plugin is allowed to run.
  for (const call of cli.calls()) assert.match(call, /^(version|whoami --fields email|run --dry-run .*)$/s, call)
})

test('not ready: onecli says no, and none of its words are kept', async () => {
  const cli = fake(withRun(RUN_NO_VAULT))
  const reading = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, runFlags: ['--vault', 'Nope'] })
  assert.deepEqual(reading, {
    found: true, path: cli.path, version: '3.27.0', signedIn: true, account: 'sam@acme.com',
    ready: false, readyFor: flagsKey(['--vault', 'Nope'])
  })
  assert.doesNotMatch(JSON.stringify(reading), /NOT_FOUND|not found|\.onecli/)
  // A clear no also replaces an earlier yes for the same flags.
  const again = await readCli({ env: envWith(cli.dir), folders: NO_FOLDERS, runFlags: ['--vault', 'Nope'], previous: { ...reading, ready: true } })
  assert.equal(again.ready, false)
  // Any code but 0 is a no, whatever was printed.
  for (const script of ['exit 1', 'exit 2', `${RUN_OK}; exit 3`, 'exit 127']) {
    const other = fake(withRun(script))
    assert.equal((await readCli({ env: envWith(other.dir), folders: NO_FOLDERS, runFlags: [] })).ready, false, script)
  }
})

test('no trial run when not signed in, when not found, or when no flags were given', async () => {
  const signedOut = fake(NOT_SIGNED_IN)
  let reading = await readCli({ env: envWith(signedOut.dir), folders: NO_FOLDERS, runFlags: [] })
  assert.deepEqual(reading, { found: true, path: signedOut.path, version: '3.27.0', signedIn: false })
  assert.deepEqual(signedOut.calls().sort(), ['version', 'whoami --fields email'])

  reading = await readCli({ env: envWith(), folders: NO_FOLDERS, runFlags: [] })
  assert.deepEqual(reading, { found: false, signedIn: false })

  const signedIn = fake(withRun(RUN_OK))
  reading = await readCli({ env: envWith(signedIn.dir), folders: NO_FOLDERS })
  assert.equal(reading.ready, undefined)
  assert.deepEqual(signedIn.calls().sort(), ['version', 'whoami --fields email'])
})

test('a trial run that hangs: not ready, in time, unless it was ready just before with the same flags', async () => {
  const cli = fake(withRun('sleep 30'))
  const options = { env: envWith(cli.dir), folders: NO_FOLDERS, timeoutMs: 1500, runFlags: ['--vault', 'P'] }
  const key = flagsKey(['--vault', 'P'])
  const started = Date.now()
  let reading = await readCli(options)
  const took = Date.now() - started
  assert.equal(reading.signedIn, true)
  assert.equal(reading.ready, false)
  assert.ok(took >= 1400 && took < 6000, `took ${took} ms`)

  // Ready before, same program and flags: kept for UNCLEAR_READS_KEPT readings, then let go.
  reading = { found: true, path: cli.path, signedIn: true, ready: true, readyFor: key }
  for (let i = 0; i < UNCLEAR_READS_KEPT; i++) {
    reading = await readCli({ ...options, previous: reading })
    assert.equal(reading.ready, true, `reading ${i + 1}`)
  }
  reading = await readCli({ ...options, previous: reading })
  assert.equal(reading.ready, false)

  // Ready before with other flags, or for another copy of onecli, says nothing about these.
  const otherFlags = await readCli({ ...options, previous: { found: true, path: cli.path, signedIn: true, ready: true, readyFor: '[]' } })
  assert.equal(otherFlags.ready, false)
  const otherCopy = await readCli({ ...options, previous: { found: true, path: '/elsewhere/onecli', signedIn: true, ready: true, readyFor: key } })
  assert.equal(otherCopy.ready, false)
})

test('a clear yes after a kept one starts the count again', async () => {
  const cli = fake(withRun(RUN_OK))
  const reading = await readCli({
    env: envWith(cli.dir),
    folders: NO_FOLDERS,
    runFlags: [],
    previous: { found: true, path: cli.path, signedIn: true, ready: true, readyFor: '[]', readyUnclear: UNCLEAR_READS_KEPT }
  })
  assert.equal(reading.ready, true)
  assert.equal(reading.readyUnclear, undefined)
})
