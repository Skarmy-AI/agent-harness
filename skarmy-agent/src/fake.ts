import net from "node:net";
import {
  NdjsonParser,
  encodeLine,
  DEFAULT_CAPABILITIES,
  type Capabilities,
  type NativeCmd,
} from "./protocol.ts";

export type ScenarioName =
  | "normal"
  | "slow-stream"
  | "permission"
  | "interrupt"
  | "queue"
  | "steer"
  | "tool-failure"
  | "crash-mid-message"
  | "duplicate-events"
  | "checkpoint-resume";

export const SCENARIOS: ScenarioName[] = [
  "normal", "slow-stream", "permission", "interrupt", "queue", "steer",
  "tool-failure", "crash-mid-message", "duplicate-events", "checkpoint-resume",
];

const b = (s: string) => Buffer.byteLength(s, "utf8");

interface Conn {
  socket: net.Socket;
  parser: NdjsonParser;
  seq: number;
  runs: number;
  msgs: number;
  tools: number;
  perms: number;
  timers: Set<NodeJS.Timeout>;
  pending?: () => void;
}

const KNOWN = new Set([
  "start_session", "resume_session", "user_message", "steer", "queue",
  "interrupt", "permission_response", "checkpoint", "health", "shutdown",
]);

/**
 * Reference producer of ../PROTOCOL.md. Deterministic per-scenario event streams
 * so the product can build & conformance-test the adapter without a real model or E2B.
 */
export class FakeHarness {
  private server?: net.Server;
  private readonly scenario: ScenarioName;
  private readonly conns = new Set<Conn>();
  private readonly caps: Capabilities;

  constructor(opts?: { scenario?: ScenarioName; capabilities?: Partial<Capabilities> }) {
    this.scenario = opts?.scenario ?? "normal";
    this.caps = { ...DEFAULT_CAPABILITIES, ...(opts?.capabilities ?? {}) };
  }

