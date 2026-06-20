/**
 * Translate the harness `SDKMessage` stream → provider-neutral
 * {@link NativeAgentEvent}s (spec §16, §49).
 *
 * Stateful per turn (like the gateway's provider translator): it assembles text
 * deltas, derives stable `sourceEventId`s, and surfaces tool calls/results. The
 * `run_started`/`run_completed`/`run_failed` envelope is owned by the session;
 * this translator maps the per-message content.
 *
 * `sourceEventId`s are DERIVED FROM STABLE IDS (message id, tool-use id, delta
 * index) rather than a counter, so redelivery after a reconnect dedupes
 * correctly at the broker (spec §21.2).
 */

import type { NativeAgentEvent } from '../core/backend.ts'
import type { ContentBlock, ToolCall, ToolResult } from '../core/session.ts'
import type {
  SdkContentBlock,
  SdkMessage,
  SdkToolResultBlock,
  SdkToolUseBlock,
  SdkUsage,
} from './sdkTypes.ts'

export interface TurnTranslatorOptions {
  runId: string
  /** ISO timestamp source. */
  now?: () => string
}

export class TurnTranslator {
  private readonly runId: string
  private messageId = ''
  private deltaIndex = 0
  private byteOffset = 0
  private thinkingActive = false

  constructor(opts: TurnTranslatorOptions) {
    this.runId = opts.runId
  }

  /** Translate one SDK message into zero or more native events. */
  *translate(sdk: SdkMessage): Iterable<NativeAgentEvent> {
    switch (sdk.type) {
      case 'stream_event':
        yield* this.streamEvent(sdk as Extract<SdkMessage, { type: 'stream_event' }>)
        break
      case 'assistant':
        yield* this.assistant(sdk as Extract<SdkMessage, { type: 'assistant' }>)
        break
      case 'user':
        yield* this.user(sdk as Extract<SdkMessage, { type: 'user' }>)
        break
      case 'system':
        yield* this.system(sdk as Extract<SdkMessage, { type: 'system' }>)
        break
      // 'result' is mapped to run_completed/run_failed by the session.
    }
  }

