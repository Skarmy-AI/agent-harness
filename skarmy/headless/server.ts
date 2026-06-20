/**
 * Headless harness server (spec §14).
 *
 * The primary production entrypoint is headless, not the interactive TUI. This
 * is a transport-agnostic command dispatcher over an {@link AgentBackend}; a
 * real entrypoint binds it to a unix socket (spec §14 production command). It
 * implements the required command set (spec §14.1).
 */

import type {
  AgentBackend,
  AgentSession,
  NativeAgentEvent,
  StartOptions,
} from '../core/backend.ts'

/** Commands accepted by the headless server (spec §14.1). */
export type HeadlessCommand =
  | { command: 'start_session'; options: StartOptions }
  | { command: 'resume_session'; sessionId: string; lastEventSeq?: number }
  | { command: 'user_message'; text: string; attachments?: string[] }
  | { command: 'steer'; text: string }
  | { command: 'queue'; text: string }
  | { command: 'interrupt' }
  | {
      command: 'permission_response'
      requestId: string
      decision: 'allow' | 'allow_always' | 'deny'
      updatedInput?: Record<string, unknown>
    }
  | { command: 'checkpoint' }
  | { command: 'health' }
  | { command: 'shutdown' }

export type HeadlessResponse =
  | { ok: true; result?: unknown }
  | { ok: false; error: string }

export interface HeadlessServerOptions {
  backend: AgentBackend
  /** Receives every native event from the active session. */
  onEvent: (event: NativeAgentEvent) => void
}

export class HeadlessServer {
  private readonly backend: AgentBackend
  private readonly onEvent: (event: NativeAgentEvent) => void
  private session: AgentSession | null = null
  private pumping = false

  constructor(opts: HeadlessServerOptions) {
    this.backend = opts.backend
    this.onEvent = opts.onEvent
  }

  get hasSession(): boolean {
    return this.session != null
  }

  async handle(cmd: HeadlessCommand): Promise<HeadlessResponse> {
    try {
      switch (cmd.command) {
        case 'start_session':
          this.session = await this.backend.start(cmd.options)
          this.pump()
          return { ok: true, result: { sessionId: cmd.options.sessionId } }
        case 'resume_session':
          this.session = await this.backend.resume({
            sessionId: cmd.sessionId,
            workspaceDir: '',
            sessionDir: '',
            modelAlias: '',
            lastEventSeq: cmd.lastEventSeq,
          })
          this.pump()
          return { ok: true, result: { sessionId: cmd.sessionId } }
        case 'user_message':
          await this.requireSession().send({ text: cmd.text, attachments: cmd.attachments })
          return { ok: true }
        case 'steer':
          await this.requireSession().steer({ text: cmd.text })
          return { ok: true }
        case 'queue':
          await this.requireSession().queue({ text: cmd.text })
          return { ok: true }
        case 'interrupt':
          await this.requireSession().interrupt()
          return { ok: true }
        case 'permission_response':
          await this.requireSession().respondToPermission({
            requestId: cmd.requestId,
            decision: cmd.decision,
            updatedInput: cmd.updatedInput,
          })
          return { ok: true }
        case 'checkpoint': {
          const descriptor = await this.requireSession().checkpoint()
          return { ok: true, result: descriptor }
        }
        case 'health':
          return { ok: true, result: { healthy: this.session != null } }
        case 'shutdown':
          await this.session?.close()
          this.session = null
          return { ok: true }
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private requireSession(): AgentSession {
    if (!this.session) throw new Error('no active session; start_session first')
    return this.session
  }

  private pump(): void {
    if (this.pumping || !this.session) return
    this.pumping = true
    const session = this.session
    void (async () => {
      try {
        for await (const event of session.events()) this.onEvent(event)
      } finally {
        this.pumping = false
      }
    })()
  }
}
