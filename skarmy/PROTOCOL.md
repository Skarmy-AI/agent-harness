# PROTOCOL.md — Agent harness socket contract

**Status:** v1 · **Audience:** Vibe product/cloud team (adapter authors) · **Source of truth:** `skarmy/protocol/wire.ts`

This is the **adapter ⇄ harness** contract (boundaries.md §2.1–§2.4, §2.11). The
product adapter is the only component that speaks it. Everything here is derived
from `skarmy/protocol/wire.ts` and exercised by the fixtures in
`skarmy/fixtures/data/*.json` and the integration tests in
`skarmy/__tests__/socketServer.test.ts`.

`protocolVersion` = **`1`**.

---

## 1. Transport & framing

- **Link:** a local **unix socket** (not a network port). Production entrypoint:
  ```
  skarmy-agent server --workspace /workspace/project \
                      --session-dir /var/lib/skarmy/session \
                      --socket /run/skarmy/agent.sock
  ```
- **Framing:** **newline-delimited JSON (NDJSON)** — exactly one JSON object per
  line, UTF-8, `\n`-terminated. A single duplex stream multiplexes all traffic.
- **Three envelope kinds:**
  | `kind` | direction | purpose |
  |---|---|---|
  | `command` | adapter → harness | a request; carries a correlation `id` |
  | `response` | harness → adapter | correlated reply to a `command` `id` |
  | `event` | harness → adapter | asynchronous, unsolicited |

Decode incrementally — a TCP/socket read may split or coalesce lines
(`NdjsonDecoder` in `wire.ts` is a reference implementation).

### Envelope shapes

```jsonc
// command (adapter → harness)
{ "kind": "command", "id": "c1", "payload": { "command": "user_message", "text": "hi" } }

// response (harness → adapter)
{ "kind": "response", "id": "c1", "ok": true, "result": { /* optional */ } }
{ "kind": "response", "id": "c1", "ok": false, "error": "no active session" }

// event (harness → adapter)
{ "kind": "event", "event": { "type": "run_started", "sessionId": "s1", "runId": "run_1",
                              "sourceEventId": "run_1:start", "createdAt": "..." } }
```

Every **command** gets exactly one **response** (correlated by `id`). Events are
independent of responses and may arrive before, between, or after them.

---

## 2. Commands (adapter → harness) — §2.2

| `command` | fields | response `result` | notes |
|---|---|---|---|
| `start_session` | `sessionId`, `workspaceDir`, `sessionDir`, `modelAlias` | `{ sessionId }` | also emits `session_started` event |
| `resume_session` | `sessionId`, `checkpointId?`, `lastEventSeq?` | `{ sessionId }` | also emits `session_resumed` event |
| `user_message` | `text`, `attachments?`, `uuid?` | — | starts a run |
| `steer` | `text` | — | applied at the **next turn/tool-call boundary** (see §6) |
| `queue` | `text` | — | durable FIFO; starts after current run terminates |
| `interrupt` | — | — | not done until `run_interrupting` → `run_interrupted` |
| `permission_response` | `permissionId`, `decision`, `updatedInput?` | — | `decision` ∈ §2.11 set below |
| `checkpoint` | — | `CheckpointDescriptor` | also emits `checkpoint_created` |
| `health` | — | `{ healthy, capabilities }` | capabilities = §3 / `CAPABILITIES.md` |
| `shutdown` | — | — | graceful stop |

**Permission decisions** (`permission_response.decision`):
`allow_once` · `allow_for_run` · `deny` · `interrupt` · `timeout`.
`interrupt` denies the tool **and** interrupts the run; `timeout` is treated as
`deny` (see `mapPermissionDecision`).

---

## 3. Events (harness → adapter) — §2.3 / §2.4

Every event carries: `type`, `sessionId`, `sourceEventId` (stable, dedup-friendly),
`createdAt` (ISO-8601), and `runId` where applicable. The product side assigns the
durable sequence/generation — the harness only guarantees a stable `sourceEventId`.

| `type` | key fields |
|---|---|
| `session_started` | `capabilities`, `harnessVersion`, `harnessCommitSha`, `protocolVersion` |
| `session_resumed` | `fromCheckpointId?`, `lastEventSeq?` |
| `run_started` / `run_completed` | `runId` |
| `run_failed` | `runId`, `error` |
| `run_interrupting` / `run_interrupted` | `runId` |
| `assistant_message_started` | `runId`, `messageId` |
| `assistant_text_delta` | `runId`, `messageId`, `deltaIndex`, `utf8ByteOffset`, `text` |
| `assistant_message_completed` | `runId`, `messageId`, `text` |
| `reasoning_status` | `runId`, `active` |
| `tool_call_started` | `runId`, `toolCallId`, `toolName` |
| `tool_call_completed` | `runId`, `toolCallId`, `toolName`, `input` |
| `tool_result` | `runId`, `toolCallId`, `content[]` |
| `tool_failed` | `runId`, `toolCallId`, `error` |
| `permission_requested` | `runId`, `permissionId`, `toolCallId?`, `toolName`, `summary`, `risk`, `scope` |
| `permission_resolved` | `runId`, `permissionId`, `decision` |
| `workspace_changed` | `runId?`, `paths[]` |
| `checkpoint_created` | `checkpointId`, `metadata` (see `CHECKPOINTS.md`) |
| `usage_reported` | `runId?`, `usage` (**diagnostic only** — §2.10) |
| `error` | `runId?`, `message` |

