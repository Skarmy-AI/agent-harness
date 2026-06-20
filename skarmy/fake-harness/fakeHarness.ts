/**
 * Fake harness (spec §43).
 *
 * Implements the same adapter-facing contract ({@link AgentBackend}) as the real
 * harness so the broker and UI teams can develop without the authorized source.
 * Behavior is selected by a scenario name.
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
import { AsyncChannel } from './channel.ts'

export type Scenario =
  | 'normal'
  | 'slow-stream'
  | 'permission'
  | 'tool-failure'
  | 'retry'
  | 'interrupt'
  | 'queue'
  | 'steer'
  | 'crash-mid-message'
  | 'duplicate-events'
  | 'out-of-order-events'
  | 'checkpoint'
  | 'resume'
  | 'provider-rate-limit'
  | 'large-output'

export interface FakeHarnessOptions {
  scenario: Scenario
  /** Deterministic id generator (avoids time/random in tests). */
  idFactory?: () => string
}

let globalCounter = 0
function defaultId(): string {
  return `evt_${++globalCounter}`
}

class FakeSession implements AgentSession {
  readonly sessionId: string
  private readonly channel = new AsyncChannel<NativeAgentEvent>()
  private readonly scenario: Scenario
  private readonly id: () => string
  private runCounter = 0
  private interrupted = false
  private pendingPermission: string | null = null

  constructor(sessionId: string, scenario: Scenario, id: () => string) {
    this.sessionId = sessionId
    this.scenario = scenario
    this.id = id
  }

  events(): AsyncIterable<NativeAgentEvent> {
    return this.channel
  }

  async send(message: UserMessage): Promise<void> {
    await this.runScenario(message)
  }

  async steer(_message: UserMessage): Promise<void> {
    // Steering injects into the active run (spec §24.2).
    this.emit({ type: 'thinking_status', runId: this.currentRunId(), active: true, sourceEventId: this.id() })
  }

  async queue(_message: UserMessage): Promise<void> {
    // Queue is handled by the broker FIFO; the fake just acknowledges silently.
  }

  async interrupt(): Promise<void> {
    this.interrupted = true
    const runId = this.currentRunId()
    this.emit({ type: 'run_interrupting', runId, sourceEventId: this.id() })
    // Acknowledge termination only after the transition (spec §24.3).
    this.emit({ type: 'run_interrupted', runId, sourceEventId: this.id() })
  }

  async respondToPermission(response: PermissionResponse): Promise<void> {
    if (!this.pendingPermission) return
    const runId = this.currentRunId()
    this.emit({
      type: 'tool_permission_response',
      runId,
      requestId: response.requestId,
      decision: response.decision,
      sourceEventId: this.id(),
    })
    this.pendingPermission = null
    if (response.decision !== 'deny') {
      this.emitToolExecution(runId, 'FileWrite')
    }
    this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
  }

  async checkpoint(): Promise<CheckpointDescriptor> {
    const descriptor: CheckpointDescriptor = {
      sessionId: this.sessionId,
      harnessVersion: 'fake-1',
      harnessCommitSha: 'fakesha',
      checkpointVersion: 1,
      templateVersion: 'fake-template',
      protocolVersion: '1',
      commitSha: 'commitsha',
      lastEventSeq: globalCounter,
      createdAt: new Date(0).toISOString(),
      checksum: 'deadbeef',
    }
    this.emit({ type: 'checkpoint_created', descriptor, sourceEventId: this.id() })
    return descriptor
  }

  async close(): Promise<void> {
    this.channel.close()
  }

  private currentRunId(): string {
    return `run_${this.runCounter}`
  }

  private emit(event: NativeAgentEvent): void {
    this.channel.push(event)
  }

  private startRun(): string {
    const runId = `run_${++this.runCounter}`
    this.emit({ type: 'run_started', runId, sourceEventId: this.id() })
    return runId
  }

  private emitText(runId: string, text: string): string {
    const messageId = `msg_${runId}`
    this.emit({ type: 'assistant_message_started', runId, messageId, sourceEventId: this.id() })
    let byteOffset = 0
    const chunks = text.match(/.{1,8}/gs) ?? [text]
    chunks.forEach((chunk, i) => {
      this.emit({
        type: 'assistant_partial',
        runId,
        messageId,
        deltaIndex: i,
        utf8ByteOffset: byteOffset,
        text: chunk,
        sourceEventId: this.id(),
      })
      byteOffset += Buffer.byteLength(chunk, 'utf8')
    })
    this.emit({
      type: 'assistant_text',
      runId,
      messageId,
      message: {
        id: messageId,
        runId,
        role: 'assistant',
        blocks: [{ type: 'text', text }],
        createdAt: new Date(0).toISOString(),
      },
      sourceEventId: this.id(),
    })
    return messageId
  }

