// Tests for the worker (worker/main.ts) against a stand-in for Orca's `orca`
// object. No Orca and no onecli: the reading of onecli is a stand-in too.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import activate, {
  DEFAULT_SETTINGS,
  LAST_LAUNCHES_KEPT,
  STATUS_BAR_ID,
  STILL_STARTING,
  createWorker,
  deactivate,
  findWorkspace,
  readSettings,
  readWorkspaces
} from '../../worker/main.ts'
import { PASS_REASON_IDS } from '../../worker/launch.ts'
import * as protocol from '../../src/protocol.ts'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CLI = '/Users/dana/.local/bin/onecli'
const SIGNED_IN = { found: true, path: CLI, version: '3.27.0', signedIn: true, account: 'sam@acme.com' }
const WORKSPACE = { id: 'repo-1::/Users/dana/acme', kind: 'worktree', name: 'acme', projectId: 'repo-1', path: '/Users/dana/acme', branch: 'main', hostId: 'local' }

/** What Orca does with a hook's answer: only `next(...)` goes on, anything else that is not empty stops the launch. */
class Continue {
  constructor(event) {
    this.event = event
  }
}

function fakeOrca({ settings = {}, workspaces = [WORKSPACE], fail = {} } = {}) {
  const store = { ...settings }
  const calls = []
  const logs = []
  const hooks = new Map()
  const commands = new Map()
  const requests = new Map()
  const listeners = new Set()
  let disposed = 0
  const disposable = () => ({ dispose: () => void disposed++ })
  const orca = {
    commands: { register: (id, handler) => (commands.set(id, handler), disposable()) },
    hooks: { on: (hook, handler) => (hooks.set(hook, handler), disposable()) },
    panels: { handle: (name, handler) => (requests.set(name, handler), disposable()) },
    host: {
      call: async (method, params) => {
        calls.push({ method, params })
        if (fail[method]) throw new Error(`${method} failed`)
        if (method === 'workspace.list') {
          const rows = typeof workspaces === 'function' ? await workspaces() : workspaces
          return { workspaces: rows, truncated: false }
        }
        if (method === 'statusBar.update') return { ok: true }
        throw new Error(`unexpected host call ${method}`)
      }
    },
    settings: {
      get: async () => {
        if (fail['settings.get']) throw new Error('settings.get failed')
        return { ...DEFAULT_SETTINGS, ...store }
      },
      set: async (key, value) => {
        store[key] = value
        for (const listener of listeners) listener({ key })
      },
      onDidChange: (listener) => (listeners.add(listener), disposable())
    },
    log: (message) => void logs.push(message)
  }
  return {
    orca,
    store,
    calls,
    logs,
    commands,
    requests,
    disposedCount: () => disposed,
    statusBar: () => calls.filter((call) => call.method === 'statusBar.update').at(-1)?.params,
    /** Fires the hook the way Orca does and reports what Orca would then do. */
    async launch(event) {
      const full = { agent: 'claude', workspaceId: WORKSPACE.id, workspaceKind: 'worktree', command: 'claude', env: {}, ...event }
      const returned = await hooks.get('agent.launch.before')(full, (next) => new Continue(next ?? full))
      if (returned instanceof Continue) return { kind: 'continue', event: returned.event, sent: full }
      if (returned === undefined || returned === null) return { kind: 'continue', event: full, sent: full }
      return { kind: 'result', result: returned }
    }
  }
}

/**
 * What readCli adds after a trial run with the flags it was given. A reading
 * that says nothing about it counts as a trial that succeeded; a test for
 * "not ready" gives `ready: false` itself.
 */
function tried(reading, options) {
  if (!reading.found || !reading.signedIn) return reading
  return { ready: true, ...reading, readyFor: reading.readyFor ?? JSON.stringify(options.runFlags ?? []) }
}

async function start(fakeOptions = {}, { cli = SIGNED_IN, ...workerOptions } = {}) {
  const fake = fakeOrca(fakeOptions)
  const reads = []
  const worker = createWorker(fake.orca, {
    readCli: async (options) => {
      reads.push(options)
      return tried(typeof cli === 'function' ? cli(options) : cli, options)
    },
    platform: 'darwin',
    refreshEveryMs: 0,
    ...workerOptions
  })
  await worker.started
  return { ...fake, worker, reads }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10))

// ---------------------------------------------------------------------------
// The hook
// ---------------------------------------------------------------------------

