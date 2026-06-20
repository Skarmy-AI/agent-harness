import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { GatewayModelRuntime, type GatewayResponse } from '../gateway-client/client.ts'
import { loadGatewayConfig, assertNoProviderCredentials } from '../gateway-client/config.ts'
import { parseSSE } from '../gateway-client/sse.ts'
import type { ModelRequest } from '../core/model.ts'

const req: ModelRequest = {
  requestId: 'r',
  sessionId: 's1',
  runId: 'run1',
  modelAlias: 'balanced',
  system: [{ type: 'text', text: 'you are helpful' }],
  messages: [
    {
      id: 'm1',
      role: 'user',
      blocks: [{ type: 'text', text: 'hi' }],
      createdAt: '2026-01-01T00:00:00Z',
    },
  ],
  tools: [],
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of it) out.push(x)
  return out
}

describe('config (spec §13.1, §34.2)', () => {
  it('rejects forbidden provider credentials', () => {
    assert.throws(() => assertNoProviderCredentials({ ANTHROPIC_API_KEY: 'sk-x' } as never))
  })

  it('loads provider-neutral SKARMY_* config', () => {
    const cfg = loadGatewayConfig({
      SKARMY_MODEL_GATEWAY_URL: 'https://gw',
      SKARMY_MODEL_GATEWAY_TOKEN: 'tok',
      SKARMY_MODEL_ALIAS: 'balanced',
      SKARMY_SESSION_ID: 's1',
      SKARMY_RUN_ID: 'run1',
    } as never)
    assert.equal(cfg.gatewayUrl, 'https://gw')
    assert.equal(cfg.protocol, 'neutral-json-v1')
  })
})

describe('SSE parser', () => {
  it('extracts data frames split across chunks', async () => {
    async function* chunks() {
      yield 'data: {"a":'
      yield '1}\n\ndata: [DONE]\n\n'
    }
    const frames = await collect(parseSSE(chunks()))
    assert.deepEqual(frames, ['{"a":1}', '[DONE]'])
  })
})

describe('GatewayModelRuntime (spec §11, §13)', () => {
  it('streams canonical events from the gateway SSE response', async () => {
    const fakeFetch = async (): Promise<GatewayResponse> => {
      async function* body() {
        yield 'data: {"type":"message_started","messageId":"m1"}\n\n'
        yield 'data: {"type":"text_delta","messageId":"m1","deltaIndex":0,"utf8ByteOffset":0,"text":"hi"}\n\n'
        yield 'data: [DONE]\n\n'
      }
      return {
        ok: true,
        status: 200,
        body: body(),
        text: async () => '',
        json: async () => ({}),
      }
    }
    const rt = new GatewayModelRuntime({
      config: {
        gatewayUrl: 'https://gw',
        gatewayToken: 'tok',
        modelAlias: 'balanced',
        protocol: 'anthropic-compatible',
        sessionId: 's1',
        runId: 'run1',
      },
      fetchImpl: fakeFetch,
    })
    const events = await collect(rt.stream(req, { gatewayToken: 'tok' }))
    assert.equal(events.length, 2)
    assert.equal(events[0].type, 'message_started')
  })

  it('surfaces a provider-neutral error on non-OK status', async () => {
    const fakeFetch = async (): Promise<GatewayResponse> => ({
      ok: false,
      status: 402,
      body: null,
      text: async () => 'budget exhausted',
      json: async () => ({}),
    })
    const rt = new GatewayModelRuntime({
      config: {
        gatewayUrl: 'https://gw',
        gatewayToken: 'tok',
        modelAlias: 'balanced',
        protocol: 'anthropic-compatible',
        sessionId: 's1',
        runId: 'run1',
      },
      fetchImpl: fakeFetch,
    })
    const events = await collect(rt.stream(req, { gatewayToken: 'tok' }))
    assert.equal(events.length, 1)
    assert.equal(events[0].type, 'error')
    if (events[0].type === 'error') assert.equal(events[0].error.kind, 'budget_exhausted')
  })
})
