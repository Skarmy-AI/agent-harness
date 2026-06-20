# Skarmy Agent — Socket Protocol (`PROTOCOL.md`)

**Status:** P0 deliverable for the Vibe ⇄ harness integration (see `../skarmyvibe/passitoff.md`).
**protocolVersion:** `1`
**Transport:** newline-delimited JSON (**NDJSON**) over a **unix domain socket**.

This document is the contract between **the harness** (this repo, the agent runtime) and **the in-sandbox adapter** (built by the Vibe product team). The adapter is the *only* product component that imports anything harness-specific; it translates this protocol into Vibe's normalized canonical event log. Everything in here is what the adapter codes against.

---

## 0. Boundary in one diagram

```
 Vibe edge (broker)  ──server-side, fenced──►  ADAPTER (product)
                                                  │  unix socket /run/skarmy/agent.sock
                                                  │  NDJSON: commands ▲  events ▼
                                                  ▼
                                               HARNESS  (this repo)
                                                  └─ HTTPS ─► Skarmy inference gateway ─► provider
```

- **Adapter → harness:** *commands* (§3). Request/ack/response, correlated by `cmdId`.
- **Harness → adapter:** *events* (§4). An append-only async stream of the agent's activity.
- One socket, **one duplex NDJSON stream**, both directions multiplexed. Each line is one complete JSON object terminated by a single `\n`. No line ever contains a raw newline inside it (all payload newlines are JSON-escaped).

---

## 1. Framing

- Each message is a single JSON object on one line, UTF-8, terminated by `\n`.
- A reader MUST buffer bytes until it sees `\n`, parse the line as JSON, and continue. Empty lines (`\n\n`) are ignored (keepalive-safe).
- Max line length the harness will emit: **1 MiB**. The adapter SHOULD enforce the same cap on inbound lines and treat an over-cap line as a protocol error (close + reconnect).
- Every message has a string `type`. Unknown `type` values MUST be ignored by both sides (forward-compatibility), except the adapter SHOULD log them.

```jsonc
// a command (adapter → harness)
{"type":"cmd","cmd":"user_message","cmdId":"c7:42","payload":{ "text":"build a todo app", "mode":"steer" }}
// an ack (harness → adapter)
{"type":"ack","cmdId":"c7:42"}
// an event (harness → adapter)
{"type":"event","event":"run_started","seq":12,"runId":"run_3","ts":"2026-06-20T00:00:01.001Z","payload":{}}
```

### 1.1 Envelopes

| Direction | `type` | Fields |
|---|---|---|
| adapter→harness | `cmd` | `cmd` (string, §3), `cmdId` (string), `payload` (object) |
| harness→adapter | `ack` | `cmdId` — the command was received & accepted for processing (NOT completed) |
| harness→adapter | `nack` | `cmdId`, `error` `{code,message}` — command rejected (bad shape / wrong state) |
| harness→adapter | `event` | `event` (string, §4), `seq` (int), `runId?` (string), `ts` (RFC3339), `payload` (object) |

- **`cmdId`** is opaque to the harness; the adapter mints it and uses it only to match `ack`/`nack` and command-scoped events. It is NOT the broker's `seq`.
- **`seq`** is a **per-connection monotonic counter the harness assigns to every event** it emits, starting at `1`, increasing by exactly 1, never reused within a session process lifetime. It exists so the adapter can detect a dropped/duplicated event on the socket *before* normalization. It is **distinct from** the broker's durable sequence (the adapter allocates that). On `resume_session`, the harness MAY restart `seq` at `1`; the adapter treats a `session_resumed` event as a seq-domain reset.
- **`ts`** is the harness's wall-clock at emit; diagnostic only (the canonical clock is the broker).

---

## 2. Lifecycle

```
        start_session ─────────────►  session_started ──► (idle, awaiting input)
   resume_session(checkpoint) ─────►  session_resumed  ──► (idle)
                                                  │
   user_message / queue ──────────────────────────┤
                                                  ▼
                              run_started ──► … run events … ──► run_completed | run_failed
                                                  │
   interrupt ────► run_interrupting ──► run_interrupted ─┘
                                                  │
   checkpoint ───► checkpoint_created             │
   shutdown ─────► (drain, final checkpoint_created, socket closes)
```

- The harness process owns **one session** at a time (one workspace). Multiple runs happen sequentially within it.
- Exactly one run is active at a time. `user_message` while a run is active is governed by `mode` (§3.3).

---

## 3. Commands (adapter → harness)

All commands share the `cmd` envelope (§1.1). The harness MUST emit an `ack` (or `nack`) for every command before any event caused by it. Commands are **idempotent by `cmdId`** within a process: a repeated `cmdId` is acked but not re-executed (the broker also dedupes upstream, this is defense-in-depth).