test('wraps a launch on this computer and changes nothing but the command', async () => {
  const { launch, worker } = await start()
  const outcome = await launch({ command: "claude 'fix the test'", terminalId: 't-1' })
  assert.equal(outcome.kind, 'continue')
  assert.deepEqual(outcome.event, { ...outcome.sent, command: `${CLI} run -- claude 'fix the test'` })
  assert.deepEqual(worker.status().last, [{ agent: 'claude', at: worker.status().last[0].at, action: 'wrap' }])
  worker.stop()
})

test('uses the vault, enforce and skip settings', async () => {
  const { launch, worker } = await start({ settings: { vault: 'Production', enforce: true, skipAgents: 'codex' } })
  assert.equal((await launch({})).event.command, `${CLI} run --vault Production --enforce -- claude`)
  assert.equal((await launch({ agent: 'codex', command: 'codex' })).event.command, 'codex')
  assert.deepEqual(worker.status().last.map((record) => record.reason), ['agent-skipped', undefined])
  worker.stop()
})

test('every way of passing leaves the event exactly as Orca sent it', async () => {
  const cases = [
    ['routing-off', { settings: { enabled: false } }, {}, {}],
    ['agent-skipped', { settings: { skipAgents: 'claude' } }, {}, {}],
    ['platform-unsupported', {}, { platform: 'win32' }, {}],
    ['cli-not-found', {}, { cli: { found: false, signedIn: false } }, {}],
    ['not-signed-in', {}, { cli: { found: true, path: CLI, signedIn: false } }, {}],
    ['not-ready', {}, { cli: { ...SIGNED_IN, ready: false } }, {}],
    ['not-ready', { settings: { vault: 'No Such Vault', enforce: true } }, { cli: { ...SIGNED_IN, ready: false } }, {}],
    ['already-under-onecli', {}, {}, { command: 'onecli run -- claude' }],
    ['workspace-unknown', {}, {}, { workspaceId: null, workspaceKind: null }],
    ['workspace-unknown', {}, {}, { workspaceId: 'repo-9::/nowhere' }],
    ['workspace-remote', { workspaces: [{ ...WORKSPACE, hostId: 'ssh:build-box' }] }, {}, {}],
    ['command-not-plain', {}, {}, { command: "cd '/Users/dana/acme/api' && claude" }]
  ]
  const seen = new Set()
  for (const [reason, fakeOptions, workerOptions, event] of cases) {
    const { launch, worker } = await start(fakeOptions, workerOptions)
    const outcome = await launch(event)
    assert.equal(outcome.kind, 'continue', reason)
    assert.deepEqual(outcome.event, outcome.sent, reason)
    assert.equal(worker.status().last[0].action, 'pass', reason)
    assert.equal(worker.status().last[0].reason, reason)
    seen.add(reason)
    worker.stop()
  }
  assert.deepEqual([...seen].sort(), [...PASS_REASON_IDS].sort())
})

test('a launch before the first reading of onecli passes, and says so', async () => {
  const fake = fakeOrca()
  let finish
  const worker = createWorker(fake.orca, {
    readCli: (options) => new Promise((resolve) => (finish = () => resolve(tried(SIGNED_IN, options)))),
    platform: 'darwin',
    refreshEveryMs: 0
  })
  await tick()
  const early = await fake.launch({})
  assert.deepEqual(early.event, early.sent)
  assert.equal(worker.status().last[0].reason, STILL_STARTING)
  assert.deepEqual(worker.status().cli, { found: false, signedIn: false, ready: false })
  finish()
  await worker.started
  assert.equal((await fake.launch({})).event.command, `${CLI} run -- claude`)
  worker.stop()
})

test('the hook never reads onecli', async () => {
  const { launch, reads, worker } = await start()
  assert.equal(reads.length, 1)
  for (let i = 0; i < 5; i++) await launch({})
  await launch({ workspaceId: 'repo-9::/new' })
  assert.equal(reads.length, 1)
  worker.stop()
})

test('a workspace made after the last reading is looked up once, in the hook', async () => {
  const rows = [WORKSPACE]
  const { launch, calls, worker } = await start({ workspaces: () => rows })
  const fresh = { ...WORKSPACE, id: 'repo-1::/Users/dana/acme-2', path: '/Users/dana/acme-2' }
  rows.push(fresh)
  const before = calls.filter((call) => call.method === 'workspace.list').length
  assert.equal((await launch({ workspaceId: fresh.id })).event.command, `${CLI} run -- claude`)
  assert.equal((await launch({ workspaceId: fresh.id })).event.command, `${CLI} run -- claude`)
  assert.equal(calls.filter((call) => call.method === 'workspace.list').length, before + 1)
  worker.stop()
})

