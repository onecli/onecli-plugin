// The states of the panel worth looking at. `orca plugin check .` draws the
// panel once per scenario, with no Orca window, and reports what it drew.
// Each scenario answers the panel's two requests itself, so no `onecli`
// command runs and nothing is read from this computer.
import { defineCheck, hostError } from 'orca/testing'
import type { OneCliLaunchRecord, OneCliSettings, OneCliStatus } from './protocol'

const NOW = Date.now()
const minutesAgo = (minutes: number) => NOW - minutes * 60_000

const settings: OneCliSettings = { enabled: true, vault: '', enforce: false, skipAgents: '', cliPath: '' }

const signedIn = {
  found: true,
  path: '/usr/local/bin/onecli',
  version: '3.22.0',
  signedIn: true,
  account: 'sam@acme.com',
  ready: true
}

const fewLaunches: OneCliLaunchRecord[] = [
  { agent: 'claude', at: minutesAgo(2), action: 'wrap' },
  { agent: 'codex', at: minutesAgo(9), action: 'wrap' },
  { agent: 'claude', at: minutesAgo(31), action: 'pass', reason: 'workspace-remote' }
]

// Twenty launches, the most the worker keeps, with every reason the worker can give.
const reasons = [
  'routing-off',
  'agent-skipped',
  'cli-not-found',
  'not-signed-in',
  'not-ready',
  'workspace-unknown',
  'workspace-remote',
  'platform-unsupported',
  'already-under-onecli',
  'command-not-plain',
  'still-starting',
  'a-reason-from-a-newer-worker'
]
const agents = ['claude', 'codex', 'gemini', 'opencode', 'pi']
const fullLaunches: OneCliLaunchRecord[] = Array.from({ length: 20 }, (_, index) => {
  const agent = agents[index % agents.length]
  const at = minutesAgo(3 + index * 17)
  return index % 2 === 0
    ? { agent, at, action: 'wrap' as const }
    : { agent, at, action: 'pass' as const, reason: reasons[((index - 1) / 2) % reasons.length] }
})

function scenario(status: OneCliStatus) {
  return {
    requests: { 'status.get': status, 'status.refresh': status },
    settings: { ...status.settings }
  }
}

export default defineCheck({
  on: scenario({ cli: signedIn, settings, last: fewLaunches }),
  off: scenario({ cli: signedIn, settings: { ...settings, enabled: false }, last: fewLaunches }),
  'sign in needed': scenario({
    cli: { found: true, path: '/usr/local/bin/onecli', version: '3.22.0', signedIn: false, ready: false },
    settings,
    last: [{ agent: 'claude', at: minutesAgo(1), action: 'pass', reason: 'not-signed-in' }]
  }),
  'not ready': scenario({
    cli: { ...signedIn, ready: false },
    settings: { ...settings, vault: 'Old Team Vault' },
    last: [{ agent: 'claude', at: minutesAgo(1), action: 'pass', reason: 'not-ready' }]
  }),
  'not ready, routing off': scenario({
    cli: { ...signedIn, ready: false },
    settings: { ...settings, enabled: false, vault: 'Old Team Vault' },
    last: []
  }),
  'not installed': scenario({
    cli: { found: false, signedIn: false, ready: false },
    settings,
    last: [{ agent: 'codex', at: minutesAgo(4), action: 'pass', reason: 'cli-not-found' }]
  }),
  'not installed, path set in settings': scenario({
    cli: { found: false, signedIn: false, ready: false },
    settings: { ...settings, cliPath: '/opt/tools/onecli' },
    last: []
  }),
  'no launches yet': scenario({ cli: signedIn, settings, last: [] }),
  'full launch list': scenario({ cli: signedIn, settings, last: fullLaunches }),
  'worker does not answer': {
    requests: {
      'status.get': () => {
        throw hostError('unavailable')
      },
      'status.refresh': () => {
        throw hostError('unavailable')
      }
    }
  }
})
