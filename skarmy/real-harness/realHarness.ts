/**
 * RealHarnessBackend (spec §49).
 *
 * Implements the provider-neutral {@link AgentBackend} by driving the authorized
 * harness's `QueryEngine` (via the {@link QueryEngineLike} seam) and translating
 * its `SDKMessage` stream into {@link NativeAgentEvent}s. It owns the run
 * lifecycle, the permission bridge, the queue/steer/interrupt semantics, and
 * checkpoint serialization.
 *
 * The real engine is supplied through an {@link EngineFactory}; `connectReal
 * QueryEngine.ts` provides the binding to `src/QueryEngine.ts`. Tests inject a
 * stub engine, so this file is fully unit-testable without a live model.
 */

import type {
  AgentBackend,
  AgentSession,
  CheckpointDescriptor,
  NativeAgentEvent,
  PermissionResponse,
  ResumeOptions,
  StartOptions,
  UserMessage,
} from '../core/backend.ts'
import { AsyncChannel } from '../fake-harness/channel.ts'
import {
  type CreateEngineOptions,
  type EngineFactory,
  type PermissionDecision,
  type QueryEngineLike,
} from './sdkTypes.ts'
import { resultOutcome, TurnTranslator } from './translate.ts'
import { createHash } from 'node:crypto'

export interface RealHarnessOptions {
  factory: EngineFactory
  now?: () => string
  runtimeVersions?: {
    harnessVersion: string
    harnessCommitSha: string
    protocolVersion: string
    checkpointVersion: number
    templateVersion: string
  }
}

interface PendingPermission {
  requestId: string
  resolve: (decision: PermissionDecision) => void
}

class RealHarnessSession implements AgentSession {
  readonly sessionId: string
  private readonly channel = new AsyncChannel<NativeAgentEvent>()
  private readonly abortController = new AbortController()
  private engine: QueryEngineLike | null = null
  private readonly factory: EngineFactory
  private readonly now: () => string
  private readonly opts: RealHarnessOptions

  private runCounter = 0
  private running = false
  private currentRunId: string | null = null
  private eventSeq = 0
  private readonly queued: { text: string }[] = []
  private readonly pendingPermissions = new Map<string, PendingPermission>()

  constructor(sessionId: string, opts: RealHarnessOptions) {
    this.sessionId = sessionId
    this.factory = opts.factory
    this.now = opts.now ?? (() => new Date().toISOString())
    this.opts = opts
  }

  /** Construct the engine, wiring the permission bridge (spec §4). */
  async init(initialMessages?: unknown[]): Promise<void> {
    const createOpts: CreateEngineOptions = {
      initialMessages,
      abortController: this.abortController,
      canUseTool: (toolName, input, toolUseId) =>
        this.requestPermission(toolName, input, toolUseId),
    }
    this.engine = await this.factory(createOpts)
  }

  events(): AsyncIterable<NativeAgentEvent> {
    return this.channel
  }

  async send(message: UserMessage): Promise<void> {
    if (this.running) {
      // A run is active: queue per spec §24.1 (starts after current terminates).
      this.queued.push({ text: message.text })
      this.emit({
        type: 'workspace_changed',
        paths: [],
        sourceEventId: `queue:${this.eventSeq}`,
      })
      return
    }
    await this.runTurn(message.text)
  }

  async steer(message: UserMessage): Promise<void> {
    // The QueryEngineLike seam exposes no mid-run injection; steering an active
    // run is queued (spec §24.2 degradation), and starts a run when idle.
    if (this.running) {
      this.queued.push({ text: message.text })
      return
    }
    await this.runTurn(message.text)
  }

  async queue(message: UserMessage): Promise<void> {
    this.queued.push({ text: message.text })
  }

  async interrupt(): Promise<void> {
    if (!this.running || !this.currentRunId) return
    const runId = this.currentRunId
    this.emit({ type: 'run_interrupting', runId, sourceEventId: `${runId}:interrupting` })
    this.engine?.interrupt()
    this.abortController.abort()
    // run_interrupted is emitted by runTurn once the generator unwinds.
  }

  async respondToPermission(response: PermissionResponse): Promise<void> {
    const pending = this.pendingPermissions.get(response.requestId)
    if (!pending) return
    this.pendingPermissions.delete(response.requestId)
    if (this.currentRunId) {
      this.emit({
        type: 'tool_permission_response',
        runId: this.currentRunId,
        requestId: response.requestId,
        decision: response.decision,
        sourceEventId: `${response.requestId}:response`,
      })
    }
    pending.resolve(
      response.decision === 'deny'
        ? { behavior: 'deny', message: 'denied by user' }
        : { behavior: 'allow', updatedInput: response.updatedInput },
    )
  }