test('no lookup when the launch would pass anyway', async () => {
  const { launch, calls, worker } = await start({ settings: { enabled: false } })
  const before = calls.filter((call) => call.method === 'workspace.list').length
  await launch({ workspaceId: 'repo-9::/new' })
  await launch({ workspaceId: 'repo-9::/new', command: 'a && b' })
  assert.equal(calls.filter((call) => call.method === 'workspace.list').length, before)
  worker.stop()
})

test('a workspace lookup that hangs or fails ends in a pass, in time', async () => {
  let hang = false
  const slow = await start(
    { workspaces: () => (hang ? new Promise(() => {}) : [WORKSPACE]) },
    { workspaceLookupMs: 100 }
  )
  hang = true
  const started = Date.now()
  const outcome = await slow.launch({ workspaceId: 'repo-9::/new' })
  const took = Date.now() - started
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(slow.worker.status().last[0].reason, 'workspace-unknown')
  assert.ok(took < 1500, `took ${took} ms`)
  slow.worker.stop()

  const broken = await start({ fail: { 'workspace.list': true } })
  const failed = await broken.launch({})
  assert.deepEqual(failed.event, failed.sent)
  assert.equal(broken.worker.status().last[0].reason, 'workspace-unknown')
  broken.worker.stop()
})

test('a broken event, and a failure inside the hook, still let the launch go on', async () => {
  const { launch, worker, logs } = await start({}, { now: () => { throw new Error('clock broke') } })
  const outcome = await launch({})
  assert.equal(outcome.kind, 'continue')
  assert.deepEqual(outcome.event, outcome.sent)
  assert.match(logs.join('\n'), /launch left unchanged after an error: clock broke/)
  worker.stop()

  const other = await start()
  for (const event of [{ command: 7 }, { agent: null }, { env: 'x' }, { command: '' }]) {
    const result = await other.launch(event)
    assert.equal(result.kind, 'continue', JSON.stringify(event))
    if (typeof event.command !== 'undefined' || event.agent === null) assert.deepEqual(result.event, result.sent)
  }
  other.worker.stop()
})

test('the hook only ever answers next(...): never a deny, never another value', async () => {
  const fakes = [
    await start(),
    await start({ settings: { enabled: false } }),
    await start({}, { cli: { found: false, signedIn: false } }),
    await start({ fail: { 'workspace.list': true, 'settings.get': true, 'statusBar.update': true } }),
    await start({}, { platform: 'win32' })
  ]
  const events = [{}, { command: 'a; b' }, { workspaceId: null }, { command: 'onecli run -- x' }, { workspaceId: 'x::y' }, { command: null }]
  for (const fake of fakes) {
    for (const event of events) {
      const outcome = await fake.launch(event)
      assert.equal(outcome.kind, 'continue')
      assert.equal('deny' in outcome.event, false)
    }
    fake.worker.stop()
  }
  assert.doesNotMatch(readFileSync(join(PLUGIN, 'worker', 'main.ts'), 'utf8').replace(/\/\/.*$/gm, ''), /\bdeny\b/)
  assert.doesNotMatch(readFileSync(join(PLUGIN, 'worker', 'launch.ts'), 'utf8').replace(/\/\/.*$/gm, ''), /\bdeny\b/)
})

// ---------------------------------------------------------------------------
// The launch list
// ---------------------------------------------------------------------------

test('keeps the last 20 launches, newest first, with no command text and no environment', async () => {
  let clock = 1000
  const { launch, worker, requests } = await start({}, { now: () => clock++ })
  const secret = 'sk-test-DO-NOT-KEEP'
  for (let i = 0; i < 25; i++) {
    await launch({
      agent: i % 2 ? 'codex' : 'claude',
      command: i % 3 ? `claude '${secret} ${i}'` : `cd x && claude '${secret}'`,
      env: { TOKEN: secret }
    })
  }
  const { last } = await requests.get('status.get')({})
  assert.equal(last.length, LAST_LAUNCHES_KEPT)
  assert.equal(last[0].at, 1024)
  assert.equal(last.at(-1).at, 1005)
  for (const record of last) {
    assert.ok(Object.keys(record).every((key) => ['agent', 'at', 'action', 'reason'].includes(key)))
    assert.equal(record.action === 'pass', 'reason' in record)
  }
  assert.doesNotMatch(JSON.stringify(await requests.get('status.get')({})), /sk-test|TOKEN|cd x/)
  // What the panel gets is a copy: changing it changes nothing in the worker.
  last.length = 0
  assert.equal(worker.status().last.length, LAST_LAUNCHES_KEPT)
  worker.stop()
})