| `cmd` | payload | semantics |
|---|---|---|
| `start_session` | `{ workspace, model, capabilitiesAck? }` | Begin a fresh session rooted at `workspace`. Emits `session_started`. |
| `resume_session` | `{ checkpoint: CheckpointRef, workspace }` | Restore from a harness checkpoint (see `CHECKPOINTS.md`). Emits `session_resumed` or, on incompatibility, `error{code:"checkpoint_incompatible"}` then a fresh `session_started` if `workspace` is usable. |
| `user_message` | `{ text, mode }` | Deliver a user turn. `mode` ∈ `steer` \| `queue` (§3.3). |
| `steer` | `{ text }` | Sugar for `user_message` with `mode:"steer"`. |
| `queue` | `{ text }` | Sugar for `user_message` with `mode:"queue"`. |
| `interrupt` | `{ then? : { text, mode } }` | Cancel the active run. Emits `run_interrupting` → `run_interrupted`. If `then` is present, the harness delivers it as a `user_message` *after* `run_interrupted`. |
| `permission_response` | `{ permissionId, decision }` | Answer an outstanding `permission_requested`. `decision` ∈ `allow_once` \| `allow_for_run` \| `deny` \| `interrupt`. |
| `checkpoint` | `{ reason? }` | Force a checkpoint now. Emits `checkpoint_created`. |
| `health` | `{}` | Liveness + capability probe. Replies via `ack` with a `health` event carrying `CAPABILITIES`. |
| `shutdown` | `{ checkpoint? : boolean }` | Drain the active run (or interrupt it), optionally checkpoint, then close. |

### 3.1 `start_session` payload

```jsonc
{
  "workspace": "/workspace/project",   // customer code root; NOT the harness install
  "model": "skarmy-default",           // SKARMY_MODEL_ALIAS; harness maps to a concrete model
  "capabilitiesAck": true              // adapter acknowledges it read session_started.capabilities
}
```

### 3.2 `resume_session` payload

```jsonc
{ "workspace": "/workspace/project", "checkpoint": { "checkpointId": "ckpt_8", "checkpointVersion": 1, "harnessVersion": "0.1.0" } }
```

### 3.3 `mode` — steer vs queue

- **`steer`** — apply the message to the **current** run at the next turn / tool-call boundary (it influences the in-flight task). If no run is active, it starts one.
- **`queue`** — enqueue the message to run **after** the current run completes. If no run is active, it starts one immediately.
- The harness applies steer at the next safe boundary (this matches the current Claude Agent SDK; true mid-turn injection is not guaranteed — see `CAPABILITIES.md.midTurnSteer`).

### 3.4 Acks and ordering

- `ack` MUST precede any event the command produces.
- `interrupt` is **not complete** until `run_interrupted` is emitted (the `ack` only confirms receipt).
- `permission_response` with `decision:"interrupt"` is equivalent to answering `deny` and then `interrupt` on the active run.

---

## 4. Events (harness → adapter)

Every event is the `event` envelope (§1.1) with a stable `event` name and a `payload`. Events carry stable ids wherever possible: `runId`, `messageId`, `toolCallId`, `permissionId`, `checkpointId`. The adapter normalizes these to Vibe `EventKind` rows; the mapping is **informative** here and authoritative in the adapter (`src/edge/adapter`).

### 4.1 Event catalog

| `event` | payload | maps to `EventKind` |
|---|---|---|
| `session_started` | `{ sessionId, capabilities: Capabilities, model, tools: string[] }` | `LIFECYCLE` (reason `running`) |
| `session_resumed` | `{ sessionId, capabilities, fromCheckpointId, lastRunId? }` | `LIFECYCLE` (reason `resuming`→`running`) |
| `run_started` | `{ runId, trigger: "user"|"queue"|"resume" }` | `RUN_STARTED` |
| `run_completed` | `{ runId, stopReason, summary?: string }` | `RUN_ENDED` |
| `run_failed` | `{ runId, error: ErrorInfo }` | `RUN_ENDED` (payload `error`) + `ERROR` |
| `run_interrupting` | `{ runId }` | `LIFECYCLE` (reason `running`, `interrupting:true`) |
| `run_interrupted` | `{ runId }` | `RUN_ENDED` (payload `interrupted:true`) |
| `assistant_message_started` | `{ messageId, runId }` | *(adapter opens a streaming message; no row yet)* |
| `assistant_text_delta` | `{ messageId, runId, deltaIndex, utf8ByteOffset, text }` | `PARTIAL` (and a `token` frame upstream) |
| `assistant_message_completed` | `{ messageId, runId, text }` | `ASSISTANT_TEXT` (durable, authoritative) |
| `reasoning_status` | `{ runId, status: "thinking"|"idle", messageId? }` | `THINKING` |
| `tool_call_started` | `{ toolCallId, runId, name, input }` | `TOOL_CALL` |
| `tool_call_completed` | `{ toolCallId, runId }` | *(adapter closes the call; result carried by next)* |
| `tool_result` | `{ toolCallId, runId, ok: true, result }` | `TOOL_RESULT` |
| `tool_failed` | `{ toolCallId, runId, ok: false, error: ErrorInfo }` | `TOOL_RESULT` (payload `ok:false`) |
| `permission_requested` | `{ permissionId, toolCallId, runId, toolName, operation, riskLevel, requestedScope }` | `PERMISSION_REQUEST` |
| `permission_resolved` | `{ permissionId, decision }` | `PERMISSION_RESPONSE` |
| `workspace_changed` | `{ runId, files: ChangedFile[] }` | `PREVIEW` *(drives commit cadence + file tree)* |
| `checkpoint_created` | `{ checkpointId, checkpointVersion, lastRunId, workspaceDigest?, checksum }` | *(adapter records; not a UI row)* |
| `usage_reported` | `{ runId, inputTokens, outputTokens, cacheReadTokens?, cacheCreationTokens?, costUSD? }` | *(diagnostic only — NOT billing; gateway is authoritative)* |
| `error` | `{ code, message, runId?, fatal?: boolean }` | `ERROR` |
| `health` | `{ capabilities: Capabilities, uptimeSec, activeRunId? }` | *(reply to `health` cmd)* |

