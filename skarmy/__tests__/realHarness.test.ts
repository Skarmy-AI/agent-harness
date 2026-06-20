import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { AgentSession, NativeAgentEvent } from '../core/backend.ts'
import { toWireEvents, type WireEvent } from '../protocol/wire.ts'
import { FakeHarness, type Scenario } from '../fake-harness/fakeHarness.ts'
import { RealHarnessBackend } from '../real-harness/realHarness.ts'
import { TurnTranslator } from '../real-harness/translate.ts'
import type {
  CreateEngineOptions,
  QueryEngineLike,
  SdkMessage,
} from '../real-harness/sdkTypes.ts'

const tick = () => new Promise((r) => setTimeout(r, 30))

/** Subscribe to a session's events into an array (concurrent reader). */
function subscribe(session: AgentSession): { events: NativeAgentEvent[] } {
  const events: NativeAgentEvent[] = []
  void (async () => {
    for await (const e of session.events()) events.push(e)
  })()
  return { events }
}

/**
 * Wire-level event types with streaming noise collapsed, for parity comparison.
 * Parity is asserted at the actual boundary contract (the wire protocol).
 */
function coreKinds(natives: NativeAgentEvent[]): WireEvent['type'][] {
  const kinds = natives
    .flatMap((n) => toWireEvents(n, { sessionId: 's' }))
    .map((e) => e.type)
    .filter(
      (k) =>
        k !== 'usage_reported' &&
        k !== 'workspace_changed' &&
        k !== 'reasoning_status',
    )
  // Collapse runs of assistant_text_delta to a single marker.
  const out: WireEvent['type'][] = []
  for (const k of kinds) {
    if (k === 'assistant_text_delta' && out[out.length - 1] === 'assistant_text_delta') continue
    out.push(k)
  }
  return out
}

/** A stub QueryEngine that replays canned SDK messages for a scenario. */
function stubEngineFactory(scenario: Scenario) {
  return (opts: CreateEngineOptions): QueryEngineLike => {
    const { canUseTool, abortController } = opts
    async function* submitMessage(): AsyncGenerator<SdkMessage, void, unknown> {
      switch (scenario) {
        case 'normal':
        case 'large-output': {
          const text = scenario === 'large-output' ? 'x'.repeat(64) : 'Hello'
          yield { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } }
          yield {
            type: 'stream_event',
            event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
          }
          yield {
            type: 'assistant',
            message: { id: 'm1', content: [{ type: 'text', text }], usage: { input_tokens: 3, output_tokens: 2 } },
          }
          yield { type: 'result', subtype: 'success' }
          break
        }
        case 'tool-failure': {
          yield {
            type: 'assistant',
            message: {
              id: 'm1',
              content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { cmd: 'x' } }],
            },
          }
          yield {
            type: 'user',
            message: {
              content: [
                { type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: 'boom' },
              ],
            },
          }
          yield { type: 'result', subtype: 'success' }
          break
        }
        case 'permission': {
          const decision = await canUseTool('FileWrite', { path: 'a.txt' }, 'tu1')
          if (decision.behavior === 'allow') {
            yield {
              type: 'assistant',
              message: {
                id: 'm1',
                content: [{ type: 'tool_use', id: 'tu1', name: 'FileWrite', input: { path: 'a.txt' } }],
              },
            }
            yield {
              type: 'user',
              message: {
                content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }],
              },
            }
          }
          yield { type: 'result', subtype: 'success' }
          break
        }
        case 'interrupt': {
          yield { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } }
          yield {
            type: 'stream_event',
            event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'working' } },
          }
          await new Promise<void>((resolve) => {
            if (abortController.signal.aborted) return resolve()
            abortController.signal.addEventListener('abort', () => resolve())
          })
          break
        }
        case 'provider-rate-limit': {
          yield { type: 'system', subtype: 'api_retry', error: 'rate_limit: 429' }
          yield { type: 'result', subtype: 'error_during_execution' }
          break
        }
        default: {
          yield { type: 'result', subtype: 'success' }
        }
      }
    }
    return {
      submitMessage,
      interrupt: () => abortController.abort(),
      getMessages: () => [{ role: 'assistant', text: 'state' }],
      getSessionId: () => 'sess',
    }
  }
}

async function realScenario(scenario: Scenario): Promise<{
  session: AgentSession
  events: NativeAgentEvent[]
}> {
  const backend = new RealHarnessBackend({
    factory: stubEngineFactory(scenario),
    now: () => '2026-01-01T00:00:00Z',
  })
  const session = await backend.start({
    sessionId: 's1',
    workspaceDir: '/w',
    sessionDir: '/s',
    modelAlias: 'balanced',
  })
  const sub = subscribe(session)
  await session.send({ text: 'go' })
  await tick()
  return { session, events: sub.events }
}

async function fakeScenario(scenario: Scenario): Promise<NativeAgentEvent[]> {
  const backend = new FakeHarness({ scenario, idFactory: (() => { let n = 0; return () => `e${++n}` })() })
  const session = await backend.start({
    sessionId: 's1',
    workspaceDir: '/w',
    sessionDir: '/s',
    modelAlias: 'balanced',
  })
  const sub = subscribe(session)
  await session.send({ text: 'go' })
  await tick()
  return sub.events
}