test('a very long agent name is cut', async () => {
  const { launch, worker } = await start()
  await launch({ agent: 'x'.repeat(500) })
  assert.equal(worker.status().last[0].agent.length, 64)
  worker.stop()
})

// ---------------------------------------------------------------------------
// Panel requests, commands, status bar
// ---------------------------------------------------------------------------

test('status.get answers from what is known, status.refresh reads again first', async () => {
  let reading = SIGNED_IN
  const { requests, reads, worker, store } = await start({}, { cli: () => reading })
  assert.deepEqual(await requests.get('status.get')({}), {
    cli: { found: true, path: CLI, version: '3.27.0', signedIn: true, account: 'sam@acme.com', ready: true },
    settings: DEFAULT_SETTINGS,
    last: []
  })
  assert.equal(reads.length, 1)

  reading = { found: true, path: CLI, version: '3.28.0', signedIn: false, unclear: 3 }
  store.vault = 'Production'
  assert.equal((await requests.get('status.get')({})).cli.version, '3.27.0')
  const refreshed = await requests.get('status.refresh')({})
  assert.deepEqual(refreshed.cli, { found: true, path: CLI, version: '3.28.0', signedIn: false, ready: false })
  assert.equal(refreshed.settings.vault, 'Production')
  assert.equal(reads.length, 2)
  assert.deepEqual(reads[1].previous, { ...SIGNED_IN, ready: true, readyFor: '[]' })
  // The trial run gets the flags of the settings just read.
  assert.deepEqual(reads[0].runFlags, [])
  assert.deepEqual(reads[1].runFlags, ['--vault', 'Production'])

  reading = { found: false, signedIn: false }
  assert.deepEqual((await requests.get('status.refresh')({})).cli, { found: false, signedIn: false, ready: false })
  worker.stop()
})

test('status.get waits for the first reading instead of saying not installed', async () => {
  let finish
  const fake = fakeOrca()
  const worker = createWorker(fake.orca, {
    readCli: () => new Promise((resolve) => { finish = () => resolve(tried(SIGNED_IN, { runFlags: [] })) }),
    platform: 'darwin',
    refreshEveryMs: 0
  })
  let answered = null
  const asking = fake.requests.get('status.get')({}).then((status) => (answered = status))
  await tick()
  await tick()
  assert.equal(answered, null)
  finish()
  assert.deepEqual((await asking).cli, { ...SIGNED_IN, ready: true })
  worker.stop()
})

test('not ready: the launch passes, and the status, the bar and the command all say so', async () => {
  let reading = { ...SIGNED_IN, ready: false }
  const { launch, requests, commands, statusBar, worker, reads } = await start(
    { settings: { vault: 'No Such Vault' } },
    { cli: () => reading }
  )
  const outcome = await launch({})
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(worker.status().last[0].reason, 'not-ready')
  assert.equal(worker.status().cli.ready, false)
  assert.equal(worker.status().cli.signedIn, true)
  assert.deepEqual(reads[0].runFlags, ['--vault', 'No Such Vault'])
  assert.equal(`${statusBar().text} / ${statusBar().tone}`, 'OneCLI: check settings / warning')
  assert.equal(
    await commands.get('onecli.status')(),
    'OneCLI: check settings. Agents start without OneCLI. OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.'
  )
  // Nothing a person reads names the vault, the path or the account here.
  assert.doesNotMatch(statusBar().tooltip, /No Such Vault|\.local|sam@acme/)

  // Fixed: "Check again" in the panel reads again and the next launch is wrapped.
  reading = SIGNED_IN
  assert.equal((await requests.get('status.refresh')({})).cli.ready, true)
  assert.equal((await launch({})).event.command, `${CLI} run --vault 'No Such Vault' -- claude`)
  assert.equal(statusBar().text, 'OneCLI on')
  worker.stop()
})

