// The panel driven the way a person drives it, with Orca's own test kit and no Orca window.
// Run with `orca plugin test .` from plugins/orca.
import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import * as panel from '../../src/panel'
import type { OneCliLaunchRecord, OneCliSettings, OneCliStatus } from '../../src/protocol'
import { DASHBOARD_URL, INSTALL_URL } from '../../src/words'

const defaults: OneCliSettings = { enabled: true, vault: '', enforce: false, skipAgents: '', cliPath: '' }
const signedIn = { found: true, path: '/usr/local/bin/onecli', version: '3.22.0', signedIn: true, account: 'sam@acme.com', ready: true }
const signedOut = { found: true, path: '/usr/local/bin/onecli', version: '3.22.0', signedIn: false, ready: false }
const missing = { found: false, signedIn: false, ready: false }
const notReady = { ...signedIn, ready: false }

type World = { cli: OneCliStatus['cli']; last: OneCliLaunchRecord[]; broken?: boolean; afterRefresh?: OneCliStatus['cli'] }

/** A stand-in worker: it answers from `world` and from the settings the host holds, as the real one does. */
function hostFor(world: World, settings: Partial<OneCliSettings> = {}) {
  const host = mockHost({
    capabilities: ['settings:own'],
    settings: { ...defaults, ...settings },
    requests: {
      'status.get': () => answer(),
      'status.refresh': () => {
        if (world.afterRefresh) {
          world.cli = world.afterRefresh
        }
        return answer()
      }
    }
  })
  function answer(): OneCliStatus {
    if (world.broken) {
      throw hostError('unavailable')
    }
    return { cli: world.cli, settings: host.data().settings as unknown as OneCliSettings, last: world.last }
  }
  return host
}

function clean(view: { errors: readonly unknown[]; warnings: readonly unknown[]; refusals: readonly unknown[] }) {
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
}

test('on: the state, a switch that is on, the dashboard link and the launches', async () => {
  const last: OneCliLaunchRecord[] = [
    { agent: 'claude', at: Date.now() - 60_000, action: 'wrap' },
    { agent: 'codex', at: Date.now() - 120_000, action: 'pass', reason: 'workspace-remote' }
  ]
  const view = await mount(panel, { host: hostFor({ cli: signedIn, last }) })

  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.equal(view.valueOf({ type: 'Switch', label: 'Start agents through OneCLI' }), true)
  assert.equal(view.find({ type: 'Link', text: 'Open the OneCLI dashboard' })?.props.href, DASHBOARD_URL)
  const rows = view.findAll({ type: 'ListItem' })
  assert.deepEqual(rows.map((row) => row.label), ['Claude Code', 'Codex'])
  assert.equal(rows[0].props.description, 'Went through OneCLI')
  assert.equal(rows[1].props.description, 'Did not go through OneCLI. This agent runs on another computer.')
  // One action only: no install button, no command to run.
  assert.equal(view.find({ type: 'Button' }), null)
  assert.equal(view.find({ type: 'Code' }), null)
  clean(view)
  await view.unmount()
})

test('off: turning the switch on saves the setting and shows On', async () => {
  const host = hostFor({ cli: signedIn, last: [] }, { enabled: false })
  const view = await mount(panel, { host })

  assert.ok(view.find({ type: 'Heading', text: 'Off' }))
  assert.equal(view.valueOf({ type: 'Switch' }), false)
  assert.equal(view.find({ type: 'Link' }), null)

  await view.toggle({ type: 'Switch' })

  assert.equal(host.data().settings.enabled, true)
  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.equal(view.valueOf({ type: 'Switch' }), true)
  clean(view)
  await view.unmount()
})

test('on: turning the switch off saves the setting and shows Off', async () => {
  const host = hostFor({ cli: signedIn, last: [] })
  const view = await mount(panel, { host })

  await view.toggle({ type: 'Switch' })

  assert.equal(host.data().settings.enabled, false)
  assert.ok(view.find({ type: 'Heading', text: 'Off' }))
  clean(view)
  await view.unmount()
})

test('a worker that answers with the old position for a moment does not flip the switch back', async () => {
  // The real worker learns of a settings change a moment after it is saved.
  const stale: OneCliStatus = { cli: signedIn, settings: { ...defaults, enabled: false }, last: [] }
  const host = mockHost({
    capabilities: ['settings:own'],
    settings: { ...defaults, enabled: false },
    requests: { 'status.get': stale, 'status.refresh': stale }
  })
  const view = await mount(panel, { host })

  await view.toggle({ type: 'Switch' })

  assert.equal(host.data().settings.enabled, true)
  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.equal(view.valueOf({ type: 'Switch' }), true)
  clean(view)
  await view.unmount()
})