### 4.2 Streaming deltas

`assistant_text_delta` carries exactly what the broker's `TokenFrame` needs:

```jsonc
{ "messageId":"m_4", "runId":"run_3", "deltaIndex":42, "utf8ByteOffset":1837, "text":"…next chunk…" }
```

- `deltaIndex` increments per message starting at 0; `utf8ByteOffset` is the byte offset of `text` within the accumulated message. The adapter uses these to detect gaps/dupes and to splice partial snapshots by char offset on reconnect.
- The **`assistant_message_completed`** event (not the deltas) is the durable record. Deltas MAY be dropped/coalesced upstream; the completed message is the source of truth.
- The same delta shape is used for **reasoning** streaming when `capabilities.streamedReasoning` is true; those arrive as `reasoning_status{status:"thinking"}` framing around `assistant_text_delta` with a `channel:"reasoning"` marker on the delta. If the harness cannot stream reasoning, it emits only `reasoning_status` (status-only) and the adapter degrades to a spinner.

### 4.3 Shared shapes

```ts
type ErrorInfo   = { code: string; message: string; retriable?: boolean };
type ChangedFile = { path: string; change: "added"|"modified"|"deleted" };
type CheckpointRef = { checkpointId: string; checkpointVersion: number; harnessVersion: string };
// Capabilities — see CAPABILITIES.md
```

---

## 5. Error & disconnect semantics

- A `nack` rejects one command; the session continues.
- An `error{fatal:true}` means the session process is going down; the adapter SHOULD checkpoint (if possible) and mark the session `ERROR`.
- If the socket closes unexpectedly, the adapter treats it as a crash: the last durable `assistant_message_completed`/`RUN_ENDED` is authoritative; any open streaming message is reconciled from the broker's `PartialSnapshot`.
- The harness MUST be crash-safe: on restart + `resume_session`, it re-emits `session_resumed` and continues; it MUST NOT replay already-acked user turns (the adapter/broker dedupe, but the harness should not double-run).

---

## 6. Security posture (summary; full text in `SECURITY.md`)

- The harness **never** receives end-user auth, provider credentials, the GitHub publisher credential, or the right to push to `main`.
- The only model access is via `SKARMY_MODEL_GATEWAY_URL` + bearer `SKARMY_MODEL_GATEWAY_TOKEN` (§ env, below). No provider key is ever present in the sandbox.
- Generated project code (under `workspace`) MUST NOT be able to modify the harness/adapter install (`/opt/skarmy/*`, `/var/lib/skarmy`, `/run/skarmy`).

### 6.1 Environment the harness receives

```
SKARMY_MODEL_GATEWAY_URL    # Anthropic-compatible base URL (→ ANTHROPIC_BASE_URL)
SKARMY_MODEL_GATEWAY_TOKEN  # bearer (→ ANTHROPIC_AUTH_TOKEN)
SKARMY_MODEL_ALIAS          # logical model name (→ resolved to a concrete model / ANTHROPIC_MODEL)
SKARMY_MODEL_PROTOCOL       # "anthropic" (first impl)
SKARMY_SESSION_ID           # echoed into events for cross-checking
SKARMY_RUN_ID               # current run correlation (rotated per run by the host)
```

The harness server sets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL` from these when it spawns the underlying Claude Code engine, and leaves all `CLAUDE_CODE_USE_*` provider-routing vars unset so inference flows first-party-style through the gateway. See `src/services/api/client.ts` (`getAnthropicClient` reads `ANTHROPIC_BASE_URL` natively; `configureApiKeyHeaders` sends `Authorization: Bearer`).

---

## 7. Conformance

A harness implementation conforms if, for each scenario in `skarmy-agent/fixtures/`, it emits the documented event sequence with correct ids and ordering, acks every command before its effects, and respects the lifecycle in §2. The **fake harness** (`skarmy-agent/src/fake.ts`) is the reference producer; the product's adapter conformance suite consumes these exact scenarios. The canonical scenario set:

`normal`, `slow-stream`, `permission`, `interrupt`, `queue`, `steer`, `tool-failure`, `crash-mid-message`, `duplicate-events`, `checkpoint-resume`.