test('a trial run made with other settings does not count', async () => {
  // The stand-in always answers for an empty vault, whatever it is asked.
  const { launch, worker, statusBar } = await start(
    { settings: { vault: 'Production' } },
    { cli: () => ({ ...SIGNED_IN, ready: true, readyFor: '[]' }) }
  )
  const outcome = await launch({})
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(worker.status().last[0].reason, 'not-ready')
  assert.equal(worker.status().cli.ready, false)
  assert.equal(statusBar().text, 'OneCLI: check settings')
  worker.stop()
})

test('a new vault or enforce setting is tried before any launch uses it', async () => {
  let release = null
  let answer = (options) => tried(SIGNED_IN, options)
  const { orca, launch, reads, worker } = await start({}, { cli: (options) => answer(options) })
  assert.equal(reads.length, 1)

  // The trial for the new vault is still out: launches start unchanged.
  answer = (options) => new Promise((resolve) => { release = () => resolve(tried(SIGNED_IN, options)) })
  await orca.settings.set('vault', 'Staging')
  await tick()
  assert.equal(reads.length, 2)
  assert.deepEqual(reads[1].runFlags, ['--vault', 'Staging'])
  let outcome = await launch({})
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(worker.status().last[0].reason, 'not-ready')

  release()
  await tick()
  assert.equal((await launch({})).event.command, `${CLI} run --vault Staging -- claude`)

  // The same for enforce, and a failed trial keeps launches unchanged.
  answer = (options) => ({ ...SIGNED_IN, ready: false, readyFor: JSON.stringify(options.runFlags) })
  await orca.settings.set('enforce', true)
  await tick()
  assert.equal(reads.length, 3)
  assert.deepEqual(reads[2].runFlags, ['--vault', 'Staging', '--enforce'])
  outcome = await launch({})
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(worker.status().last[0].reason, 'not-ready')

  // Settings that change no flag need no new trial.
  await orca.settings.set('skipAgents', 'codex')
  await orca.settings.set('enabled', false)
  await tick()
  assert.equal(reads.length, 3)
  worker.stop()
})

test('two refreshes at once read onecli once', async () => {
  const { worker, reads } = await start()
  await Promise.all([worker.refresh(), worker.refresh(), worker.refresh()])
  assert.equal(reads.length, 2)
  worker.stop()
})

test('the status bar follows the panel: not installed, sign in, not ready, then on or off', async () => {
  const texts = async (fakeOptions, workerOptions) => {
    const fake = await start(fakeOptions, workerOptions)
    fake.worker.stop()
    const { id, text, tone, tooltip } = fake.statusBar()
    assert.equal(id, STATUS_BAR_ID)
    assert.ok(text.length <= 64 && tooltip.length <= 256)
    return `${text} / ${tone}`
  }
  assert.equal(await texts(), 'OneCLI on / success')
  assert.equal(await texts({ settings: { enabled: false } }), 'OneCLI off / neutral')
  assert.equal(await texts({}, { cli: { found: true, path: CLI, signedIn: false } }), 'OneCLI: sign in / warning')
  assert.equal(await texts({}, { cli: { found: false, signedIn: false } }), 'OneCLI: not installed / warning')
  assert.equal(await texts({}, { cli: { ...SIGNED_IN, ready: false } }), 'OneCLI: check settings / warning')
  // With routing off, the first thing in the way is still the one shown, as in the panel.
  const off = { settings: { enabled: false } }
  assert.equal(await texts(off, { cli: { found: false, signedIn: false } }), 'OneCLI: not installed / warning')
  assert.equal(await texts(off, { cli: { found: true, path: CLI, signedIn: false } }), 'OneCLI: sign in / warning')
  assert.equal(await texts(off, { cli: { ...SIGNED_IN, ready: false } }), 'OneCLI: check settings / warning')
  assert.equal(await texts({}, { platform: 'win32' }), 'OneCLI off / warning')
})

test('a status bar that cannot be updated is not an error', async () => {
  const { worker, launch, logs } = await start({ fail: { 'statusBar.update': true } })
  assert.equal((await launch({})).event.command, `${CLI} run -- claude`)
  assert.deepEqual(logs, [])
  worker.stop()
})

