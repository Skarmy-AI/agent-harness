/**
 * Minimal structural subset of the authorized harness's `SDKMessage` stream and
 * the `QueryEngine` API that {@link RealHarnessBackend} drives (spec §49).
 *
 * These are declared structurally so this adapter compiles and is unit-testable
 * in isolation (without pulling the entire harness dependency graph). The real
 * `QueryEngine` from `src/QueryEngine.ts` and its `SDKMessage` union are
 * structurally compatible; `connectRealQueryEngine.ts` binds them.
 *
 * This is the harness-coupled adapter boundary (spec §5.2) — the one place
 * allowed to reference harness/provider-shaped data — and lives OUTSIDE the
 * forbidden-brand scan's runtime roots.
 */

/** Anthropic-shaped content blocks as they appear inside SDK messages. */
export interface SdkTextBlock {
  type: 'text'
  text: string
}
export interface SdkThinkingBlock {
  type: 'thinking'
  thinking?: string
}
export interface SdkToolUseBlock {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, unknown>
}
export interface SdkToolResultBlock {
  type: 'tool_result'
  tool_use_id: string
  is_error?: boolean
  content: string | Array<{ type: string; text?: string }>
}
export type SdkContentBlock =
  | SdkTextBlock
  | SdkThinkingBlock
  | SdkToolUseBlock
  | SdkToolResultBlock
  | { type: string; [k: string]: unknown }

export interface SdkUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

/** `type: 'assistant'` — a fully assembled assistant message. */
export interface SdkAssistantMessage {
  type: 'assistant'
  message: {
    id?: string
    content: SdkContentBlock[]
    stop_reason?: string | null
    usage?: SdkUsage
  }
}

/** `type: 'user'` — carries tool_result blocks back into the loop. */
export interface SdkUserMessage {
  type: 'user'
  message: { content: SdkContentBlock[] }
}

/** `type: 'stream_event'` — raw provider streaming frames. */
export interface SdkStreamEvent {
  type: 'stream_event'
  event: {
    type: string
    index?: number
    message?: { id?: string; usage?: SdkUsage }
    content_block?: { type: string; id?: string; name?: string }
    delta?: { type?: string; text?: string; thinking?: string; stop_reason?: string }
    usage?: SdkUsage
  }
}

/** `type: 'result'` — terminal turn outcome. */
export interface SdkResultMessage {
  type: 'result'
  subtype:
    | 'success'
    | 'error_max_turns'
    | 'error_max_budget_usd'
    | 'error_during_execution'
    | string
  usage?: SdkUsage
  error?: string
}

/** `type: 'system'` — thinking visibility, api_retry, compact boundaries, … */
export interface SdkSystemMessage {
  type: 'system'
  subtype: string
  [k: string]: unknown
}

export type SdkMessage =
  | SdkAssistantMessage
  | SdkUserMessage
  | SdkStreamEvent
  | SdkResultMessage
  | SdkSystemMessage
  | { type: string; [k: string]: unknown }

/** Permission decision returned by the canUseTool bridge (spec §4 mapping). */
export type PermissionDecision =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message: string }

/** The canUseTool function the harness expects, narrowed to what we provide. */
export type CanUseToolBridge = (
  toolName: string,
  input: Record<string, unknown>,
  toolUseId: string,
) => Promise<PermissionDecision>

export interface CreateEngineOptions {
  initialMessages?: unknown[]
  canUseTool: CanUseToolBridge
  abortController: AbortController
}

/**
 * The subset of the real `QueryEngine` that the backend uses. The real class
 * (src/QueryEngine.ts) exposes exactly these members:
 *   submitMessage(prompt, options?): AsyncGenerator<SDKMessage>
 *   interrupt(): void
 *   getMessages(): readonly Message[]
 *   getSessionId(): string
 */
export interface QueryEngineLike {
  submitMessage(
    prompt: string,
    options?: { uuid?: string; isMeta?: boolean },
  ): AsyncGenerator<SdkMessage, void, unknown>
  interrupt(): void
  getMessages(): readonly unknown[]
  getSessionId(): string
}

/** Factory that constructs/configures a real or stub engine for a session. */
export type EngineFactory = (
  opts: CreateEngineOptions,
) => QueryEngineLike | Promise<QueryEngineLike>
