// Unit tests for the panel's wording and state logic (src/words.ts).
// Run with Node 22.18 or later, which loads .ts files by stripping their types:
//   node --test plugins/orca/tests/panel/
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PASS_REASONS, STILL_STARTING } from '../../src/protocol.ts'
import {
  STILL_STARTING_REASON,
  STILL_STARTING_WORDS,
  DASHBOARD_URL,
  INSTALL_URL,
  LOGIN_COMMAND,
  NOT_READY_WORDS,
  REASON_WORDS,
  UNKNOWN_REASON_WORDS,
  WORDS,
  agentName,
  launchLine,
  panelState,
  reasonWords
} from '../../src/words.ts'

function status(overrides = {}) {
  return {
    cli: { found: true, path: '/usr/local/bin/onecli', version: '3.22.0', signedIn: true, account: 'sam@acme.com', ready: true, ...overrides.cli },
    settings: { enabled: true, vault: '', enforce: false, skipAgents: '', cliPath: '', ...overrides.settings },
    last: overrides.last ?? []
  }
}

test('on: a switch that is on, and a link to the dashboard', () => {
  const state = panelState(status())
  assert.equal(state.kind, 'on')
  assert.equal(state.title, 'On')
  assert.equal(state.tone, 'success')
  assert.match(state.detail, /sam@acme\.com/)
  assert.deepEqual(state.action, {
    kind: 'switch',
    label: 'Start agents through OneCLI',
    checked: true,
    link: { label: 'Open the OneCLI dashboard', url: DASHBOARD_URL }
  })
})

test('on, with no account name: the line still reads well', () => {
  const state = panelState(status({ cli: { account: undefined } }))
  assert.equal(state.detail, 'Agents started in a terminal go through OneCLI. Chat agents do not.')
})

test('off: a switch that is off, and nothing else', () => {
  const state = panelState(status({ settings: { enabled: false } }))
  assert.equal(state.kind, 'off')
  assert.equal(state.title, 'Off')
  assert.deepEqual(state.action, { kind: 'switch', label: 'Start agents through OneCLI', checked: false })
})

test('sign in needed: the command to run', () => {
  const state = panelState(status({ cli: { signedIn: false, account: undefined } }))
  assert.equal(state.kind, 'sign-in')
  assert.equal(state.title, 'Sign in needed')
  assert.equal(state.action.kind, 'command')
  assert.equal(state.action.command, 'onecli login')
  assert.equal(state.action.command, LOGIN_COMMAND)
})

test('not installed: a link to the install page', () => {
  const state = panelState(status({ cli: { found: false, signedIn: false, path: undefined, version: undefined, account: undefined } }))
  assert.equal(state.kind, 'not-installed')
  assert.equal(state.title, 'OneCLI not installed')
  assert.deepEqual(state.action, { kind: 'link', label: 'Install OneCLI', url: INSTALL_URL })
  assert.doesNotMatch(state.detail, /settings/)
})

test('not installed, with a path set in settings: says the path is the problem', () => {
  const state = panelState(status({ cli: { found: false, signedIn: false }, settings: { cliPath: '/opt/onecli' } }))
  assert.equal(state.kind, 'not-installed')
  assert.match(state.detail, /path in this plugin’s settings/)
})

test('the first thing that blocks routing wins', () => {
  // Not installed beats signed out and beats the switch.
  assert.equal(panelState(status({ cli: { found: false, signedIn: false }, settings: { enabled: false } })).kind, 'not-installed')
  // Signed out beats the switch, on or off.
  assert.equal(panelState(status({ cli: { signedIn: false }, settings: { enabled: false } })).kind, 'sign-in')
  assert.equal(panelState(status({ cli: { signedIn: false }, settings: { enabled: true } })).kind, 'sign-in')
  // Not installed and signed out both beat not ready.
  assert.equal(panelState(status({ cli: { found: false, signedIn: false, ready: false } })).kind, 'not-installed')
  assert.equal(panelState(status({ cli: { signedIn: false, ready: false } })).kind, 'sign-in')
  // Not ready beats the switch, on or off.
  assert.equal(panelState(status({ cli: { ready: false }, settings: { enabled: false } })).kind, 'not-ready')
  assert.equal(panelState(status({ cli: { ready: false }, settings: { enabled: true } })).kind, 'not-ready')
})

test('not ready: one plain sentence and a Check again button', () => {
  const state = panelState(status({ cli: { ready: false }, settings: { vault: 'No Such Vault' } }))
  assert.equal(state.kind, 'not-ready')
  assert.equal(state.title, 'OneCLI is not ready')
  assert.equal(state.detail, 'OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.')
  assert.equal(state.detail, NOT_READY_WORDS)
  assert.equal(state.tone, 'warning')
  assert.deepEqual(state.action, { kind: 'check', label: 'Check again' })
  // No path, no account, no vault name and nothing onecli printed.
  assert.doesNotMatch(JSON.stringify(state), /\/usr\/local|sam@acme|No Such Vault/)
  assert.equal(
    launchLine({ agent: 'claude', at: 1, action: 'pass', reason: 'not-ready' }).text,
    'Did not go through OneCLI. OneCLI could not start with these settings. Check the vault name in the plugin\u2019s settings.'
  )
})

test('a worker that does not say whether OneCLI is ready is taken at its word on the rest', () => {
  assert.equal(panelState(status({ cli: { ready: undefined } })).kind, 'on')
})

