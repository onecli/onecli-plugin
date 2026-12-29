// Runs plugins/herdr/onecli.sh against a fake `onecli` and a fake `herdr` on a
// temporary PATH, and checks what the script asked Herdr to do. Nothing here
// runs the real onecli, the real herdr or a real agent.
//
//   node --test plugins/herdr/tests/onecli.test.mjs

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(pluginDir, 'onecli.sh')
const INSTALL_URL = 'https://onecli.sh/docs/cli/onecli-cli#install'
// Eight spaces go in front of every typed line.
const SPACES = ' '.repeat(8)

// macOS /bin/sh always, and dash where it is installed (the /bin/sh of Debian and Ubuntu).
const shells = ['/bin/sh', ...['/bin/dash', '/usr/bin/dash'].filter((path) => existsSync(path)).slice(0, 1)]

const FAKE_ONECLI = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_ONECLI_LOG"
mode=\${FAKE_ONECLI:-ready}
case "$1" in
  whoami)
    [ "$mode" = hang ] && exec sleep 30
    [ "$mode" = hangchild ] && { sleep 6; exit 0; }
    [ "$mode" = signedout ] && exit 2
    [ "$mode" = whoerr ] && exit 1
    [ "$mode" = notjson ] && { echo 'hello'; exit 0; }
    [ "$mode" = noemail ] && { echo '{}'; exit 0; }
    echo '{"email":"sam@acme.com"}'
    exit 0 ;;
  run)
    [ "$2" = "--dry-run" ] || { echo "REAL RUN" >> "$FAKE_ONECLI_LOG"; exit 9; }
    [ "$mode" = notready ] && exit 1
    echo 'would start'
    exit 0 ;;
