/**
 * Canonical harness socket protocol — the BOUNDARY CONTRACT (boundaries.md
 * §2.1–§2.4, §2.11; PROTOCOL.md is generated from this file).
 *
 * This is the single source of truth for the adapter ⇄ harness link. The product
 * team's adapter is coded against exactly these command/event shapes and names.
 * Internal harness events ({@link NativeAgentEvent}) are mapped onto this wire
 * vocabulary by {@link toWireEvents}.
 *
 * Transport: a local unix socket carrying **newline-delimited JSON (NDJSON)** —
 * one JSON object per line. A single duplex stream multiplexes three envelope
 * kinds: `command` (adapter→harness), `response` (harness→adapter, correlated by
 * `id`), and `event` (harness→adapter, async).
 */

import type { NativeAgentEvent } from '../core/backend.ts'
import type { CheckpointDescriptor } from '../core/backend.ts'
import type { ModelCapabilities, ModelUsage } from '../core/model.ts'
import { messageText } from '../core/session.ts'

export const PROTOCOL_VERSION = '1'

// ── Commands (adapter → harness), §2.2 ──────────────────────────────────────

/** Permission decisions the product UI can return (§2.11). */
export type WirePermissionDecision =
  | 'allow_once'
  | 'allow_for_run'
  | 'deny'
  | 'interrupt'
  | 'timeout'

export type WireCommand =
  | {
      command: 'start_session'
      sessionId: string
      workspaceDir: string
      sessionDir: string
      modelAlias: string
    }
  | { command: 'resume_session'; sessionId: string; checkpointId?: string; lastEventSeq?: number }
  | { command: 'user_message'; text: string; attachments?: string[]; uuid?: string }
  | { command: 'steer'; text: string }
  | { command: 'queue'; text: string }
  | { command: 'interrupt' }
  | {
      command: 'permission_response'
      permissionId: string
      decision: WirePermissionDecision
      updatedInput?: Record<string, unknown>
    }
  | { command: 'checkpoint' }
  | { command: 'health' }
  | { command: 'shutdown' }

/** A command envelope on the wire (carries a correlation id). */
export interface WireCommandEnvelope {
  kind: 'command'
  id: string
  payload: WireCommand
}

/** A correlated response to a command. */
export interface WireResponseEnvelope {
  kind: 'response'
  id: string
  ok: boolean
  result?: unknown
  error?: string
}

// ── Events (harness → adapter), §2.3 / §2.4 ─────────────────────────────────

/** Fields every wire event carries (§2.3: stable ids; product adds sequencing). */
export interface WireEventBase {
  sessionId: string
  /** Stable, dedup-friendly source id assigned by the harness (§2.3, §2.4). */
  sourceEventId: string
  /** ISO-8601 timestamp. */
  createdAt: string
  runId?: string
}

export type WireEvent =
  | (WireEventBase & { type: 'session_started'; capabilities: ModelCapabilities; harnessVersion: string; harnessCommitSha: string; protocolVersion: string })
  | (WireEventBase & { type: 'session_resumed'; fromCheckpointId?: string; lastEventSeq?: number })
  | (WireEventBase & { type: 'run_started'; runId: string })
  | (WireEventBase & { type: 'run_completed'; runId: string })
  | (WireEventBase & { type: 'run_failed'; runId: string; error: string })
  | (WireEventBase & { type: 'run_interrupting'; runId: string })
  | (WireEventBase & { type: 'run_interrupted'; runId: string })
  | (WireEventBase & { type: 'assistant_message_started'; runId: string; messageId: string })
  | (WireEventBase & {
      type: 'assistant_text_delta'
      runId: string
      messageId: string
      deltaIndex: number
      utf8ByteOffset: number
      text: string
    })
  | (WireEventBase & {
      type: 'assistant_message_completed'
      runId: string
      messageId: string
      text: string
    })
  | (WireEventBase & { type: 'reasoning_status'; runId: string; active: boolean })
  | (WireEventBase & { type: 'tool_call_started'; runId: string; toolCallId: string; toolName: string })
  | (WireEventBase & {
      type: 'tool_call_completed'
      runId: string
      toolCallId: string
      toolName: string
      input: Record<string, unknown>
    })
  | (WireEventBase & {
      type: 'tool_result'
      runId: string
      toolCallId: string
      content: { type: 'text'; text: string }[]
    })
  | (WireEventBase & { type: 'tool_failed'; runId: string; toolCallId: string; error: string })
  | (WireEventBase & {
      type: 'permission_requested'
      runId: string
      permissionId: string
      toolCallId?: string
      toolName: string
      summary: string
      risk: 'low' | 'medium' | 'high'
      scope: Record<string, unknown>
    })
  | (WireEventBase & {
      type: 'permission_resolved'
      runId: string
      permissionId: string
      decision: WirePermissionDecision
    })
  | (WireEventBase & { type: 'workspace_changed'; runId?: string; paths: string[] })
  | (WireEventBase & {
      type: 'checkpoint_created'
      checkpointId: string
      metadata: WireCheckpointMetadata
    })
  | (WireEventBase & { type: 'usage_reported'; runId?: string; usage: ModelUsage })
  | (WireEventBase & { type: 'error'; runId?: string; message: string })

