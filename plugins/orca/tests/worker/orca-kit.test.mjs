// The worker under Orca's own test kit (`orca/testing`): the hook runs through
// the same chain Orca uses, with the same deadline and the same checks on what
// `next` may change, against a stand-in host that refuses what Orca refuses.
//
// The kit ships with Orca, not with this repository. Run with either:
//   orca plugin test .                                       (inside plugins/orca)
//   ORCA_TESTING_KIT=/path/to/orca-testing.mjs node --test tests/worker/orca-kit.test.mjs
// (in an Orca checkout the file is resources/plugins/declarative/orca-testing.mjs).
// Without the kit these tests are skipped.
//
// The reading of onecli is a stand-in here too: the real onecli is never run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import activate, { deactivate } from '../../worker/main.ts'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const manifest = JSON.parse(readFileSync(join(PLUGIN, 'orca-plugin.json'), 'utf8'))
const CLI = '/Users/dana/.local/bin/onecli'
const SIGNED_IN = { found: true, path: CLI, version: '3.27.0', signedIn: true, account: 'sam@acme.com' }

async function loadKit() {
  const path = process.env.ORCA_TESTING_KIT
  try {
    return await import(path ? pathToFileURL(path).href : 'orca/testing')
  } catch {
    return null
  }
}
const kit = await loadKit()
const skip = kit ? false : 'Orca test kit not found (set ORCA_TESTING_KIT)'

const WORKSPACES = {
  workspaces: [
    { id: 'repo-1::/Users/dana/acme', kind: 'worktree', name: 'acme', project: 'acme', projectId: 'repo-1', path: '/Users/dana/acme', branch: 'main', hostId: 'local' },
    { id: 'repo-2::/home/dana/api', kind: 'worktree', name: 'api', project: 'api', projectId: 'repo-2', path: '/home/dana/api', branch: 'main', hostId: 'ssh:build-box' }
  ],
  truncated: false
}

async function mount({ cli = SIGNED_IN, settings = {}, results = {}, capabilities } = {}) {
  const host = kit.mockHost({
    capabilities: capabilities ?? manifest.capabilities.map((capability) => capability.kind),
    settings,
    results: { 'workspace.list': WORKSPACES, 'statusBar.update': { ok: true }, ...results }
  })
  const worker = await kit.mountWorker(
    {
      default: (orca) =>
        activate(orca, {
          // As readCli answers after a trial run with the flags it was given. `ready: false` in `cli` wins.
          readCli: async (options) =>
            cli.found && cli.signedIn ? { ready: true, readyFor: JSON.stringify(options.runFlags ?? []), ...cli } : cli,
          platform: 'darwin',
          refreshEveryMs: 0
        }),
      deactivate
    },
    {
      host,
      hooks: manifest.contributes.hooks.map((hook) => hook.event),
      commands: manifest.contributes.commands.map((command) => command.id)
    }
  )
  // Let the first reading land.
  await new Promise((resolve) => setTimeout(resolve, 30))
  return worker
}

const event = (change = {}) => ({
  agent: 'claude',
  workspaceId: 'repo-1::/Users/dana/acme',
  workspaceKind: 'worktree',
  terminalId: 'term-1',
  command: "claude 'fix the failing test'",
  env: {},
  ...change
})

test('Orca accepts the wrapped command and nothing else changes', { skip }, async () => {
  const worker = await mount()
  const sent = event()
  const decision = await worker.hooks.fire('agent.launch.before', sent)
  assert.deepEqual(decision, {
    kind: 'continue',
    event: { ...sent, command: `${CLI} run -- claude 'fix the failing test'` }
  })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('every pass is a continue with the event as sent, never a deny', { skip }, async () => {
  const cases = [
    [{ settings: { enabled: false } }, {}],
    [{ settings: { skipAgents: 'claude' } }, {}],
    [{ cli: { found: false, signedIn: false } }, {}],
    [{ cli: { found: true, path: CLI, signedIn: false } }, {}],
    [{ cli: { ...SIGNED_IN, ready: false } }, {}],
    [{ cli: { ...SIGNED_IN, ready: false }, settings: { vault: 'No Such Vault' } }, {}],
    [{}, { workspaceId: null, workspaceKind: null }],
    [{}, { workspaceId: 'repo-2::/home/dana/api' }],
    [{}, { workspaceId: 'repo-9::/nowhere' }],
    [{}, { command: "cd '/Users/dana/acme/api' && claude" }],
    [{}, { command: 'onecli run -- claude' }],
    // The host refuses the lookup: no capability, or the call fails.
    [{ capabilities: ['settings:own'] }, {}],
    [{ results: { 'workspace.list': () => { throw kit.hostError('unavailable') } } }, {}]
  ]
  for (const [options, change] of cases) {
    const worker = await mount(options)
    const sent = event(change)
    const decision = await worker.hooks.fire('agent.launch.before', sent)
    assert.deepEqual(decision, { kind: 'continue', event: sent }, JSON.stringify([Object.keys(options), change]))
    await worker.deactivate()
  }
})

test('the settings the manifest declares reach the command', { skip }, async () => {
  const worker = await mount({ settings: { vault: 'Production', enforce: true } })
  const decision = await worker.hooks.fire('agent.launch.before', event({ command: 'codex' , agent: 'codex' }))
  assert.equal(decision.kind, 'continue')
  assert.equal(decision.event.command, `${CLI} run --vault Production --enforce -- codex`)
  await worker.deactivate()
})

test('the panel requests and the commands answer through Orca', { skip }, async () => {
  const worker = await mount()
  await worker.hooks.fire('agent.launch.before', event())
  const status = await worker.request('status.get', {}, { panel: manifest.contributes.panels[0].id })
  assert.deepEqual(status.cli, { found: true, path: CLI, version: '3.27.0', signedIn: true, account: 'sam@acme.com', ready: true })
  assert.deepEqual(status.settings, { enabled: true, vault: '', enforce: false, skipAgents: '', cliPath: '' })
  assert.equal(status.last.length, 1)
  assert.deepEqual(Object.keys(status.last[0]).sort(), ['action', 'agent', 'at'])
  assert.equal((await worker.request('status.refresh', {})).cli.signedIn, true)

  assert.equal(await worker.command('onecli.status'), 'OneCLI on. Agents started in a terminal go through OneCLI, signed in as sam@acme.com.')
  assert.equal(await worker.command('onecli.toggle'), 'OneCLI off. Agents start without OneCLI. Routing is turned off.')
  const sent = event()
  assert.deepEqual(await worker.hooks.fire('agent.launch.before', sent), { kind: 'continue', event: sent })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