esac
exit 0
`

// The split and process-info answers are the ones Herdr 0.9.5 gave, with the
// ids and paths changed.
//   FAKE_HERDR_SPLIT=fail     the split is refused
//   FAKE_HERDR_SPLIT=noid     the split answers without a pane id
//   FAKE_HERDR_READ=changing  the new pane shows new text at every look
//   FAKE_HERDR_RUN=fail       typing into the pane is refused
//   FAKE_HERDR_FRONT=...      what is in front in the new pane, see the list in the fake
//   FAKE_HERDR_OLD=show       the pane in the state file still runs onecli.sh show
//   FAKE_HERDR_POPUP=busy     a popup cannot open, a split pane can
//   FAKE_HERDR_POPUP=never    no message pane can open
//   FAKE_HERDR_TOAST=on       notifications are shown
const FAKE_HERDR = `#!/bin/sh
line=
for arg in "$@"; do line="$line|$arg"; done
printf '%s\\n' "$line" >> "$FAKE_HERDR_LOG"
case "$1 $2" in
  "pane split")
    [ "\${FAKE_HERDR_SPLIT:-ok}" = fail ] && { echo '{"error":{"code":"not_found"}}' >&2; exit 1; }
    [ "\${FAKE_HERDR_SPLIT:-ok}" = noid ] && { echo '{"result":{"type":"pane_split"}}'; exit 0; }
    echo '{"id":"cli:pane:split","result":{"pane":{"agent_status":"unknown","cwd":"/tmp/x","focused":false,"foreground_cwd":"/tmp/x","pane_id":"w1:p7","revision":0,"scroll":{"max_offset_from_bottom":0,"offset_from_bottom":0,"viewport_rows":38},"tab_id":"w1:t1","terminal_id":"term_1","workspace_id":"w1"},"type":"pane_split"}}' ;;
  "pane read")
    if [ "\${FAKE_HERDR_READ:-still}" = changing ]; then wc -l < "$FAKE_HERDR_LOG"; else echo 'pane$ '; fi ;;
  "pane run")
    [ "\${FAKE_HERDR_RUN:-ok}" = fail ] && { echo '{"error":{"code":"not_found"}}' >&2; exit 1; }
    case "$4" in *codex) echo codex ;; *) echo claude ;; esac > "$FAKE_HERDR_LOG.agent"
    echo '{"result":{"type":"ok"}}' ;;
  "pane process-info")
    if [ "$4" != w1:p7 ]; then
      # A pane other than the new agent pane: the message pane kept in the state file.
      if [ "\${FAKE_HERDR_OLD:-gone}" = show ]; then procs='{"argv":[],"argv0":"sh","cmdline":"/bin/sh /opt/plugins/onecli/onecli.sh show","cwd":"/tmp/x","name":"sh","pid":9}'
      else procs='{"argv":["-zsh"],"argv0":"zsh","cmdline":"-zsh","cwd":"/tmp/x","name":"zsh","pid":9}'; fi
    else
      # No program is started here beyond this script: a run can look 120 times.
      agent=claude; looks=0
      [ -f "$FAKE_HERDR_LOG.agent" ] && read -r agent < "$FAKE_HERDR_LOG.agent"
      [ -f "$FAKE_HERDR_LOG.looks" ] && read -r looks < "$FAKE_HERDR_LOG.looks"
      looks=$((looks + 1)); echo "$looks" > "$FAKE_HERDR_LOG.looks"
      front=\${FAKE_HERDR_FRONT:-script}
      [ "$front" = late ] && { if [ "$looks" -ge 3 ]; then front=plain; else front=onecli; fi; }
      [ "$front" = slow ] && { if [ "$looks" -ge 30 ]; then front=plain; else front=onecli; fi; }
      [ "$front" = slowscript ] && { if [ "$looks" -ge 25 ]; then front=script; else front=onecliscript; fi; }
      [ "$front" = slowshell ] && { if [ "$looks" -ge 30 ]; then front=plain; else front=shell; fi; }
      case "$front" in
        plain) lines="$agent" ;;
        path) lines="/opt/bin/$agent --resume" ;;
        script) lines="sleep 8|/bin/sh /opt/bin/$agent" ;;
        node) lines="node --no-warnings /opt/lib/bin/$agent --verbose" ;;
        env) lines="/usr/bin/env /opt/lib/bin/$agent" ;;
        onecli) lines="/opt/bin/onecli run -- $agent" ;;
        onecliscript) lines="/bin/sh /opt/bin/onecli run -- $agent" ;;
        helper) lines="sleep 25|/bin/sh /opt/bin/$agent-helper" ;;
        lookalikes) lines="node /home/sam/.$agent/tools/update.js|/opt/$agent/bin/tool --watch|vim $agent.md|grep $agent notes.txt|tail -f /var/log/$agent|/bin/sh /opt/bin/build.sh $agent|/opt/bin/onecli exec -- $agent|$agent-helper|/opt/bin/x$agent|-zsh" ;;
        *) lines="-zsh" ;;
      esac
      procs=; old_ifs=$IFS; IFS='|'
      for one in $lines; do procs="$procs\${procs:+,}{\\"argv\\":[],\\"argv0\\":\\"x\\",\\"cmdline\\":\\"$one\\",\\"cwd\\":\\"/tmp/claude codex\\",\\"name\\":\\"x\\",\\"pid\\":2}"; done
      IFS=$old_ifs
    fi
    echo '{"id":"cli:pane:process_info","result":{"process_info":{"foreground_process_group_id":2,"foreground_processes":['"$procs"'],"pane_id":"'"$4"'","shell_pid":1},"type":"pane_process_info"}}' ;;
  "plugin pane")
    case "\${FAKE_HERDR_POPUP:-ok}:$3:$line" in
      never:open:*|busy:open:*"|--placement|popup|"*) echo '{"error":{"code":"ui_busy","message":"a popup pane is already open"}}' >&2; exit 1 ;;
    esac
    case "$3:$line" in
      close:*) echo '{"id":"cli:plugin","result":{"type":"ok"}}' ;;
      *"|--placement|split|"*) echo '{"id":"cli:plugin","result":{"plugin_pane":{"entrypoint":"message","pane":{"agent_status":"unknown","cwd":"/tmp/x","focused":false,"label":"OneCLI","pane_id":"w1:p9","revision":0,"scroll":{"viewport_rows":38},"tab_id":"w1:t1","workspace_id":"w1"},"plugin_id":"onecli"},"type":"plugin_pane_opened"}}' ;;
      *) echo '{"id":"cli:plugin","result":{"type":"ok"}}' ;;
    esac ;;
  "notification show")
    if [ "\${FAKE_HERDR_TOAST:-off}" = on ]; then
      echo '{"id":"cli:notification:show","result":{"shown":true,"type":"notification_show"}}'
    else
      echo '{"id":"cli:notification:show","result":{"reason":"disabled","shown":false,"type":"notification_show"}}'
    fi ;;