test('onecli.toggle flips the setting, the hook and the status bar, and says what it did', async () => {
  const { commands, store, launch, statusBar, worker } = await start()
  assert.equal(await commands.get('onecli.toggle')(), 'OneCLI off. Agents start without OneCLI. Routing is turned off.')
  assert.equal(store.enabled, false)
  await tick()
  assert.equal(statusBar().text, 'OneCLI off')
  assert.equal((await launch({})).event.command, 'claude')
  assert.equal(await commands.get('onecli.toggle')(), 'OneCLI on. Agents started in a terminal go through OneCLI, signed in as sam@acme.com.')
  await tick()
  assert.equal(statusBar().text, 'OneCLI on')
  assert.equal((await launch({})).event.command, `${CLI} run -- claude`)
  worker.stop()
})

test('onecli.status reads again and answers in one line of text', async () => {
  const { commands, calls, reads, worker } = await start()
  assert.equal(await commands.get('onecli.status')(), 'OneCLI on. Agents started in a terminal go through OneCLI, signed in as sam@acme.com.')
  assert.equal(reads.length, 2)
  // Only the host calls the manifest's capabilities cover.
  assert.deepEqual([...new Set(calls.map((call) => call.method))].sort(), ['statusBar.update', 'workspace.list'])
  worker.stop()

  const signedOut = await start({}, { cli: { found: true, path: CLI, signedIn: false } })
  assert.equal(await signedOut.commands.get('onecli.status')(), 'OneCLI: sign in. Agents start without OneCLI. Run onecli login in a terminal.')
  signedOut.worker.stop()
})

test('a setting changed in Orca applies to the next launch', async () => {
  const { orca, store, launch, reads, worker } = await start()
  await orca.settings.set('vault', 'Staging')
  await tick()
  assert.equal((await launch({})).event.command, `${CLI} run --vault Staging -- claude`)
  assert.equal(reads.length, 2)
  assert.deepEqual(reads[1].runFlags, ['--vault', 'Staging'])
  // A new path is a new program to read.
  await orca.settings.set('cliPath', '/opt/onecli/onecli')
  await tick()
  assert.equal(reads.length, 3)
  assert.equal(reads[2].cliPath, '/opt/onecli/onecli')
  assert.equal(store.cliPath, '/opt/onecli/onecli')
  worker.stop()
})

test('settings that cannot be read keep the defaults, and the launch goes on', async () => {
  const { launch, worker, logs } = await start({ fail: { 'settings.get': true } })
  assert.equal((await launch({})).event.command, `${CLI} run -- claude`)
  assert.match(logs.join('\n'), /could not read settings/)
  worker.stop()
})

test('a reading of onecli that throws counts as not found', async () => {
  const { launch, worker } = await start({}, { cli: () => { throw new Error('spawn failed') } })
  const outcome = await launch({})
  assert.deepEqual(outcome.event, outcome.sent)
  assert.equal(worker.status().last[0].reason, 'cli-not-found')
  worker.stop()
})

test('the timer reads again, and stop ends it', async () => {
  const { worker, reads, disposedCount } = await start({}, { refreshEveryMs: 20 })
  await new Promise((resolve) => setTimeout(resolve, 90))
  assert.ok(reads.length >= 3, `${reads.length} readings`)
  worker.stop()
  assert.equal(disposedCount(), 6)
  const after = reads.length
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(reads.length, after)
})

test('activate registers everything the manifest declares and returns at once', () => {
  const manifest = JSON.parse(readFileSync(join(PLUGIN, 'orca-plugin.json'), 'utf8'))
  const fake = fakeOrca()
  // A stand-in reader: this test must not reach the onecli installed on this computer.
  let reads = 0
  const readCli = async () => (reads++, { found: false, signedIn: false })
  assert.equal(activate(fake.orca, { readCli, refreshEveryMs: 0 }), undefined)
  assert.equal(reads, 0)
  assert.deepEqual([...fake.commands.keys()].sort(), manifest.contributes.commands.map((command) => command.id).sort())
  assert.deepEqual([...fake.requests.keys()].sort(), ['status.get', 'status.refresh'])
  assert.deepEqual(manifest.contributes.hooks, [{ event: 'agent.launch.before' }])
  assert.deepEqual(manifest.contributes.statusBarItems.map((item) => item.id), [STATUS_BAR_ID])
  assert.equal(manifest.main, 'worker/main.ts')
  deactivate()
  assert.equal(fake.disposedCount(), 6)
})

// ---------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------

