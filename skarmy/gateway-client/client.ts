/**
 * GatewayModelRuntime — the harness-side {@link ModelRuntime} implementation
 * (spec §11, §13). It speaks a provider-neutral JSON+SSE protocol to the Skarmy
 * inference gateway and contains NO provider SDK import. All provider specifics
 * live behind the gateway (spec §13.4).
 */

import type {
  ModelCapabilities,
  ModelContext,
  ModelError,
  ModelEvent,
  ModelRequest,
  ModelRuntime,
  TokenEstimate,
} from '../core/model.ts'
import type { GatewayConfig } from './config.ts'
import { parseSSE } from './sse.ts'

/** Pluggable fetch (so tests can inject a fake without network). */
export type FetchLike = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body: string
    signal?: AbortSignal
  },
) => Promise<GatewayResponse>

export interface GatewayResponse {
  ok: boolean
  status: number
  /** Async-iterable body of bytes/strings (SSE). */
  body: AsyncIterable<Uint8Array | string> | null
  text(): Promise<string>
  json(): Promise<unknown>
}

export interface GatewayClientOptions {
  config: GatewayConfig
  fetchImpl: FetchLike
}

export class GatewayModelRuntime implements ModelRuntime {
  private readonly config: GatewayConfig
  private readonly fetchImpl: FetchLike
  private capsCache: ModelCapabilities | null = null

  constructor(opts: GatewayClientOptions) {
    this.config = opts.config
    this.fetchImpl = opts.fetchImpl
  }

  private headers(token: string): Record<string, string> {
    return {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      // Provider-neutral product user agent (spec §9).
      'user-agent': 'skarmy-agent',
      'x-skarmy-protocol': this.config.protocol,
      'x-skarmy-session-id': this.config.sessionId,
      'x-skarmy-run-id': this.config.runId,
    }
  }

  async *stream(
    request: ModelRequest,
    context: ModelContext,
  ): AsyncIterable<ModelEvent> {
    const res = await this.fetchImpl(`${this.config.gatewayUrl}/v1/model/stream`, {
      method: 'POST',
      headers: this.headers(context.gatewayToken),
      body: JSON.stringify({ request }),
      signal: context.signal,
    })

    if (!res.ok || !res.body) {
      const detail = await safeText(res)
      yield {
        type: 'error',
        error: {
          kind: classifyStatus(res.status),
          message: `gateway returned ${res.status}: ${detail}`,
          retryable: res.status === 429 || res.status === 503 || res.status >= 500,
        },
      }
      return
    }

    for await (const data of parseSSE(res.body)) {
      if (data === '[DONE]') return
      let event: ModelEvent
      try {
        event = JSON.parse(data) as ModelEvent
      } catch {
        continue // ignore malformed keepalive/comment frames
      }
      yield event
    }
  }

  async estimateTokens(request: ModelRequest): Promise<TokenEstimate> {
    const res = await this.fetchImpl(`${this.config.gatewayUrl}/v1/model/estimate`, {
      method: 'POST',
      headers: this.headers(this.config.gatewayToken),
      body: JSON.stringify({ request }),
    })
    if (!res.ok) throw new Error(`estimate failed: ${res.status}`)
    return (await res.json()) as TokenEstimate
  }

  async capabilities(): Promise<ModelCapabilities> {
    if (this.capsCache) return this.capsCache
    const res = await this.fetchImpl(
      `${this.config.gatewayUrl}/v1/model/capabilities?alias=${encodeURIComponent(
        this.config.modelAlias,
      )}`,
      {
        method: 'GET',
        headers: this.headers(this.config.gatewayToken),
        body: '',
      },
    )
    if (!res.ok) throw new Error(`capabilities failed: ${res.status}`)
    this.capsCache = (await res.json()) as ModelCapabilities
    return this.capsCache
  }
}

function classifyStatus(status: number): ModelError['kind'] {
  if (status === 429) return 'rate_limit'
  if (status === 402) return 'budget_exhausted'
  if (status === 401 || status === 403) return 'auth'
  if (status === 400) return 'invalid_request'
  if (status >= 500) return 'overloaded'
  return 'unknown'
}

async function safeText(res: GatewayResponse): Promise<string> {
  try {
    return await res.text()
  } catch {
    return '<no body>'
  }
}
