/**
 * Headless harness server over a unix socket (boundaries.md §2.1).
 *
 * Binds `--socket /run/skarmy/agent.sock`, speaks NDJSON command/response/event
 * frames ({@link import('../protocol/wire.ts')}), and drives an
 * {@link AgentBackend} via the {@link HeadlessServer} dispatcher. This is the
 * adapter ⇄ harness link the product team codes against.
 *
 * Transport-only: it owns no provider credentials and no product concerns
 * (auth, billing, sequencing) — those live above the adapter (§0, §1).
 */

import { createServer, type Server, type Socket } from 'node:net'
import type { AgentBackend } from '../core/backend.ts'
import type { ModelCapabilities } from '../core/model.ts'
import { HeadlessServer, type HeadlessCommand } from '../headless/server.ts'
import {
  encodeFrame,
  mapPermissionDecision,
  NdjsonDecoder,
  PROTOCOL_VERSION,
  toWireEvents,
  type WireCommand,
  type WireCommandEnvelope,
  type WireEvent,
} from '../protocol/wire.ts'

export interface HarnessVersions {
  harnessVersion: string
  harnessCommitSha: string
}

export interface SocketHarnessServerOptions {
  backend: AgentBackend
  capabilities: ModelCapabilities
  versions: HarnessVersions
}

/** Default capability descriptor for a streaming, tool-using runtime (§2.7). */
export const DEFAULT_CAPABILITIES: ModelCapabilities = {
  streaming: true,
  toolUse: true,
  parallelToolUse: true,
  structuredOutput: true,
  reasoning: 'streaming',
  promptCaching: 'explicit',
  images: true,
  documents: true,
  continuation: false,
  contextWindow: 200_000,
  maxOutputTokens: 8192,
}

/**
 * One connection's session lifecycle. The product expects a single adapter ⇄
 * harness link, so each connection gets a fresh {@link HeadlessServer}.
 */
class Connection {
  private readonly decoder = new NdjsonDecoder()
  private readonly headless: HeadlessServer
  private sessionId = ''

  constructor(
    private readonly socket: Socket,
    private readonly opts: SocketHarnessServerOptions,
  ) {
    this.headless = new HeadlessServer({
      backend: opts.backend,
      onEvent: (native) => {
        for (const wire of toWireEvents(native, { sessionId: this.sessionId })) {
          this.emit(wire)
        }
      },
    })
    socket.on('data', (chunk) => void this.onData(chunk))
  }

  private emit(event: WireEvent): void {
    this.socket.write(encodeFrame({ kind: 'event', event }))
  }

  private respond(id: string, ok: boolean, result?: unknown, error?: string): void {
    this.socket.write(encodeFrame({ kind: 'response', id, ok, result, error }))
  }

  private async onData(chunk: Buffer): Promise<void> {
    let frames: unknown[]
    try {
      frames = this.decoder.push(chunk)
    } catch (err) {
      this.respond('', false, undefined, `bad frame: ${err instanceof Error ? err.message : err}`)
      return
    }
    for (const frame of frames) {
      const env = frame as WireCommandEnvelope
      if (env?.kind !== 'command' || typeof env.id !== 'string') {
        this.respond('', false, undefined, 'expected a command envelope')
        continue
      }
      await this.handle(env.id, env.payload)
    }
  }

  private async handle(id: string, cmd: WireCommand): Promise<void> {
    const headlessCmd = this.toHeadless(cmd)
    if (!headlessCmd) {
      this.respond(id, false, undefined, `unknown command: ${(cmd as { command?: string }).command}`)
      return
    }

    if (cmd.command === 'start_session') this.sessionId = cmd.sessionId
    if (cmd.command === 'resume_session') this.sessionId = cmd.sessionId

    // permission_response can carry an interrupt side effect (§2.11).
    let alsoInterrupt = false
    if (cmd.command === 'permission_response') {
      alsoInterrupt = mapPermissionDecision(cmd.decision).interrupt
    }

    const res = await this.headless.handle(headlessCmd)

    if (cmd.command === 'health') {
      this.respond(id, res.ok, { healthy: res.ok, capabilities: this.opts.capabilities })
    } else {
      this.respond(id, res.ok, res.ok ? res.result : undefined, res.ok ? undefined : res.error)
    }

    // Lifecycle events the server originates (not from the harness loop).
    if (cmd.command === 'start_session' && res.ok) {
      this.emit({
        type: 'session_started',
        sessionId: this.sessionId,
        sourceEventId: `${this.sessionId}:session_started`,
        createdAt: new Date(0).toISOString(),
        capabilities: this.opts.capabilities,
        harnessVersion: this.opts.versions.harnessVersion,
        harnessCommitSha: this.opts.versions.harnessCommitSha,
        protocolVersion: PROTOCOL_VERSION,
      })
    }
    if (cmd.command === 'resume_session' && res.ok) {
      this.emit({
        type: 'session_resumed',
        sessionId: this.sessionId,
        sourceEventId: `${this.sessionId}:session_resumed`,
        createdAt: new Date(0).toISOString(),
        fromCheckpointId: cmd.checkpointId,
        lastEventSeq: cmd.lastEventSeq,
      })
    }
    if (alsoInterrupt) await this.headless.handle({ command: 'interrupt' })
  }

  private toHeadless(cmd: WireCommand): HeadlessCommand | null {
    switch (cmd.command) {
      case 'start_session':
        return {
          command: 'start_session',
          options: {
            sessionId: cmd.sessionId,
            workspaceDir: cmd.workspaceDir,
            sessionDir: cmd.sessionDir,
            modelAlias: cmd.modelAlias,
          },
        }
      case 'resume_session':
        return { command: 'resume_session', sessionId: cmd.sessionId, lastEventSeq: cmd.lastEventSeq }
      case 'user_message':
        return { command: 'user_message', text: cmd.text, attachments: cmd.attachments }
      case 'steer':
        return { command: 'steer', text: cmd.text }
      case 'queue':
        return { command: 'queue', text: cmd.text }
      case 'interrupt':
        return { command: 'interrupt' }
      case 'permission_response': {
        const mapped = mapPermissionDecision(cmd.decision)
        return {
          command: 'permission_response',
          requestId: cmd.permissionId,
          decision: mapped.decision,
          updatedInput: cmd.updatedInput,
        }
      }
      case 'checkpoint':
        return { command: 'checkpoint' }
      case 'health':
        return { command: 'health' }
      case 'shutdown':
        return { command: 'shutdown' }
      default:
        return null
    }
  }
}

export class SocketHarnessServer {
  private server: Server | null = null

  constructor(private readonly opts: SocketHarnessServerOptions) {}

  /** Begin listening on a unix socket path. Resolves once bound. */
  listen(socketPath: string): Promise<void> {
    this.server = createServer((socket) => {
      new Connection(socket, this.opts)
    })
    return new Promise((resolve, reject) => {
      this.server?.once('error', reject)
      this.server?.listen(socketPath, () => resolve())
    })
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) return resolve()
      this.server.close(() => resolve())
    })
  }
}
