// Tests for the launch decision (worker/launch.ts). No Orca, no network, and
// never the real `onecli`: where a shell is needed, the "onecli" it runs is a
// small script in a temporary folder that only writes down its arguments.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  PASS_REASON_IDS,
  decideLaunch,
  gatewayActive,
  quoteWord,
  readCommandLine,
  runFlags
} from '../../worker/launch.ts'
import { PASS_REASONS } from '../../src/protocol.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = '/Users/dana/.local/bin/onecli'

/** A launch that wraps. Each test changes one thing. */
function input(change = {}) {
  const base = {
    event: { agent: 'claude', workspaceId: 'repo-1::/Users/dana/acme', command: 'claude', env: {} },
    settings: { enabled: true, vault: '', enforce: false, skipAgents: '' },
    cli: { path: CLI, signedIn: true, ready: true },
    workspace: { hostId: 'local', path: '/Users/dana/acme' },
    platform: 'darwin'
  }
  return {
    ...base,
    ...change,
    event: { ...base.event, ...change.event },
    settings: { ...base.settings, ...change.settings }
  }
}

const wrap = (command) => ({ action: 'wrap', command })
const pass = (reason) => ({ action: 'pass', reason })

// ---------------------------------------------------------------------------
// Wrap
// ---------------------------------------------------------------------------

test('wraps a plain command with the full path of onecli', () => {
  assert.deepEqual(decideLaunch(input()), wrap(`${CLI} run -- claude`))
  assert.deepEqual(decideLaunch(input({ platform: 'linux' })), wrap(`${CLI} run -- claude`))
})

test('a workspace with no recorded host counts as this computer', () => {
  assert.deepEqual(
    decideLaunch(input({ workspace: { hostId: null, path: '/Users/dana/notes' } })),
    wrap(`${CLI} run -- claude`)
  )
})

test('adds --vault and --enforce only when set', () => {
  assert.deepEqual(
    decideLaunch(input({ settings: { vault: 'Production' } })),
    wrap(`${CLI} run --vault Production -- claude`)
  )
  assert.deepEqual(
    decideLaunch(input({ settings: { enforce: true } })),
    wrap(`${CLI} run --enforce -- claude`)
  )
  assert.deepEqual(
    decideLaunch(input({ settings: { vault: '  Production  ', enforce: true } })),
    wrap(`${CLI} run --vault Production --enforce -- claude`)
  )
  assert.deepEqual(
    decideLaunch(input({ settings: { vault: '   ' } })),
    wrap(`${CLI} run -- claude`)
  )
})

test('quotes a vault name and a path that hold spaces or quotes', () => {
  assert.deepEqual(
    decideLaunch(input({ settings: { vault: "Dana's vault" } })),
    wrap(`${CLI} run --vault 'Dana'"'"'s vault' -- claude`)
  )
  assert.deepEqual(
    decideLaunch(input({ cli: { path: '/Users/dana cohen/bin/onecli', signedIn: true, ready: true } })),
    wrap(`'/Users/dana cohen/bin/onecli' run -- claude`)
  )
})

test('keeps the command text exactly, apart from outer spaces', () => {
  const commands = [
    'claude',
    "claude 'fix the failing test'",
    "claude '--' 'what does $HOME hold; and `this` | that?'",
    "codex -c disable_paste_burst=true 'add a README'",
    'kiro-cli chat --tui',
    'opencode2 --standalone',
    'hermes --tui',
    'acli rovodev run',
    'dsh-tui .',
    'orca claude-teams',
    "claude --model opus 'it'\"'\"'s broken'",
    "claude 'line one\nline two'",
    '/opt/homebrew/bin/claude --dangerously-skip-permissions',
    '~/bin/claude',
    'claude --add-dir $HOME/acme',
    'claude "a b" c\\ d'
  ]
  for (const command of commands) {
    assert.deepEqual(
      decideLaunch(input({ event: { command } })),
      wrap(`${CLI} run -- ${command}`),
      command
    )
  }
  assert.deepEqual(
    decideLaunch(input({ event: { command: '  claude  ' } })),
    wrap(`${CLI} run -- claude`)
  )
})

// ---------------------------------------------------------------------------
// Pass, one reason at a time
// ---------------------------------------------------------------------------

test('passes when routing is off', () => {
  assert.deepEqual(decideLaunch(input({ settings: { enabled: false } })), pass('routing-off'))
})

