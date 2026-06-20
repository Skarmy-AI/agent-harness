/**
 * Skarmy provider-neutral model interface (spec §11, §11.1, §11.2, §11.3).
 *
 * The core harness MUST NOT directly import a provider SDK. All model access is
 * expressed in terms of these provider-neutral types and the {@link ModelRuntime}
 * interface. The only place a concrete provider protocol appears is inside a
 * private provider adapter behind the inference gateway.
 */

import type { CanonicalMessage, ContentBlock, ToolCall } from './session.ts'

/** A tool exposed to the model, described in a provider-neutral way. */
export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>
}

/** Provider-neutral tool-choice directive. */
export type ToolChoice =
  | { type: 'auto' }
  | { type: 'any' }
  | { type: 'none' }
  | { type: 'tool'; name: string }

/** Reasoning/thinking request options, normalized across providers. */
export interface ReasoningOptions {
  /** Whether extended reasoning is requested. */
  enabled: boolean
  /** Soft budget of tokens the model may spend reasoning, when supported. */
  budgetTokens?: number
}

/**
 * A hint that a prefix of the request is cacheable. Providers without prompt
 * caching ignore these (spec §12 fallback). The hint is advisory only.
 */
export interface CacheHint {
  /** Index into the request `messages` array marking a cache breakpoint. */
  messageIndex: number
  /** Optional time-to-live preference. */
  ttl?: 'short' | 'long'
}

/** Canonical model request (spec §11.1). */
export interface ModelRequest {
  requestId: string
  sessionId: string
  runId: string

  /** Provider-neutral alias (e.g. "balanced", "fast"). Resolved by the gateway. */
  modelAlias: string

  system: ContentBlock[]
  messages: CanonicalMessage[]
  tools: ToolDefinition[]

  toolChoice?: ToolChoice
  reasoning?: ReasoningOptions
  cacheHints?: CacheHint[]

  maxOutputTokens?: number
  temperature?: number

  metadata?: Record<string, unknown>
}

/** Canonical usage report (spec §11.3). Sandbox-reported usage is diagnostic only. */
export interface ModelUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number

  providerRequestId?: string
  resolvedProvider?: string
  resolvedModel?: string
}

/** Provider-neutral error surfaced from the runtime/gateway. */
export interface ModelError {
  /** Stable, provider-neutral category. */
  kind:
    | 'rate_limit'
    | 'overloaded'
    | 'budget_exhausted'
    | 'invalid_request'
    | 'auth'
    | 'context_length'
    | 'transport'
    | 'unknown'
  message: string
  /** Whether a bounded retry is worth attempting (spec §37.3). */
  retryable: boolean
  /** Optional suggested delay before retry, in milliseconds. */
  retryAfterMs?: number
  providerRequestId?: string
}

/** Final result of a completed model message. */
export interface ModelResult {
  messageId: string
  /** Why the model stopped. */
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'interrupted'
  /** The assembled content blocks for the assistant message. */
  blocks: ContentBlock[]
  usage: ModelUsage
}

/**
 * Canonical streamed events (spec §11.2).
 *
 * `deltaIndex` orders deltas and detects duplicates; `utf8ByteOffset` validates
 * reconstruction (spec §23). Never rely on JS character counts alone.
 */
export type ModelEvent =
  | { type: 'message_started'; messageId: string }
  | {
      type: 'text_delta'
      messageId: string
      deltaIndex: number
      utf8ByteOffset: number
      text: string
    }
  | {
      type: 'reasoning_delta'
      messageId: string
      deltaIndex: number
      text: string
    }
  | {
      type: 'tool_call_started'
      messageId: string
      toolCallId: string
      toolName: string
    }
  | { type: 'tool_call_delta'; toolCallId: string; jsonDelta: string }
  | { type: 'tool_call_completed'; toolCall: ToolCall }
  | { type: 'usage'; usage: ModelUsage }
  | { type: 'message_completed'; result: ModelResult }
  | { type: 'error'; error: ModelError }

/** Estimated token usage for a request, when a runtime can compute it. */
export interface TokenEstimate {
  inputTokens: number
}

/** Per-request execution context (auth, abort, deadlines). */
export interface ModelContext {
  /** Short-lived gateway token (spec §13.2). Never a provider key. */
  gatewayToken: string
  signal?: AbortSignal
  /** Hard deadline in epoch milliseconds, if any. */
  deadlineMs?: number
}

/**
 * Negotiated capabilities of the resolved model (spec §12). The runtime must
 * not infer behavior from model names — it asks the runtime/gateway.
 */
export interface ModelCapabilities {
  streaming: boolean
  toolUse: boolean
  parallelToolUse: boolean
  structuredOutput: boolean

  reasoning: 'none' | 'opaque' | 'summary' | 'streaming'
  promptCaching: 'none' | 'automatic' | 'explicit'

  images: boolean
  documents: boolean
  continuation: boolean

  contextWindow: number
  maxOutputTokens: number
}

/**
 * The single seam through which the harness reaches a model (spec §11).
 * Implementations: {@link import('../gateway-client/client.ts').GatewayModelRuntime}
 * and the in-memory fake used by tests.
 */
export interface ModelRuntime {
  stream(request: ModelRequest, context: ModelContext): AsyncIterable<ModelEvent>
  estimateTokens?(request: ModelRequest): Promise<TokenEstimate>
  capabilities(): Promise<ModelCapabilities>
}
