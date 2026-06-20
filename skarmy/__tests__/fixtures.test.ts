import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildFixture } from '../fixtures/generate.ts'
import type { WireEvent } from '../protocol/wire.ts'

const types = (events: WireEvent[]) => events.map((e) => e.type)

describe('protocol fixtures (boundaries.md §3 P0.2)', () => {
  it('normal: streams deltas then a consolidated completed message', async () => {
    const f = await buildFixture('normal', 'normal')
    const t = types(f.events)
    assert.ok(t.includes('session_started'))
    assert.ok(t.includes('run_started'))
    assert.ok(t.includes('assistant_text_delta'))
    assert.ok(t.includes('assistant_message_completed'))
    assert.ok(t.includes('run_completed'))
  })

  it('permission: request → resolve → tool executes', async () => {
    const f = await buildFixture('permission', 'permission')
    const t = types(f.events)
    assert.ok(t.includes('permission_requested'))
    assert.ok(t.includes('permission_resolved'))
    assert.ok(t.includes('tool_call_started'))
    assert.ok(t.includes('tool_call_completed'))
  })

  it('tool-failure: surfaces tool_failed', async () => {
    const f = await buildFixture('tool-failure', 'tool-failure')
    assert.ok(types(f.events).includes('tool_failed'))
  })

  it('interrupt: acknowledges with interrupting → interrupted', async () => {
    const f = await buildFixture('interrupt', 'interrupt')
    const t = types(f.events)
    assert.ok(t.includes('run_interrupting'))
    assert.ok(t.includes('run_interrupted'))
  })

  it('checkpoint-resume: emits checkpoint_created', async () => {
    const f = await buildFixture('checkpoint-resume', 'checkpoint')
    assert.ok(types(f.events).includes('checkpoint_created'))
    assert.ok(f.commands.some((c) => c.payload.command === 'resume_session'))
  })

  it('every event carries sessionId, sourceEventId, createdAt', async () => {
    const f = await buildFixture('normal', 'normal')
    for (const e of f.events) {
      assert.equal(typeof e.sessionId, 'string')
      assert.equal(typeof e.sourceEventId, 'string')
      assert.equal(typeof e.createdAt, 'string')
    }
  })
})
