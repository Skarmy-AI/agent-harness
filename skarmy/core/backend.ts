/**
 * Provider-neutral harness backend interface (spec §14.2).
 *
 * The Skarmy adapter depends on THIS interface, never on harness internal UI
 * code. Both the real harness wrapper and the fake harness implement it.
 */

import type { ModelUsage } from './model.ts'
import type { CanonicalMessage, ContentBlock, ToolCall, ToolResult } from './session.ts'

/** A message submitted by a user/driver. */
export interface UserMessage {
  text: string
  /** Optional attachment references (R2 keys, etc.). */
  attachments?: string[]
}

/** A response to a pending permission request. */
export interface PermissionResponse {
  requestId: string
  decision: 'allow' | 'allow_always' | 'deny'
  /** Optional updated input when the user edits the tool call before allowing. */
  updatedInput?: Record<string, unknown>
}

/** Opaque-but-described handle to an exported checkpoint (spec §31). */
export interface CheckpointDescriptor {
  sessionId: string
  harnessVersion: string
  harnessCommitSha: string
  checkpointVersion: number
  templateVersion: string
  protocolVersion: string
  commitSha: string
  lastEventSeq: number
  createdAt: string
  checksum: string
  /** Where the checkpoint bytes live (R2 key). */
  objectKey?: string
}

/**
 * Native harness events. These are intentionally close to what a harness emits
 * internally; the adapter ({@link import('../adapter/normalize.ts')}) normalizes
 * them into canonical broker events.
 */
export type NativeAgentEvent =
  | { type: 'run_started'; runId: string; sourceEventId: string }
  | { type: 'run_completed'; runId: string; sourceEventId: string }
  | { type: 'run_failed'; runId: string; error: string; sourceEventId: string }
  | { type: 'run_interrupting'; runId: string; sourceEventId: string }
  | { type: 'run_interrupted'; runId: string; sourceEventId: string }
  | {
      type: 'assistant_message_started'
      runId: string
      messageId: string
      sourceEventId: string
    }
  | {
      type: 'assistant_partial'
      runId: string
      messageId: string
      deltaIndex: number
      utf8ByteOffset: number
      text: string
      sourceEventId: string
    }
  | {
      type: 'assistant_text'
      runId: string
      messageId: string
      message: CanonicalMessage
      sourceEventId: string
    }
  | { type: 'thinking_status'; runId: string; active: boolean; sourceEventId: string }
  | { type: 'tool_call'; runId: string; call: ToolCall; sourceEventId: string }
  | {
      type: 'tool_permission_request'
      runId: string
      requestId: string
      toolName: string
      input: Record<string, unknown>
      sourceEventId: string
    }
  | {
      type: 'tool_permission_response'
      runId: string
      requestId: string
      decision: PermissionResponse['decision']
      sourceEventId: string
    }
  | {
      type: 'tool_result'
      runId: string
      toolCallId: string
      result: ToolResult
      sourceEventId: string
    }
  | {
      type: 'workspace_changed'
      runId?: string
      paths: string[]
      sourceEventId: string
    }
  | { type: 'usage'; runId: string; usage: ModelUsage; sourceEventId: string }
  | { type: 'checkpoint_created'; descriptor: CheckpointDescriptor; sourceEventId: string }
  | { type: 'error'; runId?: string; message: string; sourceEventId: string }

export interface StartOptions {
  sessionId: string
  workspaceDir: string
  sessionDir: string
  /** Provider-neutral model alias. */
  modelAlias: string
}

export interface ResumeOptions extends StartOptions {
  /** The checkpoint to resume from, if any. */
  checkpoint?: CheckpointDescriptor
  /** Last event sequence the broker durably persisted (for transcript reseed). */
  lastEventSeq?: number
}

/** A live agent session (spec §14.2). */
export interface AgentSession {
  readonly sessionId: string
  send(message: UserMessage): Promise<void>
  steer(message: UserMessage): Promise<void>
  queue(message: UserMessage): Promise<void>
  interrupt(): Promise<void>
  respondToPermission(response: PermissionResponse): Promise<void>
  checkpoint(): Promise<CheckpointDescriptor>
  events(): AsyncIterable<NativeAgentEvent>
  close(): Promise<void>
}

/** Factory for sessions (spec §14.2). */
export interface AgentBackend {
  start(options: StartOptions): Promise<AgentSession>
  resume(options: ResumeOptions): Promise<AgentSession>
}