test('passes an agent on the skip list', () => {
  for (const skipAgents of ['claude', 'codex, claude', ' Codex ,CLAUDE,', 'gemini,,claude']) {
    assert.deepEqual(decideLaunch(input({ settings: { skipAgents } })), pass('agent-skipped'), skipAgents)
  }
  for (const skipAgents of ['codex', 'claude-agent-teams', 'cl', ',', '']) {
    assert.equal(decideLaunch(input({ settings: { skipAgents } })).action, 'wrap', skipAgents)
  }
})

test('passes on Windows, and on anything that is not macOS or Linux', () => {
  assert.deepEqual(decideLaunch(input({ platform: 'win32' })), pass('platform-unsupported'))
  assert.deepEqual(decideLaunch(input({ platform: 'freebsd' })), pass('platform-unsupported'))
})

test('passes when onecli was not found', () => {
  assert.deepEqual(decideLaunch(input({ cli: null })), pass('cli-not-found'))
  // A path that is not a full path, or holds a line break, is not one to type into a shell.
  for (const path of ['', 'onecli', './onecli', '/usr/bin/one\ncli']) {
    assert.deepEqual(decideLaunch(input({ cli: { path, signedIn: true } })), pass('cli-not-found'), path)
  }
})

test('passes when this computer is not signed in', () => {
  assert.deepEqual(decideLaunch(input({ cli: { path: CLI, signedIn: false } })), pass('not-signed-in'))
  // Not signed in comes first, whatever the trial run said.
  assert.deepEqual(decideLaunch(input({ cli: { path: CLI, signedIn: false, ready: true } })), pass('not-signed-in'))
})

test('passes when a trial run with these settings did not succeed', () => {
  assert.deepEqual(decideLaunch(input({ cli: { path: CLI, signedIn: true, ready: false } })), pass('not-ready'))
  // Only a clear yes counts.
  for (const ready of [undefined, null, 'true', 1]) {
    assert.deepEqual(decideLaunch(input({ cli: { path: CLI, signedIn: true, ready } })), pass('not-ready'))
  }
  assert.deepEqual(
    decideLaunch(input({ cli: { path: CLI, signedIn: true, ready: false }, settings: { vault: 'No Such Vault' } })),
    pass('not-ready')
  )
})

test('runFlags gives the flags of a wrap, one argument each', () => {
  assert.deepEqual(runFlags({}), [])
  assert.deepEqual(runFlags({ vault: '  ', enforce: false }), [])
  assert.deepEqual(runFlags({ vault: ' Team Vault ', enforce: true }), ['--vault', 'Team Vault', '--enforce'])
  assert.deepEqual(runFlags({ vault: 7, enforce: 'yes' }), [])
  assert.deepEqual(runFlags(undefined), [])
  // The wrap types exactly these.
  const decision = decideLaunch(input({ settings: { vault: 'Team Vault', enforce: true } }))
  assert.equal(decision.command, `${CLI} run --vault 'Team Vault' --enforce -- claude`)
})

test('passes when the workspace is not known', () => {
  assert.deepEqual(decideLaunch(input({ event: { workspaceId: null } })), pass('workspace-unknown'))
  assert.deepEqual(decideLaunch(input({ workspace: null })), pass('workspace-unknown'))
})

test('passes when the workspace is on another host or inside WSL', () => {
  const remote = [
    { hostId: 'ssh:build-box', path: '/home/dana/acme' },
    { hostId: 'runtime:ubuntu', path: '/home/dana/acme' },
    { hostId: 'Local', path: '/Users/dana/acme' },
    { hostId: '', path: '/Users/dana/acme' },
    { hostId: 'local', path: '\\\\wsl.localhost\\Ubuntu\\home\\dana\\acme' },
    { hostId: 'local', path: '\\\\WSL.LOCALHOST\\Ubuntu\\home\\dana\\acme' },
    { hostId: null, path: '\\\\wsl$\\Ubuntu\\home\\dana\\acme' },
    { hostId: null, path: '//wsl.localhost/Ubuntu/home/dana/acme' },
    { hostId: null, path: '//WSL.localhost/Ubuntu/home/dana/acme' }
  ]
  for (const workspace of remote) {
    assert.deepEqual(decideLaunch(input({ workspace })), pass('workspace-remote'), JSON.stringify(workspace))
  }
})

