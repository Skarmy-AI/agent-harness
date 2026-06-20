import assert from 'node:assert/strict'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { FakeHarness, type Scenario } from '../fake-harness/fakeHarness.ts'
import {
  DEFAULT_CAPABILITIES,
  SocketHarnessServer,
} from '../server/socketServer.ts'
import {
  encodeFrame,
  NdjsonDecoder,
  type WireCommand,
  type WireEvent,
} from '../protocol/wire.ts'

let counter = 0
function socketPath(): string {
  return join(tmpdir(), `skarmy-test-${process.pid}-${Date.now()}-${++counter}.sock`)
}

interface Client {
  send(id: string, payload: WireCommand): void
  events: WireEvent[]
  responses: Map<string, { ok: boolean; result?: unknown; error?: string }>
  close(): void
}

async function connectClient(path: string): Promise<Client> {
  const socket: Socket = connect(path)
  const decoder = new NdjsonDecoder()
  const events: WireEvent[] = []
  const responses = new Map<string, { ok: boolean; result?: unknown; error?: string }>()
  socket.on('data', (chunk) => {
    for (const frame of decoder.push(chunk) as Array<Record<string, unknown>>) {
      if (frame.kind === 'event') events.push(frame.event as WireEvent)
      else if (frame.kind === 'response') {
        responses.set(frame.id as string, {
          ok: frame.ok as boolean,
          result: frame.result,
          error: frame.error as string | undefined,
        })
      }
    }
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve)
    socket.once('error', reject)
  })
  return {
    send: (id, payload) => socket.write(encodeFrame({ kind: 'command', id, payload })),
    events,
    responses,
    close: () => socket.destroy(),
  }
}

async function startServer(scenario: Scenario): Promise<{ server: SocketHarnessServer; path: string }> {
  const path = socketPath()
  const server = new SocketHarnessServer({
    backend: new FakeHarness({ scenario }),
    capabilities: DEFAULT_CAPABILITIES,
    versions: { harnessVersion: '1.2.3', harnessCommitSha: 'abc123' },
  })
  await server.listen(path)
  return { server, path }
}

const waitFor = async (
  pred: () => boolean,
  timeoutMs = 1000,
): Promise<void> => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('SocketHarnessServer over a real unix socket (boundaries.md §2.1)', () => {
  const servers: SocketHarnessServer[] = []
  const clients: Client[] = []
  after(async () => {
    for (const c of clients) c.close()
    for (const s of servers) await s.close()
  })

  it('runs a normal turn: NDJSON commands → responses + wire events', async () => {
    const { server, path } = await startServer('normal')
    servers.push(server)
    const client = await connectClient(path)
    clients.push(client)

    client.send('c1', {
      command: 'start_session',
      sessionId: 's1',
      workspaceDir: '/workspace/project',
      sessionDir: '/var/lib/skarmy/session',
      modelAlias: 'balanced',
    })
    await waitFor(() => client.responses.has('c1'))
    assert.equal(client.responses.get('c1')?.ok, true)
    await waitFor(() => client.events.some((e) => e.type === 'session_started'))
    const started = client.events.find((e) => e.type === 'session_started')
    assert.ok(started && started.type === 'session_started')
    if (started.type === 'session_started') {
      assert.equal(started.harnessCommitSha, 'abc123')
      assert.equal(started.capabilities.streaming, true)
    }

    client.send('c2', { command: 'user_message', text: 'hello' })
    await waitFor(() => client.events.some((e) => e.type === 'run_completed'))

    const types = client.events.map((e) => e.type)
    assert.ok(types.includes('run_started'))
    assert.ok(types.includes('assistant_message_started'))
    assert.ok(types.includes('assistant_text_delta'))
    assert.ok(types.includes('assistant_message_completed'))
    assert.ok(types.includes('run_completed'))
    assert.equal(client.responses.get('c2')?.ok, true)
  })

  it('permission flow round-trips over the socket', async () => {
    const { server, path } = await startServer('permission')
    servers.push(server)
    const client = await connectClient(path)
    clients.push(client)

    client.send('s', {
      command: 'start_session',
      sessionId: 's1',
      workspaceDir: '/w',
      sessionDir: '/v',
      modelAlias: 'balanced',
    })
    await waitFor(() => client.responses.has('s'))
    client.send('m', { command: 'user_message', text: 'write a file' })
    await waitFor(() => client.events.some((e) => e.type === 'permission_requested'))

    const req = client.events.find((e) => e.type === 'permission_requested')
    assert.ok(req && req.type === 'permission_requested')
    if (req.type === 'permission_requested') {
      assert.equal(req.risk, 'high') // FileWrite is high-risk
      client.send('p', {
        command: 'permission_response',
        permissionId: req.permissionId,
        decision: 'allow_once',
      })
    }
    await waitFor(() => client.events.some((e) => e.type === 'run_completed'))
    const types = client.events.map((e) => e.type)
    assert.ok(types.includes('permission_resolved'))
    assert.ok(types.includes('tool_call_started'))
    assert.ok(types.includes('tool_call_completed'))
    assert.ok(types.includes('tool_result'))
  })

  it('health returns capabilities; checkpoint returns a descriptor', async () => {
    const { server, path } = await startServer('checkpoint')
    servers.push(server)
    const client = await connectClient(path)
    clients.push(client)

    client.send('h', { command: 'health' })
    await waitFor(() => client.responses.has('h'))
    const health = client.responses.get('h')
    assert.equal(health?.ok, true)
    assert.ok((health?.result as { capabilities?: unknown }).capabilities)

    client.send('s', {
      command: 'start_session',
      sessionId: 's1',
      workspaceDir: '/w',
      sessionDir: '/v',
      modelAlias: 'balanced',
    })
    await waitFor(() => client.responses.has('s'))
    client.send('ck', { command: 'checkpoint' })
    await waitFor(() => client.responses.has('ck'))
    assert.equal(client.responses.get('ck')?.ok, true)
  })

  it('rejects an unknown command with a correlated error response', async () => {
    const { server, path } = await startServer('normal')
    servers.push(server)
    const client = await connectClient(path)
    clients.push(client)
    client.send('bad', { command: 'frobnicate' } as unknown as WireCommand)
    await waitFor(() => client.responses.has('bad'))
    assert.equal(client.responses.get('bad')?.ok, false)
  })
})