test('a switch that cannot be saved says so and goes back', async () => {
  const world: World = { cli: signedIn, last: [] }
  const host = mockHost({
    capabilities: ['settings:own'],
    settings: { ...defaults, enabled: false },
    results: {
      'settings.set': () => {
        throw hostError('action_failed')
      }
    },
    requests: {
      'status.get': () => ({ cli: world.cli, settings: { ...defaults, enabled: false }, last: [] }),
      'status.refresh': () => ({ cli: world.cli, settings: { ...defaults, enabled: false }, last: [] })
    }
  })
  const view = await mount(panel, { host })

  await view.toggle({ type: 'Switch' })

  assert.ok(view.find({ type: 'Heading', text: 'Off' }))
  assert.equal(view.valueOf({ type: 'Switch' }), false)
  assert.ok(view.find({ type: 'Callout', text: /could not be saved/ }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('not installed: one button, and it opens the install page', async () => {
  const host = hostFor({ cli: missing, last: [] })
  const view = await mount(panel, { host })

  assert.ok(view.find({ type: 'Heading', text: 'OneCLI not installed' }))
  assert.equal(view.find({ type: 'Switch' }), null)

  await view.press({ type: 'Button', text: 'Install OneCLI' })

  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: INSTALL_URL }])
  clean(view)
  await view.unmount()
})

test('sign in needed: the command is shown, and Check again picks up the sign-in', async () => {
  const world: World = { cli: signedOut, last: [], afterRefresh: signedIn }
  const view = await mount(panel, { host: hostFor(world) })

  assert.ok(view.find({ type: 'Heading', text: 'Sign in needed' }))
  assert.equal(view.find({ type: 'Code' })?.text, 'onecli login')
  assert.equal(view.find({ type: 'Switch' }), null)

  await view.press({ type: 'Button', text: 'Check again' })

  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.equal(view.find({ type: 'Code' }), null)
  assert.match(view.find({ type: 'Text', text: /signed in as/ })?.text ?? '', /sam@acme\.com/)
  clean(view)
  await view.unmount()
})

test('not ready: one sentence, no switch, and Check again picks up a fixed setting', async () => {
  const world: World = { cli: notReady, last: [], afterRefresh: signedIn }
  const host = hostFor(world, { vault: 'No Such Vault' })
  const view = await mount(panel, { host })

  assert.ok(view.find({ type: 'Heading', text: 'OneCLI is not ready' }))
  assert.ok(
    view.find({
      type: 'Text',
      text: 'OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.'
    })
  )
  assert.equal(view.find({ type: 'Switch' }), null)
  assert.equal(view.find({ type: 'Code' }), null)
  // Nothing from onecli itself: no path, no vault name, no account.
  assert.equal(view.find({ text: /usr\/local|No Such Vault|sam@acme/ }), null)

  await view.press({ type: 'Button', text: 'Check again' })

  const names = host.callsOf('plugin.request').map((call) => (call as { name: string }).name)
  assert.deepEqual(names, ['status.get', 'status.refresh'])
  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.ok(view.find({ type: 'Switch' }))
  clean(view)
  await view.unmount()
})

test('not ready with routing off still says not ready', async () => {
  const view = await mount(panel, { host: hostFor({ cli: notReady, last: [] }, { enabled: false }) })
  assert.ok(view.find({ type: 'Heading', text: 'OneCLI is not ready' }))
  assert.equal(view.find({ type: 'Switch' }), null)
  clean(view)
  await view.unmount()
})

test('Check again asks the worker to read OneCLI again', async () => {
  const host = hostFor({ cli: signedIn, last: [] })
  const view = await mount(panel, { host })
  const names = () => host.callsOf('plugin.request').map((call) => (call as { name: string }).name)
  assert.deepEqual(names(), ['status.get'])

  await view.press({ type: 'IconButton', label: 'Check again' })

  assert.deepEqual(names(), ['status.get', 'status.refresh'])
  clean(view)
  await view.unmount()
})

test('a worker that does not answer: say so, offer Try again, and recover', async () => {
  const world: World = { cli: signedIn, last: [], broken: true }
  const view = await mount(panel, { host: hostFor(world) })

  assert.ok(view.find({ type: 'Heading', text: 'Could not read the OneCLI status' }))
  assert.equal(view.find({ type: 'Switch' }), null)

  world.broken = false
  await view.press({ type: 'Button', text: 'Try again' })

  assert.ok(view.find({ type: 'Heading', text: 'On' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('no launches yet: one plain line, no empty list', async () => {
  const view = await mount(panel, { host: hostFor({ cli: signedIn, last: [] }) })

  assert.ok(view.find({ type: 'Heading', text: 'Last launches' }))
  assert.ok(view.find({ type: 'Text', text: /No agent has started/ }))
  assert.equal(view.find({ type: 'List' }), null)
  clean(view)
  await view.unmount()
})

test('twenty launches at the same moment all draw', async () => {
  const at = Date.now() - 5_000
  const last: OneCliLaunchRecord[] = Array.from({ length: 20 }, (_, index) =>
    index % 2 === 0
      ? { agent: 'claude', at, action: 'wrap' as const }
      : { agent: 'codex', at, action: 'pass' as const, reason: 'agent-skipped' }
  )
  const view = await mount(panel, { host: hostFor({ cli: signedIn, last }) })

  assert.equal(view.findAll({ type: 'ListItem' }).length, 20)
  clean(view)
  await view.unmount()
})