test('passes a command that already runs under OneCLI', () => {
  const commands = [
    'onecli run -- claude',
    'onecli run --vault Production -- claude',
    `${CLI} run -- claude`,
    '~/.local/bin/onecli run --enforce -- codex',
    'onecli exec -- curl https://api.example.com',
    'onecli'
  ]
  for (const command of commands) {
    assert.deepEqual(decideLaunch(input({ event: { command } })), pass('already-under-onecli'), command)
  }
  // The words "onecli run" inside a prompt are not a launch under OneCLI.
  assert.equal(decideLaunch(input({ event: { command: "claude 'how do I use onecli run?'" } })).action, 'wrap')
  assert.equal(decideLaunch(input({ event: { command: 'onecli-helper claude' } })).action, 'wrap')
})

test('passes when the launch environment says the agent runs under OneCLI', () => {
  const envs = [
    { ONECLI_RUN_SESSION: '127.0.0.1:50123' },
    { ONECLI_GATEWAY: 'true' },
    { HTTPS_PROXY: 'http://onecli@127.0.0.1:50123' },
    { https_proxy: 'http://x:oc_agent_abc@gateway.example.com:8080' }
  ]
  for (const env of envs) {
    assert.deepEqual(decideLaunch(input({ event: { env } })), pass('already-under-onecli'), Object.keys(env)[0])
  }
  for (const env of [{}, { ONECLI_RUN_SESSION: '' }, { ONECLI_GATEWAY: '1' }, { HTTPS_PROXY: 'http://proxy.acme.com:3128' }]) {
    assert.equal(decideLaunch(input({ event: { env } })).action, 'wrap', JSON.stringify(env))
  }
})

// Lines Orca itself builds (see the report for where in its source), and
// lines a person can put in an agent's command setting.
const NOT_PLAIN_COMMANDS = [
  '',
  '   ',
  // Orca: a draft for Pi or OMP, with the clean-up of the draft variable after it.
  'pi; command test -n "$fish_pid" && set --erase -g ORCA_PI_PREFILL; command test -z "$fish_pid" && unset ORCA_PI_PREFILL; true',
  // Orca: a start in a subfolder, and a start with variables removed or set.
  "cd '/Users/dana/acme/api' && claude",
  'env -u CLAUDECODE claude',
  'FOO=1 claude',
  'ANTHROPIC_MODEL=opus FOO=2 claude --verbose',
  'PATH+=:/x claude',
  // PowerShell's call operator, should it ever reach a POSIX decision.
  "& 'C:\\Program Files\\claude.exe'",
  // Operators and substitutions.
  'claude; rm -rf /',
  'claude && echo done',
  'claude || true',
  'claude | tee log',
  'claude > out.txt',
  'claude < in.txt',
  'claude &',
  '(claude)',
  'claude $(cat prompt.txt)',
  'claude `cat prompt.txt`',
  'claude "$(cat prompt.txt)"',
  'claude "`cat prompt.txt`"',
  'claude # a comment',
  'claude\nrm -rf /',
  'claude \\\n --verbose',
  'claude \\',
  'claude\u0003',
  // Quotes that never close.
  "claude 'unfinished",
  'claude "unfinished',
  'claude "ends with a backslash\\',
  // A first word that is not a program this function can name.
  '$AGENT --verbose',
  '"claude" --verbose',
  "'claude'",
  'cl*ude',
  '\\claude',
  '-claude',
  // Shell words, and programs that change the environment of what they start.
  'exec claude',
  'command claude',
  'eval claude',
  'source ~/.zshrc',
  '. ~/.zshrc',
  'sudo claude',
  'time claude',
  'nohup claude',
  'if true',
  '{ claude',
  '[ -x claude ]',
  '! claude'
]

test('passes a command that is not one plain command line', () => {
  for (const command of NOT_PLAIN_COMMANDS) {
    assert.deepEqual(decideLaunch(input({ event: { command } })), pass('command-not-plain'), JSON.stringify(command))
  }
})

test('passes when the vault name holds a line break', () => {
  assert.deepEqual(
    decideLaunch(input({ settings: { vault: 'Prod\nrm -rf /' } })),
    pass('command-not-plain')
  )
})

