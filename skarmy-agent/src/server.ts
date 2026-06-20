import net from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  NdjsonParser,
  encodeLine,
  DEFAULT_CAPABILITIES,
  type Capabilities,
  type NativeCmd,
} from "./protocol.ts";
import { SdkMapper } from "./sdk-map.ts";

export interface SkarmyAgentServerOpts {
  workspace: string;
  sessionDir?: string;
  capabilities?: Partial<Capabilities>;
  /** Override the spawned engine (default: the `claude` CLI in stream-json mode). For tests. */
  spawn?: { cmd: string; args: string[] };
}

/** Default headless Claude Code invocation: NDJSON SDK messages in/out, stdio permissions. */
function defaultSpawn(): { cmd: string; args: string[] } {
  return {
    cmd: process.env.SKARMY_CLAUDE_BIN ?? "claude",
    args: ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio"],
  };
}

/** Map SKARMY_MODEL_* env to the engine's ANTHROPIC_* so inference flows through the gateway. */
function engineEnv(): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...process.env };
  if (process.env.SKARMY_MODEL_GATEWAY_URL) e.ANTHROPIC_BASE_URL = process.env.SKARMY_MODEL_GATEWAY_URL;
  if (process.env.SKARMY_MODEL_GATEWAY_TOKEN) e.ANTHROPIC_AUTH_TOKEN = process.env.SKARMY_MODEL_GATEWAY_TOKEN;
  if (process.env.SKARMY_MODEL_ALIAS) e.ANTHROPIC_MODEL = process.env.SKARMY_MODEL_ALIAS;
  // Never select Bedrock/Vertex/Foundry inside the sandbox.
  delete e.CLAUDE_CODE_USE_BEDROCK;
  delete e.CLAUDE_CODE_USE_VERTEX;
  delete e.CLAUDE_CODE_USE_FOUNDRY;
  return e;
}

interface Conn {
  socket: net.Socket;
  parser: NdjsonParser;
  seq: number;
  runs: number;
  currentRunId: string | null;
  child?: ChildProcessWithoutNullStreams;
  childOut: NdjsonParser;
  mapper: SdkMapper;
  checkpoints: number;
}

const KNOWN = new Set([
  "start_session", "resume_session", "user_message", "steer", "queue",
  "interrupt", "permission_response", "checkpoint", "health", "shutdown",
]);

/**
 * Headless Skarmy agent server: speaks ../PROTOCOL.md over a unix socket and bridges
 * to the Claude Code engine (`claude -p --output-format stream-json`). The SDK message
 * stream is translated to native events by SdkMapper; run lifecycle (run_started/ended)
 * is synthesized around user turns. The harness never holds a provider credential.
 */
export class SkarmyAgentServer {
  private server?: net.Server;
  private readonly opts: SkarmyAgentServerOpts;
  private readonly caps: Capabilities;
  private readonly conns = new Set<Conn>();

  constructor(opts: SkarmyAgentServerOpts) {
    this.opts = opts;
    this.caps = { ...DEFAULT_CAPABILITIES, ...(opts.capabilities ?? {}) };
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
      c.child?.kill("SIGTERM");
      c.socket.destroy();
    }
    this.conns.clear();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private onConn(socket: net.Socket) {
    socket.setEncoding("utf8");
    const conn: Conn = {
      socket, parser: new NdjsonParser(), seq: 0, runs: 0, currentRunId: null,
      childOut: new NdjsonParser(), mapper: new SdkMapper(this.caps), checkpoints: 0,
    };
    this.conns.add(conn);
    socket.on("data", (d: string) => {
      let msgs: unknown[];
      try { msgs = conn.parser.push(d); } catch { socket.destroy(); return; }
      for (const m of msgs) this.onCmd(conn, m as NativeCmd);
    });
    socket.on("close", () => { conn.child?.kill("SIGTERM"); this.conns.delete(conn); });
    socket.on("error", () => {});
  }

  private ack(conn: Conn, cmdId: string) { conn.socket.write(encodeLine({ type: "ack", cmdId })); }
  private nack(conn: Conn, cmdId: string, code: string, message: string) {
    conn.socket.write(encodeLine({ type: "nack", cmdId, error: { code, message } }));
  }

  private emit(conn: Conn, event: string, payload: Record<string, unknown>, runId?: string) {
    conn.seq += 1;
    conn.socket.write(encodeLine({ type: "event", event, seq: conn.seq, runId, ts: new Date().toISOString(), payload }));
  }