export interface WireEventEnvelope {
  kind: 'event'
  event: WireEvent
}

export type WireOutbound = WireResponseEnvelope | WireEventEnvelope
export type WireInbound = WireCommandEnvelope

// ── Checkpoint metadata (§2.5 — exact field set) ────────────────────────────

export interface WireCheckpointMetadata {
  sessionId: string
  harnessVersion: string
  harnessCommitSha: string
  checkpointVersion: number
  lastRunId?: string
  lastEventSeq: number
  workspaceCommitSha?: string
  createdAt: string
  checksum: string
}

/** Map our internal {@link CheckpointDescriptor} to the §2.5 wire metadata. */
export function toWireCheckpoint(
  d: CheckpointDescriptor,
  lastRunId?: string,
): WireCheckpointMetadata {
  return {
    sessionId: d.sessionId,
    harnessVersion: d.harnessVersion,
    harnessCommitSha: d.harnessCommitSha,
    checkpointVersion: d.checkpointVersion,
    lastRunId,
    lastEventSeq: d.lastEventSeq,
    workspaceCommitSha: d.commitSha,
    createdAt: d.createdAt,
    checksum: d.checksum,
  }
}

// ── NDJSON framing ──────────────────────────────────────────────────────────

/** Encode one envelope as an NDJSON line (includes trailing newline). */
export function encodeFrame(value: WireInbound | WireOutbound): string {
  return `${JSON.stringify(value)}\n`
}

/**
 * Incremental NDJSON decoder. Feed it chunks; it returns completed objects and
 * buffers partial lines across calls.
 */
export class NdjsonDecoder {
  private buffer = ''

  push(chunk: string | Uint8Array): unknown[] {
    this.buffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
    const out: unknown[] = []
    let nl: number
    while ((nl = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nl).trim()
      this.buffer = this.buffer.slice(nl + 1)
      if (line.length === 0) continue
      out.push(JSON.parse(line))
    }
    return out
  }
}

// ── Permission decision mapping (§2.11) ─────────────────────────────────────

/** Map a wire decision to the internal backend decision + side effects. */
export function mapPermissionDecision(decision: WirePermissionDecision): {
  decision: 'allow' | 'allow_always' | 'deny'
  interrupt: boolean
} {
  switch (decision) {
    case 'allow_once':
      return { decision: 'allow', interrupt: false }
    case 'allow_for_run':
      return { decision: 'allow_always', interrupt: false }
    case 'deny':
    case 'timeout':
      return { decision: 'deny', interrupt: false }
    case 'interrupt':
      return { decision: 'deny', interrupt: true }
  }
}

// ── Internal NativeAgentEvent → wire events (§2.3 mapping) ───────────────────

export interface ToWireContext {
  sessionId: string
}

/** Risk heuristic for a tool permission request (refined by real harness). */
function riskFor(toolName: string): 'low' | 'medium' | 'high' {
  const high = ['Bash', 'PowerShell', 'FileWrite', 'FileEdit', 'NotebookEdit']
  return high.includes(toolName) ? 'high' : 'medium'
}