esac
exit 0
`

function program(folder, name, text = '#!/bin/sh\nexit 0\n') {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, name)
  writeFileSync(path, text)
  chmodSync(path, 0o755)
  return path
}

// The fake programs are written once for each mix of programs and used by
// every run that asks for that mix. macOS checks a new program the first time
// it runs, which took most of a second for each run when every run wrote its own.
const sets = new Map()
const setsRoot = mkdtempSync(join(tmpdir(), 'onecli-herdr-bin-'))
process.on('exit', () => rmSync(setsRoot, { recursive: true, force: true }))

function programs(options) {
  const have = options.have ?? ['onecli', 'claude', 'codex']
  const elsewhere = options.elsewhere ?? []
  const otherName = options.otherName ?? 'other'
  const key = JSON.stringify([have, elsewhere, otherName])
  if (!sets.has(key)) {
    const root = join(setsRoot, String(sets.size))
    const bin = join(root, 'bin')
    const other = join(root, otherName)
    mkdirSync(bin, { recursive: true })
    mkdirSync(other, { recursive: true })
    const herdr = program(join(root, 'herdr-bin'), 'herdr', FAKE_HERDR)
    for (const name of have) program(bin, name, name === 'onecli' ? FAKE_ONECLI : undefined)
    for (const name of elsewhere) program(other, name, name === 'onecli' ? FAKE_ONECLI : undefined)
    sets.set(key, { bin, other, herdr })
  }
  return sets.get(key)
}

/**
 * One run of the script. `have` names the programs on PATH; `elsewhere` names
 * the ones in a folder that is not on PATH but is one of the usual folders.
 */
function run(shell, action, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'onecli-herdr-'))
  try {
    const { bin, other, herdr } = programs(options)
    const project = join(root, 'my project')
    mkdirSync(project, { recursive: true })
    const stateDir = join(root, 'state')
    const tmpDir = join(root, 'tmp')
    mkdirSync(stateDir)
    mkdirSync(tmpDir)
    // One kept file for each Herdr session: the name ends in the cksum of the socket path.
    const socket = options.socket ?? '/run/herdr/sessions/one/herdr.sock'
    const keptName = `message-pane.${spawnSync('cksum', { input: socket, encoding: 'utf8' }).stdout.split(' ')[0]}`
    for (const [name, id] of Object.entries(options.keptBefore ?? {})) writeFileSync(join(stateDir, name), `${id}\n`)
    if (options.oldMessagePane) writeFileSync(join(stateDir, keptName), `${options.oldMessagePane}\n`)
    const herdrLog = join(root, 'herdr.log')
    const onecliLog = join(root, 'onecli.log')
    const context = options.context ?? {
      workspace_id: 'w1',
      focused_pane_id: 'w1:p1',
      focused_pane_cwd: project,
      invocation_source: 'cli'
    }
    const result = spawnSync(shell, [script, action], {
      cwd: pluginDir,
      encoding: 'utf8',
      timeout: 20000,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: join(root, 'home'),
        HERDR_BIN_PATH: herdr,
        HERDR_PLUGIN_ID: 'onecli',
        HERDR_PANE_ID: 'w1:p1',
        HERDR_PLUGIN_STATE_DIR: stateDir,
        HERDR_SOCKET_PATH: socket,
        TMPDIR: tmpDir,
        HERDR_PLUGIN_CONTEXT_JSON: JSON.stringify(context),
        ONECLI_HERDR_FOLDERS: other,
        // No waiting between two looks at the new pane.
        ONECLI_HERDR_STEP: '0',
        FAKE_HERDR_LOG: herdrLog,
        FAKE_ONECLI_LOG: onecliLog,
        ...(options.env ?? {})
      }
    })
    const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [])
    const calls = read(herdrLog).map((line) => line.split('|').slice(1))
    const find = (...words) => calls.filter((call) => words.every((word, index) => call[index] === word))
    const linesOf = (window) =>
      window.filter((word) => word.startsWith('ONECLI_HERDR_LINE_')).map((word) => word.replace(/^[^=]*=/, '')).filter(Boolean)
    const windows = find('plugin', 'pane', 'open')
    const stateFile = join(stateDir, keptName)
    return {
      keptName,
      // Every kept file and what is in it.
      keptAll: Object.fromEntries(readdirSync(stateDir).sort().map((name) => [name, readFileSync(join(stateDir, name), 'utf8')])),
      // What the script keeps: the id of its message pane, or nothing.
      kept: existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : null,
      // Anything left in the temporary folder.
      leftInTmp: readdirSync(tmpDir),
      closes: find('plugin', 'pane', 'close'),
      looks: calls.filter((call) => call[0] === 'pane' && call[1] === 'process-info' && call[3] === 'w1:p7').length,
      bin,
      project,
      other,
      code: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls,
      names: calls.map((call) => `${call[0]} ${call[1]}`),
      onecli: read(onecliLog),
      splits: find('pane', 'split'),
      runs: find('pane', 'run'),
      toasts: find('notification', 'show'),
      windows,
      // How each message window was asked to open, in order.
      placements: windows.map((window) => window[window.indexOf('--placement') + 1]),
      // The lines the first message window was asked to show.
      lines: windows[0] ? linesOf(windows[0]) : [],
      lastLines: windows.length ? linesOf(windows[windows.length - 1]) : []
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function startedNothing(result) {
  assert.deepEqual(result.splits, [], 'no pane was opened')
  assert.deepEqual(result.runs, [], 'nothing was typed')
  assert.doesNotMatch(result.stdout, /Started/)
}

function neverRanForReal(result) {
  assert.ok(!result.onecli.includes('REAL RUN'), 'the script never runs onecli run without --dry-run')
  for (const call of result.onecli) {
    assert.match(call, /^(whoami --fields email|run --dry-run -- \S+)$/)
  }
}

// The rule the script must agree with, as written in plugins/orca/worker/launch.ts.
function orcaSaysInside(env) {
  const loopback = (host) =>
    host === 'localhost' ||
    (/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host.startsWith('127.') : host === '[::1]' || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host))
  const proxy = (value) => {
    if (!value) return false
    let url, user, password
    try {
      url = new URL(value)
      user = decodeURIComponent(url.username)
      password = decodeURIComponent(url.password)
    } catch {
      return false
    }
    if ((user === 'onecli' || /^service-[A-Za-z0-9_-]{1,128}$/.test(user)) && loopback(url.hostname)) return true
    return user.startsWith('oc_agent_') || password.startsWith('oc_agent_')
  }
  return Boolean(env.ONECLI_RUN_SESSION) || env.ONECLI_GATEWAY === 'true' || proxy(env.HTTPS_PROXY) || proxy(env.https_proxy)
}

// GATEWAY_CASES of plugins/orca/tests/worker/launch.test.mjs, and the two
// ONECLI_RUN_SESSION cases from the same file.
const ORCA_CASES = [
  {},
  { ONECLI_RUN_SESSION: '' },
  { ONECLI_RUN_SESSION: '127.0.0.1:50123' },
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

for (const shell of shells) {
  const t = (name, fn) => test(`${shell}: ${name}`, fn)

  t('1 and 7: a new pane next to the focused one, in its folder, starts the checked onecli by its full path', () => {
    const result = run(shell, 'claude')
    assert.equal(result.code, 0)
    assert.deepEqual(result.splits, [
      ['pane', 'split', 'w1:p1', '--direction', 'right', '--focus', '--cwd', result.project]
    ])
    // Eight spaces in front, then the full path of the onecli that was checked.
    assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}${result.bin}/onecli run -- claude`]])
    assert.deepEqual(result.windows, [])
    assert.equal(result.stdout, 'Started Claude Code through OneCLI.\n')
    assert.equal(result.stderr, '')
    neverRanForReal(result)
    assert.ok(result.onecli.some((call) => /^run --dry-run -- .*\/claude$/.test(call)))
  })

  t('7: the codex action starts codex', () => {
    const result = run(shell, 'codex')
    assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}${result.bin}/onecli run -- codex`]])
    assert.equal(result.stdout, 'Started Codex through OneCLI.\n')
    neverRanForReal(result)
  })

  t('7: types only after two looks at the new pane show the same text, then checks the agent', () => {
    const result = run(shell, 'claude')
    assert.deepEqual(result.names, ['pane split', 'pane read', 'pane read', 'pane run', 'pane process-info'])
    assert.match(result.runs[0][3], /^ {8}\S/)
  })

  t('7: a pane that keeps drawing is typed into after 15 looks', () => {
    const result = run(shell, 'claude', { env: { FAKE_HERDR_READ: 'changing' } })
    assert.equal(result.names.filter((name) => name === 'pane read').length, 15)
    assert.equal(result.runs.length, 1)
    assert.equal(result.stdout, 'Started Claude Code through OneCLI.\n')
  })

  t('7: an agent that takes a moment to come to the front still counts as started', () => {
    const result = run(shell, 'claude', { env: { FAKE_HERDR_FRONT: 'late' } })
    assert.equal(result.looks, 3)
    assert.equal(result.stdout, 'Started Claude Code through OneCLI.\n')
    assert.deepEqual(result.windows, [])
  })

  t('the agent is in front only when the program itself is the agent', () => {
    // What Herdr listed in the live run with the real onecli: one program, `claude`.
    for (const front of ['plain', 'path', 'script', 'node', 'env']) {
      for (const agent of ['claude', 'codex']) {
        const result = run(shell, agent, { env: { FAKE_HERDR_FRONT: front } })
        assert.match(result.stdout, /^Started (Claude Code|Codex) through OneCLI\.\n$/, `${front} ${agent}`)
        assert.equal(result.looks, 1, front)
      }
    }
    // The agent's name in a helper's name, a folder, a file or an argument is not the agent.
    for (const front of ['helper', 'lookalikes']) {
      const result = run(shell, 'claude', { env: { FAKE_HERDR_FRONT: front } })
      assert.equal(result.lines[0], 'Claude Code is not running', front)
      assert.doesNotMatch(result.stdout, /Started/, front)
      assert.equal(result.looks, 20, front)
    }
    const codex = run(shell, 'codex', { env: { FAKE_HERDR_FRONT: 'helper' } })
    assert.equal(codex.lines[0], 'Codex is not running')
  })

  t('a slow start: while onecli run is in front the script keeps looking, and reports Started', () => {
    for (const [front, looks] of [['slow', 30], ['slowscript', 25]]) {
      const result = run(shell, 'claude', { env: { FAKE_HERDR_FRONT: front } })
      assert.equal(result.looks, looks)
      assert.equal(result.stdout, 'Started Claude Code through OneCLI.\n')
      assert.deepEqual(result.windows, [])
    }
  })

  t('a slow shell is not onecli getting ready: 20 looks, then the words that are true either way', () => {
    const result = run(shell, 'claude', { env: { FAKE_HERDR_FRONT: 'slowshell' } })
    assert.equal(result.looks, 20)
    assert.deepEqual(result.lines, [
      'Claude Code is not running',
      `Look at the new pane. If it has not started there, type ${result.bin}/onecli run -- claude`
    ])
  })

  t('1: onecli not on PATH but in a usual folder is typed as its full path', () => {
    const result = run(shell, 'claude', { have: ['claude'], elsewhere: ['onecli'] })
    assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}${result.other}/onecli run -- claude`]])
  })

  t('1: a full path with a space in it is typed in single quotes', () => {
    const result = run(shell, 'claude', { have: ['claude'], elsewhere: ['onecli'], otherName: 'other bin' })
    assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}'${result.other}/onecli' run -- claude`]])
  })

  t('onecli run that never becomes the agent: 120 looks, never says Started, and says what to type', () => {
    for (const front of ['onecliscript']) {
      const result = run(shell, 'claude', { env: { FAKE_HERDR_FRONT: front } })
      assert.equal(result.code, 0)
      assert.equal(result.runs.length, 1)
      assert.equal(result.looks, 120)
      assert.deepEqual(result.lines, [
        'Claude Code is taking a long time to start',
        `Look at the new pane. If it does not start there, type ${result.bin}/onecli run -- claude`
      ])
      assert.doesNotMatch(result.stdout, /Started|is not running/)
      assert.equal(result.stdout, `${result.lines.join('\n')}\n`)
    }
  })

  t('the typing was refused, or the new pane has no id: is not running, not "No pane was opened"', () => {
    for (const env of [{ FAKE_HERDR_RUN: 'fail' }, { FAKE_HERDR_SPLIT: 'noid' }]) {
      const result = run(shell, 'codex', { env })
      assert.equal(result.lines[0], 'Codex is not running')
      assert.doesNotMatch(result.stdout, /Started|No pane was opened/)
    }
  })

  t('Herdr refusing the split says no pane was opened and types nothing', () => {
    const result = run(shell, 'claude', { env: { FAKE_HERDR_SPLIT: 'fail' } })
    assert.deepEqual(result.runs, [])
    assert.deepEqual(result.lines, ['No pane was opened', 'Herdr could not open a new pane. Open a workspace, then try again.'])
    assert.doesNotMatch(result.stdout, /Started/)
  })

  t('2: onecli not found says so with the install address and starts nothing', () => {
    const result = run(shell, 'claude', { have: ['claude', 'codex'] })
    assert.equal(result.code, 0)
    assert.deepEqual(result.lines, ['OneCLI is not installed', `Install it from ${INSTALL_URL}, then try again.`])
    startedNothing(result)
    assert.deepEqual(result.onecli, [])
  })

  t('3: whoami ending with 2 says to run onecli login and starts nothing', () => {
    const result = run(shell, 'claude', { env: { FAKE_ONECLI: 'signedout' } })
    assert.deepEqual(result.lines, ['Sign in needed', 'Run onecli login in a terminal, then try again.'])
    startedNothing(result)
    assert.deepEqual(result.onecli, ['whoami --fields email'])
  })

  t('3: any other whoami failure is "OneCLI did not answer", not a sign-in', () => {
    for (const mode of ['whoerr', 'notjson']) {
      const result = run(shell, 'claude', { env: { FAKE_ONECLI: mode } })
      assert.deepEqual(result.lines, ['OneCLI did not answer', 'Check your connection, then try again.'], mode)
      startedNothing(result)
    }
  })

  t('3: an onecli that gives no answer in time is stopped, and nothing is left running', () => {
    // 7.31 is a time no other program on this computer sleeps for.
    const result = run(shell, 'codex', { env: { FAKE_ONECLI: 'hang', ONECLI_HERDR_TIMEOUT: '1' } })
    assert.deepEqual(result.lines, ['OneCLI did not answer', 'Check your connection, then try again.'])
    startedNothing(result)
    assert.equal(result.stderr, '')
    const quick = run(shell, 'status', { env: { ONECLI_HERDR_TIMEOUT: '7.31' } })
    assert.equal(quick.stderr, '', 'no "Terminated" line in what Herdr logs')
    assert.equal(spawnSync('pgrep', ['-f', '^sleep 7.31$']).status, 1, 'no sleep is left behind')
    assert.deepEqual(result.leftInTmp, [])
    assert.deepEqual(quick.leftInTmp, [])
  })

  t('3: the time limit holds when onecli has a child program that keeps running', () => {
    const before = Date.now()
    const result = run(shell, 'status', { env: { FAKE_ONECLI: 'hangchild', ONECLI_HERDR_TIMEOUT: '1' } })
    assert.ok(Date.now() - before < 4000, `took ${Date.now() - before} ms with a 1 second limit`)
    assert.equal(result.lines[0], 'OneCLI did not answer')
    assert.deepEqual(result.leftInTmp, [])
  })

  t('4: signed in but the dry run fails says OneCLI could not start and starts nothing', () => {
    const result = run(shell, 'codex', { env: { FAKE_ONECLI: 'notready' } })
    assert.deepEqual(result.lines, [
      'OneCLI is not ready',
      'OneCLI could not start. Run onecli run --dry-run -- codex in a terminal to see why.'
    ])
    startedNothing(result)
    neverRanForReal(result)
  })

  t('5: the agent is not installed says so and starts nothing', () => {
    const claude = run(shell, 'claude', { have: ['onecli', 'codex'] })
    assert.deepEqual(claude.lines, ['Claude Code is not installed', 'Install Claude Code on this computer, then try again.'])
    startedNothing(claude)
    const codex = run(shell, 'codex', { have: ['onecli', 'claude'] })
    assert.deepEqual(codex.lines, ['Codex is not installed', 'Install Codex on this computer, then try again.'])
    startedNothing(codex)
  })

  t('4 comes before 5: not ready wins over a missing agent', () => {
    const result = run(shell, 'claude', { have: ['onecli'], env: { FAKE_ONECLI: 'notready' } })
    assert.equal(result.lines[0], 'OneCLI is not ready')
  })

  t('6: already inside OneCLI starts the plain agent and says so', () => {
    const inside = [
      { ONECLI_RUN_SESSION: 'abc' },
      { https_proxy: 'http://service-build_1:x@localhost:18080/' },
      { HTTPS_PROXY: 'https://x:oc_agent_abc@gateway.acme.com:8443' }
    ]
    for (const env of inside) {
      const result = run(shell, 'claude', { env })
      assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}claude`]], JSON.stringify(Object.keys(env)))
      assert.deepEqual(result.lines, [
        'Claude Code already runs through OneCLI',
        'Herdr was started inside OneCLI, so the agent started without a second one.'
      ])
      // Nothing of the proxy address is passed on or printed.
      assert.ok(!JSON.stringify(result.calls).includes('oc_agent_'))
      assert.ok(!result.stdout.includes('oc_agent_'))
    }
  })

  t('6: inside OneCLI and the agent is not running: says so, with the plain word to type', () => {
    const result = run(shell, 'claude', { env: { ONECLI_GATEWAY: 'true', FAKE_HERDR_FRONT: 'shell' } })
    assert.deepEqual(result.lines, ['Claude Code is not running', 'Look at the new pane. If it has not started there, type claude'])
  })

  t('6: a notification Herdr shows is enough, the window stays closed', () => {
    const result = run(shell, 'codex', { env: { ONECLI_RUN_SESSION: 'abc', FAKE_HERDR_TOAST: 'on' } })
    assert.deepEqual(result.runs, [['pane', 'run', 'w1:p7', `${SPACES}codex`]])
    assert.equal(result.toasts.length, 1)
    assert.equal(result.toasts[0][2], 'Codex already runs through OneCLI')
    assert.deepEqual(result.windows, [])
  })

  t('6: the rule agrees with every case in the Orca plugin tests', () => {
    for (const env of ORCA_CASES) {
      const result = run(shell, 'claude', { env })
      const typed = result.runs[0][3]
      assert.equal(typed === `${SPACES}claude`, orcaSaysInside(env), JSON.stringify(env))
      if (typed !== `${SPACES}claude`) assert.equal(typed, `${SPACES}${result.bin}/onecli run -- claude`)
    }
  })

  t('a folder Herdr wrote with a backslash is left for Herdr to pick', () => {
    const result = run(shell, 'claude', {
      context: { focused_pane_id: 'w1:p2', focused_pane_cwd: '/tmp/a "quoted" folder' }
    })
    assert.deepEqual(result.splits, [['pane', 'split', 'w1:p2', '--direction', 'right', '--focus']])
    assert.equal(result.runs.length, 1)
  })

  t('no pane in the context falls back to HERDR_PANE_ID', () => {
    const result = run(shell, 'claude', { context: { invocation_source: 'cli' } })
    assert.deepEqual(result.splits, [['pane', 'split', 'w1:p1', '--direction', 'right', '--focus']])
  })

  t('a window Herdr cannot open now becomes a notification when Herdr shows it', () => {
    const result = run(shell, 'claude', { env: { FAKE_ONECLI: 'signedout', FAKE_HERDR_POPUP: 'busy', FAKE_HERDR_TOAST: 'on' } })
    assert.deepEqual(result.toasts, [
      ['notification', 'show', 'Sign in needed', '--body', 'Run onecli login in a terminal, then try again.']
    ])
    assert.deepEqual(result.placements, ['popup'])
    startedNothing(result)
  })

  t('window busy and notifications off: the message opens as a pane, so it is never lost', () => {
    const result = run(shell, 'claude', { env: { FAKE_ONECLI: 'signedout', FAKE_HERDR_POPUP: 'busy' } })
    assert.deepEqual(result.names, ['plugin pane', 'notification show', 'plugin pane'])
    assert.deepEqual(result.placements, ['popup', 'split'])
    assert.deepEqual(result.lastLines, ['Sign in needed', 'Run onecli login in a terminal, then try again.'])
    assert.deepEqual(result.splits, [])
    // Split from the person's pane, in its folder, and the person's pane keeps the focus.
    assert.deepEqual(result.windows[1].slice(0, 13), [
      'plugin', 'pane', 'open', '--plugin', 'onecli', '--entrypoint', 'message', '--placement', 'split',
      '--no-focus', '--target-pane', 'w1:p1', '--cwd'
    ])
    assert.equal(result.windows[1][13], result.project)
    assert.ok(!result.windows[1].includes('--focus'))
    // The id of the pane is kept, so the next message can close it first.
    assert.equal(result.kept, 'w1:p9\n')
    const status = run(shell, 'status', { env: { FAKE_HERDR_POPUP: 'busy' } })
    assert.deepEqual(status.placements, ['popup', 'split'])
    assert.equal(status.lastLines[0], 'Ready')
  })

  t('one message pane at most: the old one is closed first, only while it still shows our window', () => {
    const env = { FAKE_ONECLI: 'signedout', FAKE_HERDR_POPUP: 'busy' }
    const still = run(shell, 'claude', { env: { ...env, FAKE_HERDR_OLD: 'show' }, oldMessagePane: 'w1:p4' })
    assert.deepEqual(still.names, ['plugin pane', 'notification show', 'pane process-info', 'plugin pane', 'plugin pane'])
    assert.deepEqual(still.closes, [['plugin', 'pane', 'close', 'w1:p4']])
    assert.equal(still.kept, 'w1:p9\n')
    // The id now belongs to another pane (a shell): it is left alone.
    const gone = run(shell, 'claude', { env, oldMessagePane: 'w1:p4' })
    assert.deepEqual(gone.closes, [])
    assert.deepEqual(gone.placements, ['popup', 'split'])
    assert.equal(gone.kept, 'w1:p9\n')
    // Something that is not a pane id in the file is never passed to Herdr.
    const odd = run(shell, 'claude', { env, oldMessagePane: 'w1:p4; rm -rf x' })
    assert.deepEqual(odd.closes, [])
    assert.ok(!odd.names.includes('pane process-info'))
  })

  t('one message pane for each Herdr session: each keeps and closes only its own', () => {
    const env = { FAKE_ONECLI: 'signedout', FAKE_HERDR_POPUP: 'busy', FAKE_HERDR_OLD: 'show' }
    const one = run(shell, 'claude', { env, socket: '/run/herdr/sessions/one/herdr.sock' })
    const two = run(shell, 'claude', { env, socket: '/run/herdr/sessions/two words; $(x)/herdr.sock' })
    assert.notEqual(one.keptName, two.keptName)
    for (const name of [one.keptName, two.keptName]) assert.match(name, /^message-pane\.[0-9]+$/)
    assert.deepEqual(Object.keys(two.keptAll), [two.keptName])
    // Session two has a pane open and its file says so. Session one leaves both alone.
    const next = run(shell, 'claude', {
      env,
      socket: '/run/herdr/sessions/one/herdr.sock',
      oldMessagePane: 'w1:p4',
      keptBefore: { [two.keptName]: 'w1:p5', 'message-pane': 'w1:p6' }
    })
    assert.deepEqual(next.closes, [['plugin', 'pane', 'close', 'w1:p4']])
    assert.equal(next.keptAll[one.keptName], 'w1:p9\n')
    assert.equal(next.keptAll[two.keptName], 'w1:p5\n')
    assert.equal(next.keptAll['message-pane'], 'w1:p6\n')
  })

  t('the popup opens: no pane, nothing kept', () => {
    const result = run(shell, 'claude', { env: { FAKE_ONECLI: 'signedout' } })
    assert.deepEqual(result.placements, ['popup'])
    assert.equal(result.kept, null)
    assert.deepEqual(result.closes, [])
  })

  t('nothing can open: the words are still in the log, and the action ends with 0', () => {
    const result = run(shell, 'claude', { env: { FAKE_ONECLI: 'signedout', FAKE_HERDR_POPUP: 'never' } })
    assert.equal(result.code, 0)
    assert.equal(result.stdout, 'Sign in needed\nRun onecli login in a terminal, then try again.\n')
  })

  t('status: ready, with the account and both agents', () => {
    const result = run(shell, 'status')
    assert.equal(result.code, 0)
    assert.equal(result.stderr, '')
    assert.deepEqual(result.lines, [
      'Ready',
      'Signed in as sam@acme.com. Start an agent with one of the two OneCLI actions.',
      'Claude Code: installed. Codex: installed.'
    ])
    assert.deepEqual(result.windows[0].slice(0, 9), [
      'plugin', 'pane', 'open', '--plugin', 'onecli', '--entrypoint', 'message', '--placement', 'popup'
    ])
    assert.deepEqual(result.splits, [])
    neverRanForReal(result)
  })

  t('status: ready without an email from onecli', () => {
    const result = run(shell, 'status', { have: ['onecli', 'codex'], env: { FAKE_ONECLI: 'noemail' } })
    assert.deepEqual(result.lines, [
      'Ready',
      'Start an agent with one of the two OneCLI actions.',
      'Claude Code: not installed. Codex: installed.'
    ])
  })

  t('status: ready with no agent installed says to install one', () => {
    const result = run(shell, 'status', { have: ['onecli'] })
    assert.deepEqual(result.lines, [
      'Ready',
      'Install Claude Code or Codex to start an agent.',
      'Claude Code: not installed. Codex: not installed.'
    ])
  })

  t('status: sign in needed', () => {
    const result = run(shell, 'status', { env: { FAKE_ONECLI: 'signedout' } })
    assert.deepEqual(result.lines, [
      'Sign in needed',
      'Run onecli login in a terminal.',
      'Claude Code: installed. Codex: installed.'
    ])
  })

  t('status: OneCLI did not answer', () => {
    const result = run(shell, 'status', { env: { FAKE_ONECLI: 'whoerr' } })
    assert.deepEqual(result.lines, [
      'OneCLI did not answer',
      'Check your connection, then try again.',
      'Claude Code: installed. Codex: installed.'
    ])
  })

  t('status: OneCLI is not installed', () => {
    const result = run(shell, 'status', { have: [] })
    assert.deepEqual(result.lines, [
      'OneCLI is not installed',
      `Install it from ${INSTALL_URL}`,
      'Claude Code: not installed. Codex: not installed.'
    ])
  })

  t('status: OneCLI is not ready', () => {
    const result = run(shell, 'status', { have: ['onecli', 'claude'], env: { FAKE_ONECLI: 'notready' } })
    assert.deepEqual(result.lines, [
      'OneCLI is not ready',
      'OneCLI could not start. Run onecli run --dry-run -- claude in a terminal to see why.',
      'Claude Code: installed. Codex: not installed.'
    ])
  })

  t('show prints the lines it was given and waits for Enter', () => {
    const result = spawnSync(shell, [script, 'show'], {
      encoding: 'utf8',
      input: '\n',
      env: { PATH: '/usr/bin:/bin', ONECLI_HERDR_LINE_1: 'Ready', ONECLI_HERDR_LINE_2: 'Second line.', ONECLI_HERDR_LINE_3: '' }
    })
    assert.equal(result.status, 0)
    assert.equal(result.stdout, '\n  Ready\n  Second line.\n\n  Press Enter to close. ')
  })

  t('an unknown word is a usage error', () => {
    const result = spawnSync(shell, [script, 'gemini'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    assert.equal(result.status, 2)
  })
}

test('the manifest names the three actions, the window and this script', () => {
  const manifest = readFileSync(join(pluginDir, 'herdr-plugin.toml'), 'utf8')
  assert.match(manifest, /^id = "onecli"$/m)
  assert.match(manifest, /^name = "OneCLI"$/m)
  assert.match(manifest, /^version = "0\.1\.0"$/m)
  assert.match(manifest, /^platforms = \["linux", "macos"\]$/m)
  const actions = [...manifest.matchAll(/\[\[actions\]\]\nid = "([^"]+)"\ntitle = "([^"]+)"\ncontexts = [^\n]+\ncommand = \["\/bin\/sh", "onecli\.sh", "([^"]+)"\]/g)]
  assert.deepEqual(
    actions.map((match) => [match[1], match[2], match[3]]),
    [
      ['claude', 'Start Claude Code through OneCLI', 'claude'],
      ['codex', 'Start Codex through OneCLI', 'codex'],
      ['status', 'OneCLI status', 'status']
    ]
  )
  assert.match(manifest, /\[\[panes\]\]\nid = "message"/)
  // The window names the script by its full path: it may open in the person's own folder.
  assert.match(manifest, /command = \["\/bin\/sh", "-c", "exec \/bin\/sh \\"\$HERDR_PLUGIN_ROOT\/onecli\.sh\\" show"\]/)
  assert.doesNotMatch(manifest, /\[\[(build|startup|events)\]\]/)
})

test('no em dash and no bash-only syntax in what Herdr installs', () => {
  for (const name of ['onecli.sh', 'herdr-plugin.toml', 'README.md']) {
    const text = readFileSync(join(pluginDir, name), 'utf8')
    assert.ok(!text.includes('\u2014'), `${name} has an em dash`)
  }
  const text = readFileSync(script, 'utf8')
  assert.doesNotMatch(text, /(^|\s)\[\[\s|^\s*local\s|^\s*function\s|<<<|\$\{[A-Za-z_]+\[|&>|^\s*source\s/m)
})