  private emitToolExecution(runId: string, toolName: string, fail = false): void {
    const callId = `tc_${this.id()}`
    this.emit({
      type: 'tool_call',
      runId,
      call: { id: callId, name: toolName, input: { path: 'a.txt', content: 'hi' } },
      sourceEventId: this.id(),
    })
    this.emit({
      type: 'tool_result',
      runId,
      toolCallId: callId,
      result: {
        toolCallId: callId,
        content: [{ type: 'text', text: fail ? 'error: denied' : 'ok' }],
        isError: fail,
      },
      sourceEventId: this.id(),
    })
    this.emit({ type: 'workspace_changed', runId, paths: ['a.txt'], sourceEventId: this.id() })
  }

  private async runScenario(_message: UserMessage): Promise<void> {
    const runId = this.startRun()
    switch (this.scenario) {
      case 'normal':
      case 'slow-stream':
        this.emitText(runId, 'Hello, here is your answer.')
        this.emit({ type: 'usage', runId, usage: { inputTokens: 10, outputTokens: 6 }, sourceEventId: this.id() })
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'permission': {
        const requestId = `perm_${this.id()}`
        this.pendingPermission = requestId
        this.emit({
          type: 'tool_permission_request',
          runId,
          requestId,
          toolName: 'FileWrite',
          input: { path: 'a.txt', content: 'hi' },
          sourceEventId: this.id(),
        })
        // Waits for respondToPermission() to continue.
        break
      }
      case 'tool-failure':
        this.emitToolExecution(runId, 'Bash', true)
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'retry':
        this.emit({ type: 'error', runId, message: 'transient overload, retrying', sourceEventId: this.id() })
        this.emitText(runId, 'Recovered after retry.')
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'interrupt':
        this.emitText(runId, 'Starting a long task...')
        // Caller is expected to invoke interrupt().
        break
      case 'queue':
      case 'steer':
        this.emitText(runId, 'Working on it.')
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'crash-mid-message': {
        const messageId = `msg_${runId}`
        this.emit({ type: 'assistant_message_started', runId, messageId, sourceEventId: this.id() })
        this.emit({
          type: 'assistant_partial',
          runId,
          messageId,
          deltaIndex: 0,
          utf8ByteOffset: 0,
          text: 'partial...',
          sourceEventId: this.id(),
        })
        this.emit({ type: 'run_failed', runId, error: 'process crashed mid-message', sourceEventId: this.id() })
        break
      }
      case 'duplicate-events': {
        const dupId = this.id()
        // Same sourceEventId emitted twice — broker must dedupe (spec §21.2).
        this.emit({ type: 'tool_call', runId, call: { id: 'd1', name: 'Read', input: {} }, sourceEventId: dupId })
        this.emit({ type: 'tool_call', runId, call: { id: 'd1', name: 'Read', input: {} }, sourceEventId: dupId })
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      }
      case 'out-of-order-events':
        // Adapter/broker assign monotonic seq regardless of native arrival order.
        this.emitText(runId, 'ordered')
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'checkpoint':
        this.emitText(runId, 'Done; checkpointing.')
        await this.checkpoint()
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'resume':
        this.emitText(runId, 'Resumed from prior state.')
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
      case 'provider-rate-limit':
        this.emit({ type: 'error', runId, message: 'rate_limit: 429', sourceEventId: this.id() })
        this.emit({ type: 'run_failed', runId, error: 'rate limited', sourceEventId: this.id() })
        break
      case 'large-output':
        this.emitText(runId, 'x'.repeat(4096))
        this.emit({ type: 'run_completed', runId, sourceEventId: this.id() })
        break
    }
  }
}

export class FakeHarness implements AgentBackend {
  private readonly scenario: Scenario
  private readonly id: () => string

  constructor(opts: FakeHarnessOptions) {
    this.scenario = opts.scenario
    this.id = opts.idFactory ?? defaultId
  }

  async start(options: StartOptions): Promise<AgentSession> {
    return new FakeSession(options.sessionId, this.scenario, this.id)
  }

  async resume(options: ResumeOptions): Promise<AgentSession> {
    return new FakeSession(options.sessionId, this.scenario, this.id)
  }
}