/**
 * Translate one internal {@link NativeAgentEvent} into zero or more wire events.
 * A single internal `tool_call` becomes a started+completed pair; `tool_result`
 * splits into `tool_result` vs `tool_failed` by error flag.
 */
export function toWireEvents(native: NativeAgentEvent, ctx: ToWireContext): WireEvent[] {
  const base = (sourceEventId: string, runId?: string): WireEventBase => ({
    sessionId: ctx.sessionId,
    sourceEventId,
    createdAt: new Date(0).toISOString(),
    runId,
  })

  switch (native.type) {
    case 'run_started':
      return [{ ...base(native.sourceEventId, native.runId), type: 'run_started', runId: native.runId }]
    case 'run_completed':
      return [{ ...base(native.sourceEventId, native.runId), type: 'run_completed', runId: native.runId }]
    case 'run_failed':
      return [{ ...base(native.sourceEventId, native.runId), type: 'run_failed', runId: native.runId, error: native.error }]
    case 'run_interrupting':
      return [{ ...base(native.sourceEventId, native.runId), type: 'run_interrupting', runId: native.runId }]
    case 'run_interrupted':
      return [{ ...base(native.sourceEventId, native.runId), type: 'run_interrupted', runId: native.runId }]
    case 'assistant_message_started':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'assistant_message_started',
          runId: native.runId,
          messageId: native.messageId,
        },
      ]
    case 'assistant_partial':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'assistant_text_delta',
          runId: native.runId,
          messageId: native.messageId,
          deltaIndex: native.deltaIndex,
          utf8ByteOffset: native.utf8ByteOffset,
          text: native.text,
        },
      ]
    case 'assistant_text':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'assistant_message_completed',
          runId: native.runId,
          messageId: native.messageId,
          text: messageText(native.message),
        },
      ]
    case 'thinking_status':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'reasoning_status',
          runId: native.runId,
          active: native.active,
        },
      ]
    case 'tool_call':
      return [
        {
          ...base(`${native.sourceEventId}:started`, native.runId),
          type: 'tool_call_started',
          runId: native.runId,
          toolCallId: native.call.id,
          toolName: native.call.name,
        },
        {
          ...base(`${native.sourceEventId}:completed`, native.runId),
          type: 'tool_call_completed',
          runId: native.runId,
          toolCallId: native.call.id,
          toolName: native.call.name,
          input: native.call.input,
        },
      ]
    case 'tool_permission_request':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'permission_requested',
          runId: native.runId,
          permissionId: native.requestId,
          toolName: native.toolName,
          summary: `${native.toolName} requested`,
          risk: riskFor(native.toolName),
          scope: native.input,
        },
      ]
    case 'tool_permission_response':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'permission_resolved',
          runId: native.runId,
          permissionId: native.requestId,
          decision:
            native.decision === 'allow'
              ? 'allow_once'
              : native.decision === 'allow_always'
                ? 'allow_for_run'
                : 'deny',
        },
      ]
    case 'tool_result': {
      const content = native.result.content
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => ({ type: 'text' as const, text: b.text }))
      if (native.result.isError) {
        return [
          {
            ...base(native.sourceEventId, native.runId),
            type: 'tool_failed',
            runId: native.runId,
            toolCallId: native.toolCallId,
            error: content.map((c) => c.text).join('') || 'tool failed',
          },
        ]
      }
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'tool_result',
          runId: native.runId,
          toolCallId: native.toolCallId,
          content,
        },
      ]
    }
    case 'workspace_changed':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'workspace_changed',
          runId: native.runId,
          paths: native.paths,
        },
      ]
    case 'usage':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'usage_reported',
          runId: native.runId,
          usage: native.usage,
        },
      ]
    case 'checkpoint_created':
      return [
        {
          ...base(native.sourceEventId),
          type: 'checkpoint_created',
          checkpointId: `ckpt_${native.descriptor.lastEventSeq}_${native.descriptor.checksum.slice(0, 8)}`,
          metadata: toWireCheckpoint(native.descriptor),
        },
      ]
    case 'error':
      return [
        {
          ...base(native.sourceEventId, native.runId),
          type: 'error',
          runId: native.runId,
          message: native.message,
        },
      ]
  }
}