describe('TurnTranslator (spec §16, §49)', () => {
  it('derives stable sourceEventIds from message/tool ids', () => {
    const t = new TurnTranslator({ runId: 'run_1' })
    const events: NativeAgentEvent[] = []
    for (const sdk of [
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
      },
      { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'hi' }] } },
    ] as SdkMessage[]) {
      for (const e of t.translate(sdk)) events.push(e)
    }
    assert.equal(events[0].sourceEventId, 'run_1:msgstart:m1')
    assert.equal(events[1].sourceEventId, 'run_1:delta:m1:0')
    assert.equal(events[2].sourceEventId, 'run_1:text:m1')
    // utf8 byte offset advances correctly.
    const partial = events[1]
    assert.ok(partial.type === 'assistant_partial' && partial.utf8ByteOffset === 0)
  })

  it('maps tool_use and tool_result blocks', () => {
    const t = new TurnTranslator({ runId: 'r' })
    const calls = [...t.translate({
      type: 'assistant',
      message: { id: 'm', content: [{ type: 'tool_use', id: 'tu', name: 'Read', input: { p: 1 } }] },
    } as SdkMessage)]
    assert.equal(calls[0].type, 'tool_call')
    const results = [...t.translate({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'tu', content: 'data' }] },
    } as SdkMessage)]
    assert.equal(results[0].type, 'tool_result')
  })
})

describe('RealHarnessBackend (spec §49)', () => {
  it('normal turn streams partials then completes', async () => {
    const { events } = await realScenario('normal')
    const types = events.map((e) => e.type)
    assert.ok(types.includes('run_started'))
    assert.ok(types.includes('assistant_message_started'))
    assert.ok(types.includes('assistant_partial'))
    assert.ok(types.includes('assistant_text'))
    assert.ok(types.includes('run_completed'))
  })

  it('permission turn requests then resolves and executes the tool', async () => {
    const backend = new RealHarnessBackend({ factory: stubEngineFactory('permission') })
    const session = await backend.start({
      sessionId: 's1',
      workspaceDir: '/w',
      sessionDir: '/s',
      modelAlias: 'balanced',
    })
    const sub = subscribe(session)
    const done = session.send({ text: 'write a file' })
    await tick()
    const req = sub.events.find((e) => e.type === 'tool_permission_request')
    assert.ok(req && req.type === 'tool_permission_request')
    await session.respondToPermission({ requestId: req.requestId, decision: 'allow' })
    await done
    const types = sub.events.map((e) => e.type)
    assert.ok(types.includes('tool_permission_response'))
    assert.ok(types.includes('tool_call'))
    assert.ok(types.includes('tool_result'))
    assert.ok(types.includes('run_completed'))
  })

  it('interrupt produces run_interrupted only after abort', async () => {
    const backend = new RealHarnessBackend({ factory: stubEngineFactory('interrupt') })
    const session = await backend.start({
      sessionId: 's1',
      workspaceDir: '/w',
      sessionDir: '/s',
      modelAlias: 'balanced',
    })
    const sub = subscribe(session)
    const done = session.send({ text: 'long task' })
    await tick()
    assert.ok(!sub.events.some((e) => e.type === 'run_interrupted'))
    await session.interrupt()
    await done
    const types = sub.events.map((e) => e.type)
    assert.ok(types.includes('run_interrupting'))
    assert.ok(types.includes('run_interrupted'))
  })

  it('rate-limit result fails the run', async () => {
    const { events } = await realScenario('provider-rate-limit')
    const types = events.map((e) => e.type)
    assert.ok(types.includes('error'))
    assert.ok(types.includes('run_failed'))
  })

  it('checkpoint serializes engine messages with a checksum', async () => {
    const { session } = await realScenario('normal')
    const desc = await session.checkpoint()
    assert.equal(desc.sessionId, 's1')
    assert.match(desc.checksum, /^[0-9a-f]{64}$/)
  })
})

describe('parity: FakeHarness vs RealHarnessBackend at the AgentBackend seam', () => {
  for (const scenario of ['normal', 'tool-failure'] as Scenario[]) {
    it(`canonical kind sequence matches for "${scenario}"`, async () => {
      const real = await realScenario(scenario)
      const fake = await fakeScenario(scenario)
      assert.deepEqual(coreKinds(real.events), coreKinds(fake))
    })
  }

  it('canonical kind sequence matches for "permission" (with approval)', async () => {
    // Real
    const rb = new RealHarnessBackend({ factory: stubEngineFactory('permission') })
    const rs = await rb.start({ sessionId: 's1', workspaceDir: '/w', sessionDir: '/s', modelAlias: 'm' })
    const rsub = subscribe(rs)
    const rdone = rs.send({ text: 'go' })
    await tick()
    const rreq = rsub.events.find((e) => e.type === 'tool_permission_request')
    assert.ok(rreq && rreq.type === 'tool_permission_request')
    await rs.respondToPermission({ requestId: rreq.requestId, decision: 'allow' })
    await rdone

    // Fake
    const fb = new FakeHarness({ scenario: 'permission' })
    const fs = await fb.start({ sessionId: 's1', workspaceDir: '/w', sessionDir: '/s', modelAlias: 'm' })
    const fsub = subscribe(fs)
    await fs.send({ text: 'go' })
    await tick()
    const freq = fsub.events.find((e) => e.type === 'tool_permission_request')
    assert.ok(freq && freq.type === 'tool_permission_request')
    await fs.respondToPermission({ requestId: freq.requestId, decision: 'allow' })
    await tick()

    assert.deepEqual(coreKinds(rsub.events), coreKinds(fsub.events))
  })
})