test('every state has a title, one sentence and one action', () => {
  const states = [
    panelState(status()),
    panelState(status({ settings: { enabled: false } })),
    panelState(status({ cli: { ready: false } })),
    panelState(status({ cli: { signedIn: false } })),
    panelState(status({ cli: { found: false, signedIn: false } }))
  ]
  assert.deepEqual(states.map((state) => state.kind), ['on', 'off', 'not-ready', 'sign-in', 'not-installed'])
  for (const state of states) {
    assert.ok(state.title.length > 0 && state.title.length <= 24, state.title)
    assert.match(state.detail, /\.$/)
    assert.ok(state.action.label.length > 0)
  }
})

test('the links are the real OneCLI addresses, over https', () => {
  assert.equal(INSTALL_URL, 'https://onecli.sh/docs/cli/onecli-cli#install')
  assert.equal(DASHBOARD_URL, 'https://app.onecli.sh')
})

test('every reason the worker can give has plain words', () => {
  assert.deepEqual(Object.keys(REASON_WORDS).sort(), Object.keys(PASS_REASONS).sort())
  const seen = new Set()
  for (const [reason, words] of Object.entries(REASON_WORDS)) {
    assert.equal(reasonWords(reason), words)
    // One reason carries what to do next, so it is longer than the rest.
    assert.ok(words.length >= 10 && words.length <= (reason === 'not-ready' ? 100 : 60), `${reason}: ${words}`)
    assert.match(words, /^[A-Z]/, `${reason} starts with a capital`)
    assert.doesNotMatch(words, /[.!]$/, `${reason} has no closing mark (the row adds it)`)
    assert.ok(!seen.has(words), `${reason} repeats another reason's words`)
    seen.add(words)
  }
})

test('the two reasons a person meets first read as the brief asks', () => {
  assert.equal(reasonWords('workspace-remote'), 'This agent runs on another computer')
  assert.equal(reasonWords('not-signed-in'), 'OneCLI is not signed in on this computer')
})

test('a launch before the first reading of OneCLI has its own words', () => {
  assert.equal(STILL_STARTING_REASON, STILL_STARTING)
  assert.equal(reasonWords(STILL_STARTING), STILL_STARTING_WORDS)
  assert.equal(
    launchLine({ agent: 'claude', at: 1, action: 'pass', reason: STILL_STARTING }).text,
    'Did not go through OneCLI. OneCLI was still being checked when it started.'
  )
})

test('an unknown or missing reason still gets words', () => {
  assert.equal(reasonWords('something-new'), UNKNOWN_REASON_WORDS)
  assert.equal(reasonWords(undefined), UNKNOWN_REASON_WORDS)
  // Names every object has are not reasons.
  assert.equal(reasonWords('toString'), UNKNOWN_REASON_WORDS)
  assert.equal(reasonWords('constructor'), UNKNOWN_REASON_WORDS)
})

test('nothing a person reads uses jargon, an em dash or a shout', () => {
  const state = (overrides) => panelState(status(overrides))
  const texts = [
    ...Object.values(REASON_WORDS),
    UNKNOWN_REASON_WORDS,
    STILL_STARTING_WORDS,
    ...Object.values(WORDS),
    ...[state(), state({ settings: { enabled: false } }), state({ cli: { ready: false } }), state({ cli: { signedIn: false } }), state({ cli: { found: false } }), state({ cli: { found: false }, settings: { cliPath: '/x' } })]
      .flatMap((s) => [s.title, s.detail, s.action.label, s.action.link?.label ?? ''])
  ]
  for (const text of texts) {
    assert.doesNotMatch(text, /[—–]/, text)
    assert.doesNotMatch(text, /!/, text)
    assert.doesNotMatch(text, /\b(hostId|WSL|SSH|env|PATH|hook|wrap|proxy|argv|null|undefined)\b/, text)
  }
})

test('a launch that went through OneCLI', () => {
  assert.deepEqual(launchLine({ agent: 'claude', at: 1000, action: 'wrap' }), {
    agent: 'Claude Code',
    at: 1000,
    through: true,
    text: 'Went through OneCLI'
  })
})

test('a launch that did not, with its reason', () => {
  assert.deepEqual(launchLine({ agent: 'codex', at: 2000, action: 'pass', reason: 'workspace-remote' }), {
    agent: 'Codex',
    at: 2000,
    through: false,
    text: 'Did not go through OneCLI. This agent runs on another computer.'
  })
})

test('every reason makes a full row', () => {
  for (const reason of Object.keys(PASS_REASONS)) {
    const line = launchLine({ agent: 'claude', at: 1, action: 'pass', reason })
    assert.match(line.text, /\.$/)
    assert.equal(line.through, reason === 'already-under-onecli', reason)
    assert.ok(line.text.startsWith(line.through ? 'Went through OneCLI. ' : 'Did not go through OneCLI. '), line.text)
  }
})

test('a launch left alone with no reason given', () => {
  const line = launchLine({ agent: 'claude', at: 1, action: 'pass' })
  assert.equal(line.through, false)
  assert.equal(line.text, 'Did not go through OneCLI. It was left unchanged.')
})

test('agent names', () => {
  assert.equal(agentName('claude'), 'Claude Code')
  assert.equal(agentName('codex'), 'Codex')
  assert.equal(agentName('some-new-agent'), 'some-new-agent')
  assert.equal(agentName(''), 'Agent')
  assert.equal(agentName('constructor'), 'constructor')
})