test('readCommandLine names the program of a plain line', () => {
  assert.deepEqual(readCommandLine(" claude 'x' "), { plain: true, text: "claude 'x'", program: 'claude' })
  assert.deepEqual(readCommandLine('a;b'), { plain: false })
  assert.deepEqual(readCommandLine(undefined), { plain: false })
})

// ---------------------------------------------------------------------------
// The order of reasons: the one a person can act on first comes first.
// ---------------------------------------------------------------------------

test('reasons come in a fixed order', () => {
  const everythingWrong = {
    event: { agent: 'claude', workspaceId: null, command: 'cd x && onecli run -- claude', env: { ONECLI_GATEWAY: 'true' } },
    settings: { enabled: false, skipAgents: 'claude' },
    cli: null,
    workspace: null,
    platform: 'win32'
  }
  const steps = [
    ['routing-off', { settings: { enabled: true, skipAgents: 'claude' } }],
    ['agent-skipped', { settings: { enabled: true, skipAgents: '' } }],
    ['platform-unsupported', { platform: 'darwin' }],
    ['already-under-onecli', { event: { env: {} } }],
    ['cli-not-found', { cli: { path: CLI, signedIn: false } }],
    ['not-signed-in', { cli: { path: CLI, signedIn: true, ready: false } }],
    ['not-ready', { cli: { path: CLI, signedIn: true, ready: true } }],
    ['workspace-unknown', { event: { workspaceId: 'w' }, workspace: { hostId: 'ssh:a', path: '/x' } }],
    ['workspace-remote', { workspace: { hostId: 'local', path: '/x' } }],
    ['command-not-plain', { event: { command: 'claude' } }]
  ]
  let current = input(everythingWrong)
  for (const [reason, fix] of steps) {
    assert.deepEqual(decideLaunch(current), pass(reason))
    current = {
      ...current,
      ...fix,
      event: { ...current.event, ...fix.event },
      settings: { ...current.settings, ...fix.settings }
    }
  }
  assert.equal(decideLaunch(current).action, 'wrap')
})

test('the reason list is the one the panel has text for', () => {
  assert.deepEqual([...PASS_REASON_IDS].sort(), Object.keys(PASS_REASONS).sort())
  for (const text of Object.values(PASS_REASONS)) {
    assert.ok(text.length > 0 && !text.includes('\u2014'), text)
  }
})

// ---------------------------------------------------------------------------
// Never a deny, never a throw
// ---------------------------------------------------------------------------

function assertDecision(decision, label) {
  assert.ok(decision && typeof decision === 'object', label)
  assert.equal('deny' in decision, false, label)
  if (decision.action === 'wrap') {
    assert.deepEqual(Object.keys(decision).sort(), ['action', 'command'], label)
    assert.equal(typeof decision.command, 'string', label)
    assert.ok(decision.command.length > 0, label)
  } else {
    assert.equal(decision.action, 'pass', label)
    assert.deepEqual(Object.keys(decision).sort(), ['action', 'reason'], label)
    assert.ok(PASS_REASON_IDS.includes(decision.reason), label)
  }
}

test('every combination of inputs ends in wrap or pass', () => {
  const commands = ['claude', "claude 'x'", 'onecli run -- claude', 'FOO=1 claude', 'a; b', '', '\u0000', "'"]
  const settingsList = [
    { enabled: true, vault: '', enforce: false, skipAgents: '' },
    { enabled: false, vault: '', enforce: false, skipAgents: '' },
    { enabled: true, vault: 'Production', enforce: true, skipAgents: 'codex' },
    { enabled: true, vault: "a'b\\c", enforce: true, skipAgents: 'claude' }
  ]
  const clis = [null, { path: CLI, signedIn: true, ready: true }, { path: CLI, signedIn: true, ready: false }, { path: CLI, signedIn: false }, { path: 'onecli', signedIn: true, ready: true }]
  const workspaces = [null, { hostId: 'local', path: '/a' }, { hostId: null, path: '/a' }, { hostId: 'ssh:x', path: '/a' }, { hostId: 'local', path: '\\\\wsl$\\u\\a' }]
  const envs = [{}, { ONECLI_RUN_SESSION: 'x' }]
  let count = 0
  let wraps = 0
  for (const command of commands)
    for (const settings of settingsList)
      for (const cli of clis)
        for (const workspace of workspaces)
          for (const env of envs)
            for (const workspaceId of ['w', null])
              for (const platform of ['darwin', 'linux', 'win32']) {
                const decision = decideLaunch({
                  event: { agent: 'claude', workspaceId, command, env },
                  settings,
                  cli,
                  workspace,
                  platform
                })
                assertDecision(decision, JSON.stringify({ command, settings, cli, workspace, env, workspaceId, platform }))
                count++
                if (decision.action === 'wrap') {
                  wraps++
                  // A wrap only ever adds words in front.
                  assert.ok(decision.command.endsWith(` -- ${command.trim()}`))
                  assert.ok(decision.command.startsWith(`${CLI} run `))
                }
              }
  assert.equal(count, 8 * 4 * 5 * 5 * 2 * 2 * 3)
  assert.ok(wraps > 0)
})

