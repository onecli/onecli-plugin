// The OneCLI panel. Top to bottom: the state in one line, the one thing to do
// in that state, then the last agent launches.
//
// It asks the plugin's worker for everything (status.get, status.refresh) and
// writes one setting (`enabled`). The words and the state logic live in
// ./words, which is tested without Orca.
import {
  atom,
  Badge,
  Button,
  Callout,
  Code,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  settings,
  shell,
  Stack,
  Switch,
  Text,
  update,
  type PanelContext
} from 'orca'
import type { OneCliStatus } from './protocol'
import { launchLine, panelState, WORDS, type PanelAction, type PanelState } from './words'

const status = atom<OneCliStatus | null>(null)
/** The last read failed: the worker did not answer. */
const readFailed = atom(false)
/** The switch could not be saved. */
const saveFailed = atom(false)
const busy = atom(false)

// How often the open panel asks again, so a new launch shows without a click.
// status.get answers from what the worker already holds: it runs no command.
const POLL_MS = 5000

let latest = 0

async function load(name: 'status.get' | 'status.refresh'): Promise<void> {
  const current = ++latest
  if (name === 'status.refresh') {
    set(busy, true)
  }
  try {
    const next = await plugin.request(name, {}, { timeoutMs: 15_000 })
    // A newer request replaces this one.
    if (current === latest) {
      set(status, next)
      set(readFailed, false)
    }
  } catch {
    if (current === latest) {
      set(readFailed, true)
    }
  } finally {
    if (current === latest) {
      set(busy, false)
    }
  }
}

async function setRouting(on: boolean): Promise<void> {
  set(saveFailed, false)
  // Show the new position at once; the read below confirms it.
  update(status, (previous) =>
    previous ? { ...previous, settings: { ...previous.settings, enabled: on } } : previous
  )
  let saved = false
  try {
    await settings.set('enabled', on)
    saved = true
  } catch {
    set(saveFailed, true)
  }
  await load('status.get')
  if (saved) {
    // The worker hears about the change a moment later, so its answer can still hold the old
    // position. The setting was saved: keep showing it. The next read agrees.
    update(status, (previous) =>
      previous ? { ...previous, settings: { ...previous.settings, enabled: on } } : previous
    )
  }
}

function openLink(url: string): void {
  // Orca opens it in the browser, and asks first for an address it has not opened before.
  // A refusal changes nothing here: the button stays, to press again.
  shell.openExternal(url).catch(() => {})
}

export function setup(ctx: PanelContext) {
  void load('status.get')
  // The switch can also change from Orca's Settings or the "turn routing on or off" command.
  ctx.subscriptions.push(
    settings.onDidChange(({ key }) => {
      if (key === 'enabled' || key === 'cliPath') {
        void load('status.get')
      }
      // A new vault or enforce setting has to be tried by OneCLI before it counts.
      if (key === 'vault' || key === 'enforce') {
        void load('status.refresh')
      }
    })
  )
  const timer = setInterval(() => {
    if (read(ctx.visible) && !read(busy)) {
      void load('status.get')
    }
  }, POLL_MS)
  return () => clearInterval(timer)
}

function StateLine({ state }: { state: PanelState }) {
  return (
    <Stack gap="xs">
      <Row gap="sm" align="center" justify="between">
        <Row gap="sm" align="center">
          <Heading level={1}>{state.title}</Heading>
          {state.kind === 'on' ? <Badge tone="success">OneCLI</Badge> : null}
        </Row>
        <IconButton
          icon="refresh"
          label={WORDS.checkAgain}
          variant="ghost"
          disabled={read(busy)}
          onPress={() => void load('status.refresh')}
        />
      </Row>
      <Text muted>{state.detail}</Text>
    </Stack>
  )
}

function Action({ action }: { action: PanelAction }) {
  if (action.kind === 'link') {
    return (
      <Button variant="solid" icon="open-external" onPress={() => openLink(action.url)}>
        {action.label}
      </Button>
    )
  }
  if (action.kind === 'check') {
    return (
      <Button variant="solid" icon="refresh" disabled={read(busy)} onPress={() => void load('status.refresh')}>
        {action.label}
      </Button>
    )
  }
  if (action.kind === 'command') {
    return (
      <Stack gap="xs">
        <Text>{action.label}</Text>
        <Code block>{action.command}</Code>
        <Button variant="outline" icon="refresh" disabled={read(busy)} onPress={() => void load('status.refresh')}>
          {WORDS.checkAgain}
        </Button>
      </Stack>
    )
  }
  return (
    <Stack gap="sm">
      <Switch label={action.label} checked={action.checked} onChange={(on) => void setRouting(on)} />
      {action.link ? <Link href={action.link.url}>{action.link.label}</Link> : null}
    </Stack>
  )
}

function Launches({ last }: { last: OneCliStatus['last'] }) {
  if (last.length === 0) {
    return (
      <Stack gap="xs">
        <Heading level={2}>{WORDS.launchesTitle}</Heading>
        <Text muted>{WORDS.launchesEmpty}</Text>
      </Stack>
    )
  }
  return (
    <Stack gap="xs">
      <Heading level={2}>{WORDS.launchesTitle}</Heading>
      <List label={WORDS.launchesTitle}>
        {last.map((record, index) => {
          const line = launchLine(record)
          return (
            <ListItem
              key={`${record.at}-${index}`}
              title={line.agent}
              description={line.text}
              icon={line.through ? 'check' : 'info'}
            >
              <Text size="xs" muted>
                <RelativeTime at={line.at} />
              </Text>
            </ListItem>
          )
        })}
      </List>
    </Stack>
  )
}

export default function Panel() {
  const current = read(status)
  if (current === null) {
    // Nothing read yet: either still asking, or the worker did not answer.
    if (!read(readFailed)) {
      return <Text muted>{WORDS.loading}</Text>
    }
    return (
      <Stack gap="sm">
        <Heading level={1}>{WORDS.readFailedTitle}</Heading>
        <Text muted>{WORDS.readFailedDetail}</Text>
        <Button variant="solid" icon="refresh" onPress={() => void load('status.refresh')}>
          {WORDS.tryAgain}
        </Button>
      </Stack>
    )
  }
  const state = panelState(current)
  return (
    <Stack gap="lg">
      <Stack gap="md">
        <StateLine state={state} />
        <Action action={state.action} />
      </Stack>
      <Launches last={current.last} />
      {read(saveFailed) ? <Callout tone="warning">{WORDS.saveFailed}</Callout> : null}
      {read(readFailed) ? (
        <Callout tone="warning" title={WORDS.readFailedTitle}>
          {WORDS.readFailedDetail}
        </Callout>
      ) : null}
    </Stack>
  )
}
