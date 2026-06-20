/**
 * Canonical native socket protocol (harness ⇄ adapter), per ../PROTOCOL.md.
 * NDJSON over a unix domain socket. Standalone (Node built-ins only) so the
 * package runs without the heavy Claude Code toolchain. The Vibe product mirrors
 * these shapes in skarmyvibe/src/edge/adapter/native-protocol.ts.
 */

export const NATIVE_PROTOCOL_VERSION = 1;
export const MAX_LINE_BYTES = 1024 * 1024;

export type RunMode = "steer" | "queue";
export type NativeDecision = "allow_once" | "allow_for_run" | "deny" | "interrupt";

export type NativeCmdName =
  | "start_session"
  | "resume_session"
  | "user_message"
  | "steer"
  | "queue"
  | "interrupt"
  | "permission_response"
  | "checkpoint"
  | "health"
  | "shutdown";

export interface NativeCmd {
  type: "cmd";
  cmd: NativeCmdName;
  cmdId: string;
  payload: Record<string, unknown>;
}

export type NativeEventName =
  | "session_started"
  | "session_resumed"
  | "run_started"
  | "run_completed"
  | "run_failed"
  | "run_interrupting"
  | "run_interrupted"
  | "assistant_message_started"
  | "assistant_text_delta"
  | "assistant_message_completed"
  | "reasoning_status"
  | "tool_call_started"
  | "tool_call_completed"
  | "tool_result"
  | "tool_failed"
  | "permission_requested"
  | "permission_resolved"
  | "workspace_changed"
  | "checkpoint_created"
  | "usage_reported"
  | "error"
  | "health";

export interface NativeAck { type: "ack"; cmdId: string; }
export interface NativeNack { type: "nack"; cmdId: string; error: { code: string; message: string }; }
export interface NativeEvent {
  type: "event";
  event: NativeEventName;
  seq: number;
  runId?: string;
  ts: string;
  payload: Record<string, unknown>;
}
export type NativeServerMsg = NativeAck | NativeNack | NativeEvent;

export interface Capabilities {
  streaming: boolean;
  toolUse: boolean;
  parallelToolUse: boolean;
  streamedReasoning: boolean;
  promptCaching: boolean;
  imageSupport: boolean;
  documentSupport: boolean;
  contextWindow: number;
  maxOutput: number;
  continuation: boolean;
  midTurnSteer: boolean;
  checkpointVersion: number;
  harnessVersion: string;
  protocolVersion: 1;
}

export const DEFAULT_CAPABILITIES: Capabilities = {
  streaming: true,
  toolUse: true,
  parallelToolUse: true,
  streamedReasoning: true,
  promptCaching: true,
  imageSupport: true,
  documentSupport: true,
  contextWindow: 200000,
  maxOutput: 64000,
  continuation: true,
  midTurnSteer: false,
  checkpointVersion: 1,
  harnessVersion: "0.1.0",
  protocolVersion: 1,
};

export function encodeLine(obj: unknown): string {
  return JSON.stringify(obj) + "\n";
}

/** Incremental NDJSON parser: feed chunks, get back parsed objects. */
export class NdjsonParser {
  private buf = "";
  push(chunk: string): unknown[] {
    this.buf += chunk;
    const out: unknown[] = [];
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (line.length === 0) continue;
      if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) throw new Error("NDJSON line too long");
      out.push(JSON.parse(line));
    }
    if (Buffer.byteLength(this.buf, "utf8") > MAX_LINE_BYTES) throw new Error("NDJSON line too long");
    return out;
  }
}