test('broken input ends in pass, not in a throw', () => {
  const broken = [
    undefined,
    null,
    {},
    { event: null },
    { event: {}, settings: {} },
    { event: { command: 42 }, settings: { enabled: true } },
    input({ event: { command: null } }),
    input({ event: { agent: undefined } }),
    input({ event: { env: null } }),
    input({ settings: { skipAgents: null } }),
    input({ settings: { vault: 7 } }),
    input({ cli: { path: 9, signedIn: true } }),
    input({ workspace: { hostId: 'local', path: null } }),
    input({ workspace: 'here' }),
    input({ platform: undefined })
  ]
  for (const value of broken) {
    assertDecision(decideLaunch(value), JSON.stringify(value))
  }
})

test('random command text ends in wrap or pass, and a wrap keeps the text', () => {
  // A small fixed-seed generator, so a failure can be run again.
  let seed = 20261229
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  const pieces = ['claude', 'codex', ' ', ' ', "'", '"', '\\', ';', '&', '|', '$', '(', ')', '`', '\n', '\t', '#', '=', '-', '--', 'x y', '~', '*', '>', '<', 'onecli', 'run', '/', 'é', '😀', '\u0000']
  for (let i = 0; i < 20000; i++) {
    let command = ''
    const length = 1 + Math.floor(next() * 8)
    for (let j = 0; j < length; j++) command += pieces[Math.floor(next() * pieces.length)]
    const decision = decideLaunch(input({ event: { command } }))
    assertDecision(decision, JSON.stringify(command))
    if (decision.action === 'wrap') {
      assert.equal(decision.command, `${CLI} run -- ${command.trim()}`, JSON.stringify(command))
    }
  }
})

// ---------------------------------------------------------------------------
// The same rule as the rest of this repository
// ---------------------------------------------------------------------------

const GATEWAY_CASES = [
  {},
  { ONECLI_GATEWAY: 'true' },
  { ONECLI_GATEWAY: 'TRUE' },
  { ONECLI_GATEWAY: '1' },
  { ONECLI_GATEWAY: '' },
  { HTTPS_PROXY: 'http://onecli@127.0.0.1:50123' },
  { HTTPS_PROXY: 'http://onecli:x@localhost:50123' },
  { HTTPS_PROXY: 'http://onecli@127.9.9.9:1' },
  { HTTPS_PROXY: 'http://onecli@[::1]:50123' },
  { HTTPS_PROXY: 'http://onecli@[::ffff:127.0.0.1]:50123' },
  { HTTPS_PROXY: 'http://onecli@10.0.0.5:50123' },
  { HTTPS_PROXY: 'http://onecli@gateway.example.com:8080' },
  { HTTPS_PROXY: 'http://service-github@127.0.0.1:50123' },
  { HTTPS_PROXY: 'http://service-@127.0.0.1:50123' },
  { HTTPS_PROXY: 'http://service-github@gateway.example.com' },
  { HTTPS_PROXY: 'http://oc_agent_abc@gateway.example.com:8080' },
  { HTTPS_PROXY: 'http://x:oc_agent_abc@gateway.example.com:8080' },
  { HTTPS_PROXY: 'http://x:y@gateway.example.com:8080' },
  { HTTPS_PROXY: 'http://proxy.acme.com:3128' },
  { HTTPS_PROXY: 'not a url' },
  { HTTPS_PROXY: 'http://%zz@127.0.0.1:1' },
  { HTTPS_PROXY: '' },
  { https_proxy: 'http://onecli@127.0.0.1:50123' },
  { https_proxy: 'http://proxy.acme.com:3128' },
  { HTTP_PROXY: 'http://onecli@127.0.0.1:50123' },
  { http_proxy: 'http://onecli@127.0.0.1:50123' },
  { HTTPS_PROXY: 'http://proxy.acme.com:3128', https_proxy: 'http://onecli@127.0.0.1:50123' }
]