  async checkpoint(): Promise<CheckpointDescriptor> {
    const messages = this.engine?.getMessages() ?? []
    const bytes = Buffer.from(JSON.stringify({ messages }), 'utf8')
    const v = this.opts.runtimeVersions
    const descriptor: CheckpointDescriptor = {
      sessionId: this.sessionId,
      harnessVersion: v?.harnessVersion ?? 'unknown',
      harnessCommitSha: v?.harnessCommitSha ?? 'unknown',
      checkpointVersion: v?.checkpointVersion ?? 1,
      templateVersion: v?.templateVersion ?? 'unknown',
      protocolVersion: v?.protocolVersion ?? '1',
      commitSha: 'unknown',
      lastEventSeq: this.eventSeq,
      createdAt: this.now(),
      checksum: createHash('sha256').update(bytes).digest('hex'),
    }
    this.emit({
      type: 'checkpoint_created',
      descriptor,
      sourceEventId: `ckpt:${descriptor.lastEventSeq}`,
    })
    return descriptor
  }

  async close(): Promise<void> {
    this.abortController.abort()
    this.channel.close()
  }

  // ── internals ────────────────────────────────────────────────────────────

  private emit(event: NativeAgentEvent): void {
    this.eventSeq++
    this.channel.push(event)
  }

  private requestPermission(
    toolName: string,
    input: Record<string, unknown>,
    toolUseId: string,
  ): Promise<PermissionDecision> {
    const requestId = `perm:${toolUseId}`
    const runId = this.currentRunId ?? `run_${this.runCounter}`
    this.emit({
      type: 'tool_permission_request',
      runId,
      requestId,
      toolName,
      input,
      sourceEventId: `${requestId}:request`,
    })
    return new Promise<PermissionDecision>((resolve) => {
      this.pendingPermissions.set(requestId, { requestId, resolve })
    })
  }

  private async runTurn(text: string): Promise<void> {
    if (!this.engine) throw new Error('engine not initialized; call init() first')
    this.running = true
    const runId = `run_${++this.runCounter}`
    this.currentRunId = runId
    this.emit({ type: 'run_started', runId, sourceEventId: `${runId}:start` })

    const translator = new TurnTranslator({ runId })
    let outcome: { ok: true } | { ok: false; error: string } | null = null
    let aborted = false

    try {
      for await (const sdk of this.engine.submitMessage(text)) {
        if (sdk.type === 'result') {
          outcome = resultOutcome(
            (sdk as { subtype: string }).subtype,
          )
          continue
        }
        for (const ev of translator.translate(sdk)) this.emit(ev)
      }
    } catch (err) {
      if (this.abortController.signal.aborted) {
        aborted = true
      } else {
        outcome = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }

    if (this.abortController.signal.aborted) aborted = true

    if (aborted) {
      this.emit({ type: 'run_interrupted', runId, sourceEventId: `${runId}:interrupted` })
    } else if (outcome && !outcome.ok) {
      this.emit({
        type: 'run_failed',
        runId,
        error: outcome.error,
        sourceEventId: `${runId}:failed`,
      })
    } else {
      this.emit({ type: 'run_completed', runId, sourceEventId: `${runId}:completed` })
    }

    this.running = false
    this.currentRunId = null

    // Dispatch the next queued message after termination (spec §24.1).
    if (!aborted && this.queued.length > 0) {
      const next = this.queued.shift()
      if (next) await this.runTurn(next.text)
    }
  }
}

export class RealHarnessBackend implements AgentBackend {
  private readonly opts: RealHarnessOptions

  constructor(opts: RealHarnessOptions) {
    this.opts = opts
  }

  async start(options: StartOptions): Promise<AgentSession> {
    const session = new RealHarnessSession(options.sessionId, this.opts)
    await session.init()
    return session
  }

  async resume(options: ResumeOptions): Promise<AgentSession> {
    const session = new RealHarnessSession(options.sessionId, this.opts)
    // In production, initialMessages come from the restored checkpoint/transcript
    // (spec §31). The factory receives them and seeds the engine.
    await session.init([])
    return session
  }
}