  private *streamEvent(
    sdk: Extract<SdkMessage, { type: 'stream_event' }>,
  ): Iterable<NativeAgentEvent> {
    const ev = sdk.event
    if (ev.type === 'message_start') {
      this.messageId = ev.message?.id ?? `${this.runId}_msg`
      this.deltaIndex = 0
      this.byteOffset = 0
      this.thinkingActive = false
      yield {
        type: 'assistant_message_started',
        runId: this.runId,
        messageId: this.messageId,
        sourceEventId: `${this.runId}:msgstart:${this.messageId}`,
      }
    } else if (ev.type === 'content_block_delta' && ev.delta) {
      if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
        const text = ev.delta.text
        const idx = this.deltaIndex++
        yield {
          type: 'assistant_partial',
          runId: this.runId,
          messageId: this.messageId,
          deltaIndex: idx,
          utf8ByteOffset: this.byteOffset,
          text,
          sourceEventId: `${this.runId}:delta:${this.messageId}:${idx}`,
        }
        this.byteOffset += Buffer.byteLength(text, 'utf8')
      } else if (ev.delta.type === 'thinking_delta' && !this.thinkingActive) {
        this.thinkingActive = true
        yield {
          type: 'thinking_status',
          runId: this.runId,
          active: true,
          sourceEventId: `${this.runId}:thinking:${this.messageId}`,
        }
      }
    }
  }

  private *assistant(
    sdk: Extract<SdkMessage, { type: 'assistant' }>,
  ): Iterable<NativeAgentEvent> {
    const messageId = sdk.message.id ?? (this.messageId || `${this.runId}_msg`)
    if (this.thinkingActive) {
      this.thinkingActive = false
      yield {
        type: 'thinking_status',
        runId: this.runId,
        active: false,
        sourceEventId: `${this.runId}:thinking_off:${messageId}`,
      }
    }

    const textBlocks: string[] = []
    for (const block of sdk.message.content) {
      if (block.type === 'text' && typeof (block as { text?: string }).text === 'string') {
        textBlocks.push((block as { text: string }).text)
      } else if (block.type === 'tool_use') {
        const call = toToolCall(block as SdkToolUseBlock)
        yield {
          type: 'tool_call',
          runId: this.runId,
          call,
          sourceEventId: `${this.runId}:toolcall:${call.id}`,
        }
      }
    }

    const text = textBlocks.join('')
    if (text.length > 0) {
      yield {
        type: 'assistant_text',
        runId: this.runId,
        messageId,
        message: {
          id: messageId,
          runId: this.runId,
          role: 'assistant',
          blocks: [{ type: 'text', text }],
          createdAt: nowIso(),
        },
        sourceEventId: `${this.runId}:text:${messageId}`,
      }
    }

    if (sdk.message.usage) {
      yield {
        type: 'usage',
        runId: this.runId,
        usage: toUsage(sdk.message.usage),
        sourceEventId: `${this.runId}:usage:${messageId}`,
      }
    }
  }

  private *user(
    sdk: Extract<SdkMessage, { type: 'user' }>,
  ): Iterable<NativeAgentEvent> {
    for (const block of sdk.message.content) {
      if (block.type === 'tool_result') {
        const tr = block as SdkToolResultBlock
        const result = toToolResult(tr)
        yield {
          type: 'tool_result',
          runId: this.runId,
          toolCallId: result.toolCallId,
          result,
          sourceEventId: `${this.runId}:toolresult:${result.toolCallId}`,
        }
      }
    }
  }

  private *system(
    sdk: Extract<SdkMessage, { type: 'system' }>,
  ): Iterable<NativeAgentEvent> {
    // api_retry surfaces a retryable provider error (spec §37.3).
    if (sdk.subtype === 'api_retry') {
      yield {
        type: 'error',
        runId: this.runId,
        message: typeof sdk.error === 'string' ? sdk.error : 'API retry',
        sourceEventId: `${this.runId}:retry:${this.deltaIndex}`,
      }
    }
    // 'thinking' / 'compact_boundary' carry no required canonical event here.
  }
}

function toToolCall(block: SdkToolUseBlock): ToolCall {
  return { id: block.id, name: block.name, input: block.input ?? {} }
}

function toToolResult(block: SdkToolResultBlock): ToolResult {
  const content: ContentBlock[] =
    typeof block.content === 'string'
      ? [{ type: 'text', text: block.content }]
      : block.content.map((c) => ({ type: 'text', text: c.text ?? '' }))
  return {
    toolCallId: block.tool_use_id,
    content,
    isError: block.is_error === true,
  }
}

function toUsage(u: SdkUsage): import('../core/model.ts').ModelUsage {
  const out: import('../core/model.ts').ModelUsage = {}
  if (typeof u.input_tokens === 'number') out.inputTokens = u.input_tokens
  if (typeof u.output_tokens === 'number') out.outputTokens = u.output_tokens
  if (typeof u.cache_read_input_tokens === 'number')
    out.cacheReadTokens = u.cache_read_input_tokens
  if (typeof u.cache_creation_input_tokens === 'number')
    out.cacheWriteTokens = u.cache_creation_input_tokens
  return out
}

function nowIso(): string {
  return new Date(0).toISOString()
}

/** Classify a `result` subtype into a run outcome (spec §49). */
export function resultOutcome(
  subtype: string,
): { ok: true } | { ok: false; error: string } {
  if (subtype === 'success') return { ok: true }
  return { ok: false, error: subtype }
}

/** Re-export for convenience: a list of content blocks → canonical text. */
export function blocksText(blocks: SdkContentBlock[]): string {
  return blocks
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('')
}