### 3.1 Streaming deltas (§2.4)

`assistant_text_delta` carries enough to detect gaps/dupes:

```jsonc
{ "type": "assistant_text_delta", "runId": "run_1", "messageId": "msg_run_1",
  "deltaIndex": 0, "utf8ByteOffset": 0, "text": "Hello", "sessionId": "s1",
  "sourceEventId": "run_1:delta:msg_run_1:0", "createdAt": "..." }
```

- `deltaIndex` — monotonic per message; for ordering + dup detection.
- `utf8ByteOffset` — byte (not JS char) offset, for reconstruction validation.
- The **durable record is `assistant_message_completed`**, not the deltas (§2.4).

### 3.2 Tool lifecycle

One logical tool use emits `tool_call_started` → `tool_call_completed`, then
later `tool_result` **or** `tool_failed` (by error). All share one `toolCallId`.

### 3.3 Permissions survive reconnect (§2.11)

`permission_requested` / `permission_resolved` carry a stable `permissionId`. The
product keeps permission state in the canonical event stream; the harness only
needs to emit the request/resolve pair with consistent ids.

---

## 4. Worked example (normal turn)

See `skarmy/fixtures/data/normal.json` for the exact, machine-readable sequence.
Abbreviated:

```
→ {kind:command, id:c1, payload:{command:start_session, sessionId:s1, ...}}
← {kind:response, id:c1, ok:true}
← {kind:event, event:{type:session_started, capabilities:{...}, ...}}
→ {kind:command, id:c2, payload:{command:user_message, text:"do the thing"}}
← {kind:response, id:c2, ok:true}
← run_started → assistant_message_started → assistant_text_delta* →
  assistant_message_completed → usage_reported → run_completed
```

Fixtures provided (boundaries.md §3 P0.2): `normal`, `slow-stream`, `permission`,
`interrupt`, `queue`, `steer`, `tool-failure`, `crash-mid-message`,
`duplicate-events`, `checkpoint-resume`, plus `checkpoint.json`.

---

## 5. Model access (§2.6) — key-agnostic

The harness reads only `SKARMY_MODEL_*` and routes all model traffic to the
gateway with a bearer token. It never reads a provider key. See `CAPABILITIES.md`
and the gateway env contract:

```
SKARMY_MODEL_GATEWAY_URL   SKARMY_MODEL_GATEWAY_TOKEN   SKARMY_MODEL_ALIAS
SKARMY_MODEL_PROTOCOL      SKARMY_SESSION_ID            SKARMY_RUN_ID
```

Implemented in `src/services/api/client.ts` (Skarmy gateway branch) + the
provider-neutral `GatewayModelRuntime` (`skarmy/gateway-client/`).

---

## 6. Confirmed answers to the open boundary questions (boundaries.md §5)

1. **Adapter ownership** — agreed: **product builds the adapter**. The harness
   exposes only this socket command/event protocol.
2. **Socket framing** — **NDJSON**, one duplex stream multiplexing
   command/response/event. Not length-prefixed.
3. **Gateway wire protocol** — **yes**, the harness points its client at
   `SKARMY_MODEL_GATEWAY_URL` with bearer `SKARMY_MODEL_GATEWAY_TOKEN`, streaming
   + prompt-caching preserved (base-URL override landed in `client.ts`).
4. **Checkpoint cadence** — harness checkpoints **on the `checkpoint` command**
   (you drive cadence + before pause/shutdown). It does not self-checkpoint.
5. **Capability metadata transport** — on the `session_started` event **and** in
   the `health` response (`result.capabilities`); also static per harness version.
6. **`workspace_changed` granularity** — **per-file change list per turn**
   (`paths[]`). Use it for commit cadence + the file-tree UI.

**Bonus (§2.2):** true mid-turn `steer` is **not** currently guaranteed — the
harness applies steer at the next turn/tool-call boundary (matches the current
SDK). If/when real mid-turn injection lands we will flag it; do not depend on it.

---

## 7. Versioning (§2.12)

Pin `harnessCommitSha`, `adapterCommitSha`, `templateVersion`, `protocolVersion`,
`checkpointVersion` per deployment. A bump to the command/event vocabulary or
framing bumps `protocolVersion`. Never ship a template from a moving branch.