  private startChild(conn: Conn) {
    if (conn.child) return;
    const s = this.opts.spawn ?? defaultSpawn();
    const child = spawn(s.cmd, s.args, { cwd: this.opts.workspace, env: engineEnv(), stdio: ["pipe", "pipe", "pipe"] }) as ChildProcessWithoutNullStreams;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      let msgs: unknown[];
      try { msgs = conn.childOut.push(d); } catch { return; }
      for (const sdkMsg of msgs) this.onSdkMessage(conn, sdkMsg as Record<string, unknown>);
    });
    child.on("exit", () => {
      if (conn.currentRunId) {
        this.emit(conn, "run_failed", { runId: conn.currentRunId, error: { code: "engine_exit", message: "engine exited" } }, conn.currentRunId);
        conn.currentRunId = null;
      }
    });
    child.on("error", (e) => this.emit(conn, "error", { code: "engine_spawn_failed", message: String(e), fatal: true }));
    conn.child = child;
  }

  private onSdkMessage(conn: Conn, sdkMsg: Record<string, unknown>) {
    const runId = conn.currentRunId ?? `run_${conn.runs}`;
    for (const ev of conn.mapper.map(sdkMsg, runId)) {
      this.emit(conn, ev.event, ev.payload, ev.runId);
      if (ev.event === "run_completed" || ev.event === "run_failed") conn.currentRunId = null;
    }
  }

  private writeChild(conn: Conn, obj: unknown) {
    conn.child?.stdin.write(encodeLine(obj));
  }

  private onCmd(conn: Conn, cmd: NativeCmd) {
    if (!cmd || cmd.type !== "cmd") return;
    if (!KNOWN.has(cmd.cmd)) return this.nack(conn, cmd.cmdId, "unknown_cmd", String(cmd.cmd));
    this.ack(conn, cmd.cmdId);
    switch (cmd.cmd) {
      case "start_session":
        this.startChild(conn);
        // session_started is emitted from the engine's system/init message via the mapper.
        return;
      case "resume_session":
        this.startChild(conn);
        this.emit(conn, "session_resumed", {
          sessionId: process.env.SKARMY_SESSION_ID ?? "session",
          capabilities: this.caps,
          fromCheckpointId: (cmd.payload.checkpoint as { checkpointId?: string })?.checkpointId ?? null,
          lastRunId: `run_${conn.runs}`,
        });
        return;
      case "user_message":
      case "steer":
      case "queue": {
        if (!conn.child) this.startChild(conn);
        const runId = `run_${++conn.runs}`;
        conn.currentRunId = runId;
        this.emit(conn, "run_started", { runId, trigger: (cmd.payload.mode ?? cmd.cmd) === "queue" ? "queue" : "user" }, runId);
        this.writeChild(conn, { type: "user", message: { role: "user", content: [{ type: "text", text: String(cmd.payload.text ?? "") }] } });
        return;
      }
      case "interrupt": {
        const runId = conn.currentRunId ?? `run_${conn.runs}`;
        this.emit(conn, "run_interrupting", { runId }, runId);
        // Best-effort: ask the engine to stop, then surface interrupted.
        this.writeChild(conn, { type: "control_request", request_id: cmd.cmdId, request: { subtype: "interrupt" } });
        this.emit(conn, "run_interrupted", { runId }, runId);
        conn.currentRunId = null;
        const then = cmd.payload.then as { text?: string; mode?: string } | undefined;
        if (then?.text) {
          const next = `run_${++conn.runs}`;
          conn.currentRunId = next;
          this.emit(conn, "run_started", { runId: next, trigger: "user" }, next);
          this.writeChild(conn, { type: "user", message: { role: "user", content: [{ type: "text", text: then.text }] } });
        }
        return;
      }
      case "permission_response":
        // Reply to the engine's stdio permission prompt (can_use_tool control_response).
        this.writeChild(conn, {
          type: "control_response",
          response: {
            subtype: "success",
            request_id: String(cmd.payload.permissionId ?? cmd.cmdId),
            response: String(cmd.payload.decision).startsWith("allow")
              ? { behavior: "allow" }
              : { behavior: "deny", message: "denied by user", interrupt: cmd.payload.decision === "interrupt" },
          },
        });
        this.emit(conn, "permission_resolved", { permissionId: cmd.payload.permissionId, decision: cmd.payload.decision }, conn.currentRunId ?? undefined);
        return;
      case "checkpoint":
        conn.checkpoints += 1;
        this.emit(conn, "checkpoint_created", {
          checkpointId: `ckpt_${conn.checkpoints}`,
          checkpointVersion: this.caps.checkpointVersion,
          lastRunId: conn.currentRunId ?? `run_${conn.runs}`,
          checksum: "engine-managed",
        });
        return;
      case "health":
        this.emit(conn, "health", { capabilities: this.caps, uptimeSec: 0, activeRunId: conn.currentRunId ?? undefined });
        return;
      case "shutdown":
        if (cmd.payload.checkpoint) {
          conn.checkpoints += 1;
          this.emit(conn, "checkpoint_created", { checkpointId: `ckpt_${conn.checkpoints}`, checkpointVersion: this.caps.checkpointVersion, lastRunId: `run_${conn.runs}`, checksum: "engine-managed" });
        }
        conn.child?.stdin.end();
        conn.child?.kill("SIGTERM");
        conn.socket.end();
        return;
    }
  }
}