test('readSettings falls back to the default for anything missing or of the wrong type', () => {
  assert.deepEqual(readSettings(undefined), DEFAULT_SETTINGS)
  assert.deepEqual(readSettings({ enabled: 'yes', vault: 3, enforce: 1, skipAgents: null, cliPath: [] }), DEFAULT_SETTINGS)
  assert.deepEqual(readSettings({ enabled: false, vault: 'P', enforce: true, skipAgents: 'a,b', cliPath: '/x', other: 1 }), {
    enabled: false, vault: 'P', enforce: true, skipAgents: 'a,b', cliPath: '/x'
  })
})

test('the manifest declares the same settings and defaults as the worker reads', () => {
  const manifest = JSON.parse(readFileSync(join(PLUGIN, 'orca-plugin.json'), 'utf8'))
  const declared = Object.fromEntries(manifest.contributes.settings.map((setting) => [setting.key, setting.default]))
  assert.deepEqual(declared, DEFAULT_SETTINGS)
})

test('readWorkspaces keeps well formed rows only', () => {
  assert.deepEqual(readWorkspaces(null), [])
  assert.deepEqual(readWorkspaces({ workspaces: 'x' }), [])
  assert.deepEqual(
    readWorkspaces({
      workspaces: [
        WORKSPACE,
        { id: 'folder:1', path: '/notes', hostId: null },
        { id: 3, path: '/a', hostId: null },
        { id: 'a', path: null, hostId: null },
        { id: 'b', path: '/b' },
        null
      ]
    }),
    [
      { id: WORKSPACE.id, projectId: 'repo-1', path: WORKSPACE.path, hostId: 'local' },
      { id: 'folder:1', projectId: null, path: '/notes', hostId: null }
    ]
  )
})

test('findWorkspace matches by id, or by project and path together', () => {
  const rows = readWorkspaces({
    workspaces: [
      WORKSPACE,
      { id: 'identity:host-a/abc', projectId: 'repo-2', path: '/Users/dana/site', hostId: 'local' },
      { id: 'identity:host-b/def', projectId: 'repo-3', path: '/home/dana/api', hostId: 'ssh:build-box' },
      { id: 'folder:7', projectId: null, path: '/Users/dana/notes', hostId: null }
    ]
  })
  assert.equal(findWorkspace(rows, WORKSPACE.id)?.path, '/Users/dana/acme')
  assert.equal(findWorkspace(rows, 'repo-2::/Users/dana/site')?.hostId, 'local')
  assert.equal(findWorkspace(rows, 'repo-3::/home/dana/api')?.hostId, 'ssh:build-box')
  assert.equal(findWorkspace(rows, 'folder:7')?.hostId, null)
  assert.equal(findWorkspace(rows, 'repo-2::/Users/dana/other'), null)
  assert.equal(findWorkspace(rows, 'repo-9::/Users/dana/site'), null)
  assert.equal(findWorkspace(rows, '/Users/dana/site'), null)
  assert.equal(findWorkspace(rows, 'null::/Users/dana/notes'), null)
  assert.equal(findWorkspace([], WORKSPACE.id), null)
  // The same project and path on two hosts: no way to tell, so no answer.
  const twice = [...rows, { id: 'identity:host-c/x', projectId: 'repo-2', path: '/Users/dana/site', hostId: 'ssh:other' }]
  assert.equal(findWorkspace(twice, 'repo-2::/Users/dana/site'), null)
})

test('a worktree listed under an identity id is wrapped when it is on this computer', async () => {
  const listed = [
    { ...WORKSPACE, id: 'identity:host-a/abc' },
    { id: 'identity:host-b/def', projectId: 'repo-3', path: '/home/dana/api', hostId: 'ssh:build-box' }
  ]
  const { launch, worker } = await start({ workspaces: listed })
  assert.equal((await launch({ workspaceId: WORKSPACE.id })).event.command, `${CLI} run -- claude`)
  const remote = await launch({ workspaceId: 'repo-3::/home/dana/api' })
  assert.deepEqual(remote.event, remote.sent)
  assert.equal(worker.status().last[0].reason, 'workspace-remote')
  worker.stop()
})

test('the startup reason is spelled the same in the protocol', () => {
  assert.equal(STILL_STARTING, protocol.STILL_STARTING)
  assert.equal(PASS_REASON_IDS.includes(STILL_STARTING), false)
})