  listen(socketPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((s) => this.onConn(s));
      this.server.once("error", reject);
      this.server.listen(socketPath, () => resolve());
    });
  }

  close(): Promise<void> {
    for (const c of this.conns) {
      for (const t of c.timers) clearTimeout(t);
      c.socket.destroy();
    }
    this.conns.clear();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private onConn(socket: net.Socket) {
    socket.setEncoding("utf8");
    const conn: Conn = { socket, parser: new NdjsonParser(), seq: 0, runs: 0, msgs: 0, tools: 0, perms: 0, timers: new Set() };
    this.conns.add(conn);
    socket.on("data", (d: string) => {
      let msgs: unknown[];
      try { msgs = conn.parser.push(d); } catch { socket.destroy(); return; }
      for (const m of msgs) this.onCmd(conn, m as NativeCmd);
    });
    socket.on("close", () => { for (const t of conn.timers) clearTimeout(t); this.conns.delete(conn); });
    socket.on("error", () => {});
  }

  private ack(conn: Conn, cmdId: string) { conn.socket.write(encodeLine({ type: "ack", cmdId })); }

  private emit(conn: Conn, event: string, payload: Record<string, unknown>, runId?: string) {
    conn.seq += 1;
    conn.socket.write(encodeLine({ type: "event", event, seq: conn.seq, runId, ts: new Date().toISOString(), payload }));
  }

  private onCmd(conn: Conn, cmd: NativeCmd) {
    if (!cmd || cmd.type !== "cmd") return;
    if (!KNOWN.has(cmd.cmd)) {
      conn.socket.write(encodeLine({ type: "nack", cmdId: cmd.cmdId, error: { code: "unknown_cmd", message: String(cmd.cmd) } }));
      return;
    }
    this.ack(conn, cmd.cmdId);
    switch (cmd.cmd) {
      case "start_session":
        this.emit(conn, "session_started", { sessionId: "fake-session", capabilities: this.caps, model: cmd.payload.model ?? "fake", tools: ["Write", "Bash", "Read"] });
        return;
      case "resume_session":
        this.emit(conn, "session_resumed", { sessionId: "fake-session", capabilities: this.caps, fromCheckpointId: (cmd.payload.checkpoint as { checkpointId?: string })?.checkpointId ?? "ckpt", lastRunId: `run_${conn.runs}` });
        return;
      case "user_message":
      case "steer":
      case "queue":
        this.turn(conn, String(cmd.payload.text ?? ""), String(cmd.payload.mode ?? (cmd.cmd === "queue" ? "queue" : "steer")));
        return;
      case "permission_response": {
        const runId = `run_${conn.runs}`;
        this.emit(conn, "permission_resolved", { permissionId: cmd.payload.permissionId, decision: cmd.payload.decision }, runId);
        if (String(cmd.payload.decision).startsWith("allow")) conn.pending?.();
        else this.emit(conn, "run_completed", { runId, stopReason: "permission_denied" }, runId);
        conn.pending = undefined;
        return;
      }
      case "interrupt": {
        const runId = `run_${conn.runs}`;
        for (const t of conn.timers) clearTimeout(t);
        conn.timers.clear();
        this.emit(conn, "run_interrupting", { runId }, runId);
        this.emit(conn, "run_interrupted", { runId }, runId);
        const then = cmd.payload.then as { text?: string; mode?: string } | undefined;
        if (then?.text) this.turn(conn, then.text, then.mode ?? "steer");
        return;
      }
      case "checkpoint":
        this.emit(conn, "checkpoint_created", { checkpointId: `ckpt_${conn.runs}`, checkpointVersion: 1, lastRunId: `run_${conn.runs}`, checksum: "deadbeef" });
        return;
      case "health":
        this.emit(conn, "health", { capabilities: this.caps, uptimeSec: 0 });
        return;
      case "shutdown":
        if (cmd.payload.checkpoint) this.emit(conn, "checkpoint_created", { checkpointId: `ckpt_${conn.runs}`, checkpointVersion: 1, lastRunId: `run_${conn.runs}`, checksum: "deadbeef" });
        conn.socket.end();
        return;
    }
  }

  private turn(conn: Conn, _text: string, mode: string) {
    const runId = `run_${++conn.runs}`;
    this.emit(conn, "run_started", { runId, trigger: mode === "queue" ? "queue" : "user" }, runId);
    const msgId = `m_${++conn.msgs}`;
    this.emit(conn, "assistant_message_started", { messageId: msgId, runId }, runId);
    const full = "Building your app now.";
    const cut = 9;
    const delta = (i: number, off: number, text: string) =>
      this.emit(conn, "assistant_text_delta", { messageId: msgId, runId, deltaIndex: i, utf8ByteOffset: off, text }, runId);

    delta(0, 0, full.slice(0, cut));
    if (this.scenario === "crash-mid-message") {
      const t = setTimeout(() => conn.socket.destroy(), 5);
      conn.timers.add(t);
      return;
    }
    delta(1, b(full.slice(0, cut)), full.slice(cut));
    this.emit(conn, "assistant_message_completed", { messageId: msgId, runId, text: full }, runId);

    if (this.scenario === "interrupt") {
      const tick = () => { this.emit(conn, "reasoning_status", { runId, status: "thinking" }, runId); const t = setTimeout(tick, 25); conn.timers.add(t); };
      tick();
      return;
    }

    const toolId = `t_${++conn.tools}`;
    if (this.scenario === "permission") {
      const permissionId = `perm_${++conn.perms}`;
      this.emit(conn, "permission_requested", { permissionId, toolCallId: toolId, runId, toolName: "Bash", operation: "rm -rf /tmp/x", riskLevel: "high", requestedScope: "once" }, runId);
      conn.pending = () => this.runTool(conn, runId, toolId);
      return;
    }
    this.runTool(conn, runId, toolId);
  }

  private runTool(conn: Conn, runId: string, toolId: string) {
    this.emit(conn, "tool_call_started", { toolCallId: toolId, runId, name: "Write", input: { path: "app/page.tsx", contents: "export default function Page(){return null}" } }, runId);
    this.emit(conn, "workspace_changed", { runId, files: [{ path: "app/page.tsx", change: "added" }] }, runId);
    if (this.scenario === "tool-failure") {
      this.emit(conn, "tool_failed", { toolCallId: toolId, runId, ok: false, error: { code: "EACCES", message: "permission denied" } }, runId);
    } else {
      this.emit(conn, "tool_result", { toolCallId: toolId, runId, ok: true, result: "wrote app/page.tsx" }, runId);
      if (this.scenario === "duplicate-events") this.emit(conn, "tool_result", { toolCallId: toolId, runId, ok: true, result: "wrote app/page.tsx" }, runId);
    }
    this.emit(conn, "tool_call_completed", { toolCallId: toolId, runId }, runId);
    this.emit(conn, "run_completed", { runId, stopReason: "end_turn", summary: "Built your app" }, runId);
  }
}
