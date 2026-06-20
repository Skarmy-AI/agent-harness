import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  adaptRequest,
  resumeStrategy,
  shouldCompactBeforeSend,
} from '../core/capabilities.ts'
import type { ModelCapabilities, ModelRequest } from '../core/model.ts'

const fullCaps: ModelCapabilities = {
  streaming: true,
  toolUse: true,
  parallelToolUse: true,
  structuredOutput: true,
  reasoning: 'streaming',
  promptCaching: 'explicit',
  images: true,
  documents: true,
  continuation: true,
  contextWindow: 200_000,
  maxOutputTokens: 8192,
}

function baseRequest(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    requestId: 'r1',
    sessionId: 's1',
    runId: 'run1',
    modelAlias: 'balanced',
    system: [],
    messages: [],
    tools: [],
    ...overrides,
  }
}

describe('adaptRequest (spec §12 fallbacks)', () => {
  it('passes through unchanged with full capabilities', () => {
    const out = adaptRequest(baseRequest({ cacheHints: [{ messageIndex: 0 }] }), fullCaps)
    assert.equal(out.degradations.length, 0)
    assert.equal(out.serializeToolCalls, false)
    assert.deepEqual(out.request.cacheHints, [{ messageIndex: 0 }])
  })

  it('drops cache hints when caching unsupported', () => {
    const caps = { ...fullCaps, promptCaching: 'none' as const }
    const out = adaptRequest(baseRequest({ cacheHints: [{ messageIndex: 0 }] }), caps)
    assert.equal(out.request.cacheHints, undefined)
    assert.match(out.degradations.join(' '), /cache/)
  })

  it('serializes tool calls when parallel unsupported', () => {
    const caps = { ...fullCaps, parallelToolUse: false }
    const out = adaptRequest(baseRequest(), caps)
    assert.equal(out.serializeToolCalls, true)
  })

  it('clamps maxOutputTokens to model max', () => {
    const out = adaptRequest(baseRequest({ maxOutputTokens: 100_000 }), fullCaps)
    assert.equal(out.request.maxOutputTokens, 8192)
    assert.match(out.degradations.join(' '), /clamped/)
  })

  it('rejects images when unsupported', () => {
    const caps = { ...fullCaps, images: false }
    const req = baseRequest({
      messages: [
        {
          id: 'm1',
          role: 'user',
          blocks: [{ type: 'image', mediaType: 'image/png', reference: 'r2://x' }],
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    })
    const out = adaptRequest(req, caps)
    assert.equal(out.rejectedImages, true)
  })

  it('disables reasoning when unsupported', () => {
    const caps = { ...fullCaps, reasoning: 'none' as const }
    const out = adaptRequest(baseRequest({ reasoning: { enabled: true } }), caps)
    assert.equal(out.request.reasoning, undefined)
  })
})

describe('compaction & resume strategy (spec §12)', () => {
  it('triggers compaction near the context window', () => {
    assert.equal(shouldCompactBeforeSend(170_001, fullCaps), true)
    assert.equal(shouldCompactBeforeSend(100_000, fullCaps), false)
  })

  it('uses transcript resume without provider continuation', () => {
    assert.equal(resumeStrategy(fullCaps), 'provider_continuation')
    assert.equal(resumeStrategy({ ...fullCaps, continuation: false }), 'canonical_transcript')
  })
})
