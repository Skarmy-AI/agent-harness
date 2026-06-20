/**
 * Canonical, provider-neutral session format (spec §15).
 *
 * Raw provider messages MUST NOT be the durable session format. Everything the
 * harness persists or replays is expressed as {@link CanonicalMessage} +
 * {@link ContentBlock}. Provider-specific continuation/cache data lives only in
 * optional `providerMetadata` and must not be required for basic replay.
 */

/** A model tool call (provider-neutral). */
export interface ToolCall {
  id: string
  name: string
  /** Parsed input arguments. */
  input: Record<string, unknown>
}

/** The result of executing a tool call. */
export interface ToolResult {
  /** The id of the {@link ToolCall} this answers. */
  toolCallId: string
  /** Result payload blocks (usually text, sometimes images). */
  content: ContentBlock[]
  isError: boolean
}

/** Provider-neutral content block (spec §15). */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text?: string; opaqueReference?: string }
  | { type: 'image'; mediaType: string; reference: string }
  | { type: 'document'; reference: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'tool_result'; result: ToolResult }

export type Role = 'system' | 'user' | 'assistant' | 'tool'

/** Canonical message (spec §15). */
export interface CanonicalMessage {
  id: string
  runId?: string
  role: Role
  blocks: ContentBlock[]
  /** ISO-8601 timestamp. */
  createdAt: string
  /** Optional, non-load-bearing provider data (cache markers, continuation ids). */
  providerMetadata?: Record<string, unknown>
}

/** Convenience constructor for a plain text message. */
export function textMessage(
  role: Role,
  text: string,
  createdAt: string,
  id: string,
  runId?: string,
): CanonicalMessage {
  return { id, runId, role, blocks: [{ type: 'text', text }], createdAt }
}

/** Concatenate all text blocks in a message (ignores reasoning/tool blocks). */
export function messageText(message: CanonicalMessage): string {
  return message.blocks
    .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
}