test('gatewayActive answers as src/shared/runtime.mts does', async (t) => {
  // The shared file exists in the repository, not in an installed copy of the plugin.
  const shared = join(HERE, '..', '..', '..', '..', 'src', 'shared', 'runtime.mts')
  if (!existsSync(shared)) {
    t.skip('src/shared/runtime.mts is not here (the plugin folder is on its own)')
    return
  }
  const original = await import(pathToFileURL(shared).href)
  let active = 0
  for (const env of GATEWAY_CASES) {
    const expected = original.gatewayActive(env)
    assert.equal(gatewayActive(env), expected, JSON.stringify(env))
    if (expected) active++
  }
  // The cases must exercise both answers, or the comparison proves nothing.
  assert.ok(active >= 8 && GATEWAY_CASES.length - active >= 8, `${active} of ${GATEWAY_CASES.length}`)
})

// ---------------------------------------------------------------------------
// Real shells read the wrapped line as intended
// ---------------------------------------------------------------------------

const tmp = mkdtempSync(join(tmpdir(), 'onecli-orca-launch-'))
after(() => rmSync(tmp, { recursive: true, force: true }))

/** A stand-in for onecli that writes its arguments to a file, one JSON string per line. */
function fakeOnecli(folder) {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, 'onecli')
  const out = join(tmp, 'argv.json')
  writeFileSync(
    path,
    `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)))\n`
  )
  chmodSync(path, 0o755)
  return { path, read: () => JSON.parse(readFileSync(out, 'utf8')) }
}

function shellPath(name) {
  const found = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' })
  return found.status === 0 ? found.stdout.trim() : null
}

const SHELL_CASES = [
  { vault: '', enforce: false, command: 'claude', argv: ['run', '--', 'claude'] },
  {
    vault: "Dana's \\ vault",
    enforce: true,
    command: "claude '--' 'what does $HOME hold; and `this` | that?'",
    argv: ['run', '--vault', "Dana's \\ vault", '--enforce', '--', 'claude', '--', 'what does $HOME hold; and `this` | that?']
  },
  {
    vault: '-odd',
    enforce: false,
    command: "codex -c disable_paste_burst=true 'it'\"'\"'s a \"test\"'",
    argv: ['run', '--vault', '-odd', '--', 'codex', '-c', 'disable_paste_burst=true', 'it\'s a "test"']
  },
  {
    vault: 'Production',
    enforce: false,
    command: "claude 'line one\nline two'",
    argv: ['run', '--vault', 'Production', '--', 'claude', 'line one\nline two']
  }
]

for (const shell of ['sh', 'bash', 'zsh', 'dash', 'fish']) {
  test(`${shell} runs the wrapped line with the intended arguments`, (t) => {
    const bin = shellPath(shell)
    if (!bin) {
      t.skip(`${shell} is not installed`)
      return
    }
    for (const folder of ['plain', "odd folder's \\ name"]) {
      const fake = fakeOnecli(join(tmp, shell, folder))
      for (const { vault, enforce, command, argv } of SHELL_CASES) {
        const decision = decideLaunch(
          input({ cli: { path: fake.path, signedIn: true, ready: true }, settings: { vault, enforce }, event: { command } })
        )
        assert.equal(decision.action, 'wrap', command)
        execFileSync(bin, ['-c', decision.command], { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: tmp } })
        assert.deepEqual(fake.read(), argv, `${shell}: ${decision.command}`)
      }
    }
  })
}

test('quoteWord leaves simple words bare and quotes the rest', () => {
  assert.equal(quoteWord('/usr/local/bin/onecli'), '/usr/local/bin/onecli')
  assert.equal(quoteWord('Production'), 'Production')
  assert.equal(quoteWord(''), "''")
  assert.equal(quoteWord('-x'), "'-x'")
  assert.equal(quoteWord('a b'), "'a b'")
  assert.equal(quoteWord("a'b"), `'a'"'"'b'`)
  assert.equal(quoteWord('a\\b'), `'a'"\\\\"'b'`)
  assert.equal(quoteWord('$HOME'), "'$HOME'")
  assert.equal(quoteWord('~'), "'~'")
})
