/**
 * Capability negotiation and graceful degradation (spec §12).
 *
 * The runtime must not infer behavior from model names. It asks the runtime for
 * {@link ModelCapabilities} and adapts the request, preserving graceful
 * degradation instead of crashing.
 */

import type { ModelCapabilities, ModelRequest } from './model.ts'

/** The result of adapting a request to a model's capabilities. */
export interface AdaptedRequest {
  request: ModelRequest
  /** Human-readable notes describing every degradation applied. */
  degradations: string[]
  /**
   * Whether tool calls in the resulting run must be executed serially because
   * the model lacks parallel tool use (spec §12 fallback).
   */
  serializeToolCalls: boolean
  /** Whether images had to be rejected (caller must handle). */
  rejectedImages: boolean
}

/** When to start compacting earlier than the model's full context window. */
export const COMPACTION_HEADROOM_RATIO = 0.85

/**
 * Adapt a canonical request to the negotiated capabilities, applying the §12
 * fallback table. Never throws for capability mismatches — it degrades.
 */
export function adaptRequest(
  request: ModelRequest,
  caps: ModelCapabilities,
): AdaptedRequest {
  const degradations: string[] = []
  const next: ModelRequest = { ...request }

  // No prompt caching → ignore cache hints.
  if (caps.promptCaching === 'none' && next.cacheHints?.length) {
    next.cacheHints = undefined
    degradations.push('prompt caching unsupported: dropped cache hints')
  }

  // No streamed reasoning → only emit reasoning-status events.
  if (next.reasoning?.enabled && caps.reasoning === 'none') {
    next.reasoning = undefined
    degradations.push('reasoning unsupported: disabled reasoning request')
  }

  // Clamp output tokens to the model maximum.
  if (next.maxOutputTokens && next.maxOutputTokens > caps.maxOutputTokens) {
    degradations.push(
      `maxOutputTokens ${next.maxOutputTokens} > model max ${caps.maxOutputTokens}: clamped`,
    )
    next.maxOutputTokens = caps.maxOutputTokens
  }

  // No image input → reject (caller must preprocess upstream).
  let rejectedImages = false
  if (!caps.images) {
    const hasImage =
      next.system.some((b) => b.type === 'image') ||
      next.messages.some((m) => m.blocks.some((b) => b.type === 'image'))
    if (hasImage) {
      rejectedImages = true
      degradations.push('images unsupported: request contains image blocks')
    }
  }

  // No parallel tool calls → execute serially.
  const serializeToolCalls = !caps.parallelToolUse

  // "any"/specific tool choice requires tool use support.
  if (!caps.toolUse && next.toolChoice && next.toolChoice.type !== 'none') {
    next.toolChoice = { type: 'none' }
    next.tools = []
    degradations.push('tool use unsupported: stripped tools')
  }

  return { request: next, degradations, serializeToolCalls, rejectedImages }
}

/**
 * Should compaction be triggered before sending? Smaller context windows
 * trigger compaction earlier (spec §12 fallback).
 */
export function shouldCompactBeforeSend(
  estimatedInputTokens: number,
  caps: ModelCapabilities,
): boolean {
  return estimatedInputTokens >= caps.contextWindow * COMPACTION_HEADROOM_RATIO
}

/**
 * Whether the runtime can resume natively (provider continuation) or must
 * resume from the canonical transcript (spec §12 fallback).
 */
export function resumeStrategy(
  caps: ModelCapabilities,
): 'provider_continuation' | 'canonical_transcript' {
  return caps.continuation ? 'provider_continuation' : 'canonical_transcript'
}
