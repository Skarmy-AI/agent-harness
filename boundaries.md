# Vibe ⇄ Agent Harness — Product-Side Handoff (`passitoff.md`)

**From:** Vibe product/cloud team
**To:** Agent harness team
**Date:** 2026-06-19
**Companion docs:** the harness-side engineering handoff you wrote (your repo), and our full architecture spec: `docs/superpowers/specs/2026-06-19-live-agent-architecture-design.md` (esp. §20 Harness integration contract).

This document states **what the product/cloud side is building**, **the exact boundary** between us, and **what we need from your harness — and in what order** — so we can build to a stable contract and integrate cleanly.

---

## 0. TL;DR

```
Browser ─WSS─► Skarmy edge (broker · gateway · preview proxy · git proxy)
                    └─ server-side, fenced, token-injected ─► In-sandbox ADAPTER
                                                                  └─ unix socket ─► YOUR HARNESS
                                                                                       └─ HTTPS ─► Skarmy inference gateway ─► provider
```

- **You own the harness:** the agent loop, tools, model interaction, checkpoints, and a **headless server + command/event protocol over a unix socket**, plus a **fake harness + fixtures**.
- **We own everything around it:** auth, the edge (broker/gateway/preview-proxy/git-proxy), the normalized canonical event log, persistence (GitHub repos + R2 + Postgres), E2B lifecycle, billing/wallet, org isolation, the browser UI, and **the in-sandbox adapter** that translates your protocol to our normalized one.
- **The adapter is the only product component that knows harness specifics.** We build it strictly against your `PROTOCOL.md` + fake harness. Nothing else of ours imports harness internals.
- **You never receive:** end-user auth, provider credentials, the GitHub publisher credential, or the right to publish to `main`. The gateway — not the sandbox — is the billing/usage authority.

---

## 1. What the product side owns (our scope)

We are building all of this; **none of it requires your real harness to start** (we build against your fake harness / a local protocol stub):

| Area | What we build | Status |
|---|---|---|
| **Auth & tenancy** | Clerk org auth; short-TTL `sessionToken` (WS-subprotocol only); org-isolation invariant `token.orgId == Session.orgId == Project.orgId` enforced on every edge entry point | designed |
| **Edge: broker** | WSS relay to the browser; durable per-session sequencing + **generation fencing**; command/event idempotency; driver lease + takeover; 3-tier reconnect replay; idle→pause | core landed (Phase 2a) |
| **Edge: inference gateway** | Provider-agnostic seam, **Anthropic-compatible** first; validates session/run/user/balance; enforces allowed models + **fail-closed** spend caps + budget termination; injects provider creds server-side; **authoritative** usage metering | authorizer landed; metering next |
| **Edge: preview proxy** | Authenticated reverse proxy to the sandbox dev server (Clerk authz + signed URL + E2B traffic-token injection + **HMR WS upgrade**) | designed (Phase 2b) |
| **Edge: git proxy** | Brokers all sandbox git over a short-lived token; rejects pushes to `main`/other branches (enforces explicit Publish server-side) | designed (Phase 2b) |
| **In-sandbox adapter** | Translates your command/event protocol ⇄ our normalized `EventKind`; owns the dev-server process; talks to your harness over the unix socket | designed — **built against your `PROTOCOL.md` + fake harness** |
| **Canonical event log** | Append-only `Event` log is the source of truth; `Message`/`Fragment` are compacted read-models | schema landed |
| **Persistence** | Private GitHub repo per project (Skarmy-AI org, GitHub App) with per-session branches + explicit Publish; Postgres = session state; R2 = transcripts + artifacts + **your checkpoints** | designed (Phase 2b) |
| **E2B lifecycle** | Persistent per-project sandbox; pause/resume (warm cache); admission control; cold-rebuild from git + your checkpoint | designed |
| **Billing** | Two meters (compute + gateway-authoritative tokens) → existing wallet; $3 signup credit; spend caps | designed (Phase 2c) |
| **Browser UI** | Live streaming session view, preview iframe, driver/observer | designed |

Full detail per area is in the spec; the implementation plans live in `docs/superpowers/plans/`.

---

## 2. The contract we are coding against (what we need the harness to be)

This is the interface our **adapter** is being written against. It mirrors §20 of our spec and your own handoff. If any of this diverges from what you plan to ship, tell us **before** we finalize the adapter.

### 2.1 Runtime & transport
- Headless production entrypoint, no TTY:
  `skarmy-agent server --workspace /workspace/project --session-dir /var/lib/skarmy/session --socket /run/skarmy/agent.sock`
- The **adapter ↔ harness link is the local unix socket** (not a network port). Please specify the **framing** (we assume newline-delimited JSON / NDJSON, request/response + async events — confirm).

### 2.2 Command interface (adapter → harness)
`start_session`, `resume_session`, `user_message`, `steer`, `queue`, `interrupt`, `permission_response`, `checkpoint`, `health`, `shutdown`, with the semantics from your handoff. Two we want explicitly pinned:
- **`steer`** — our UX assumes steer is applied at the **next turn/tool-call boundary** (this matches the current Claude Agent SDK; true mid-turn injection is an open SDK feature). If your harness can do **real mid-turn** steering, flag it — it's a bonus we'd light up, not something we depend on.
- **`interrupt`** — not considered done until the harness **acknowledges** it (`run_interrupting` → `run_interrupted`).

### 2.3 Event stream (harness → adapter)
Structured events (not parsed terminal text): `session_started/resumed`, `run_started/completed/failed/interrupting/interrupted`, `assistant_message_started/assistant_text_delta/assistant_message_completed`, `reasoning_status`, `tool_call_started/completed`, `tool_result`, `tool_failed`, `permission_requested/resolved`, `workspace_changed`, `checkpoint_created`, `usage_reported`, `error`. Every object carries a **stable id** where possible (`sessionId`, `runId`, `messageId`, `toolCallId`, `permissionId`, `checkpointId`, `sourceEventId`).

### 2.4 Streaming / deltas
Assistant text deltas must carry enough to detect gaps/dupes:
`{ "messageId": "...", "deltaIndex": 42, "utf8ByteOffset": 1837, "text": "..." }`
plus a consolidated **completed-message** event. We treat the completed message (not the deltas) as the durable record.

### 2.5 Checkpoints & resume
- Versioned, exportable resumable state. Metadata we will store (in R2):
  `{ sessionId, harnessVersion, harnessCommitSha, checkpointVersion, lastRunId, lastEventSeq, workspaceCommitSha, createdAt, checksum }`.
- We drive cold-recovery in this order: **compatible harness checkpoint → canonical Event transcript + git workspace → fresh session seeded from summarized prior context.** We do **not** treat E2B snapshots as durable.
- We need `resume_session` to load a checkpoint and the harness to declare **compatibility** (reject/falls-back on `checkpointVersion`/`harnessVersion` mismatch).

### 2.6 Model access (no provider keys in the sandbox)
The harness must be **key-agnostic**. It receives:
`SKARMY_MODEL_GATEWAY_URL`, `SKARMY_MODEL_GATEWAY_TOKEN`, `SKARMY_MODEL_ALIAS`, `SKARMY_MODEL_PROTOCOL`, `SKARMY_SESSION_ID`, `SKARMY_RUN_ID`.
All model traffic goes to our gateway. **First implementation: the gateway speaks an Anthropic-compatible wire protocol** — so the harness should be able to point its Anthropic client at `SKARMY_MODEL_GATEWAY_URL` with a bearer `SKARMY_MODEL_GATEWAY_TOKEN`, including **streaming and prompt-caching** semantics. No Anthropic/OpenAI/Bedrock/etc. credential will ever be present in the sandbox.

### 2.7 Capabilities & graceful degradation
Expose model capability metadata (streaming, tool use, parallel tool use, reasoning mode, prompt caching, image/document support, context window, max output, continuation). We degrade gracefully (no parallel tools → serial; no caching → ignore hints; no streamed reasoning → status only; smaller context → earlier compaction) and **never key UI behavior on model family names**.

### 2.8 Filesystem & isolation
- Customer code lives at `/workspace/project`. Harness/adapter runtime live separately: `/opt/skarmy/harness`, `/opt/skarmy/adapter`, `/var/lib/skarmy/session`, `/run/skarmy`.
- **Generated project code must not be able to modify the harness/adapter install.** The harness must not assume its own repo is the workspace.

### 2.9 Git responsibilities
- **Harness:** edits project files, reports changed files, may produce a turn summary.
- **Adapter / workspace controller (us):** creates checkpoint commits, pushes session branches, records SHAs.
- **Trusted publisher (us):** publishes approved changes to `main` / protected-branch ops. **The harness never receives the publisher credential** and never pushes to `main`.

### 2.10 Usage / billing authority
Harness usage events are **diagnostic only**. **Authoritative model usage = our gateway; authoritative compute = our control plane + E2B lifecycle.** We will never debit the wallet from a sandbox-reported cost.

### 2.11 Permissions
Permission request carries `{ permissionId, toolCallId, toolName, operation summary, risk level, requested scope }`; responses are `allow_once | allow_for_run | deny | interrupt | timeout`. **Permission state must survive browser reconnects** (we keep it in the canonical event stream — you just need the request/resolve events + ids).

### 2.12 Versioning & compatibility
Every production deployment pins `harnessCommitSha`, `adapterCommitSha`, `templateVersion`, `protocolVersion`, `checkpointVersion`. **Don't ship a template from a moving branch.** Compatibility across harness/checkpoint versions must be explicit (we fall back down §2.5 on mismatch).

---

## 3. What we need from you — prioritized

**P0 — unblocks our product build right now (most important):**
1. **`PROTOCOL.md`** — the exact socket framing + command request/response + event schemas (the §2.2–2.4 surface), with field types and examples.
2. **The fake harness + fixtures** — `fake-harness` with the scenarios from your handoff (`normal`, `slow-stream`, `permission`, `interrupt`, `queue`, `steer`, `tool-failure`, `crash-mid-message`, `duplicate-events`, `checkpoint-resume`) + example command/event/checkpoint fixtures. **This is the single thing that lets us build the adapter and our integration tests with real fidelity instead of a stub.**
3. **`CHECKPOINTS.md`** and **`CAPABILITIES.md`** — the §2.5 metadata/format and the §2.7 capability schema.

**P1 — needed for the integration milestone:**
4. The **real harness**, installable into our E2B template via a deterministic build (`pnpm install --frozen-lockfile && pnpm build`), pinned by commit, with `pnpm start:headless` / the `skarmy-agent server` entrypoint and `pnpm smoke` (container smoke test).
5. **`SECURITY.md`** — your assumptions about the untrusted-sandbox posture so they line up with ours (§2.6, §2.8).

**P2 — hardening / later phases:**
6. Real mid-turn steering, if/when the SDK supports it (§2.2).
7. Additional provider support behind the gateway (we ship Anthropic-compatible first).

We will give you back: a **stub adapter + a harness-protocol conformance test suite** derived from your `PROTOCOL.md`, so you can validate your real harness against our expectations before integration.

---

## 4. The integration milestone (our shared gate)

Per your handoff, before any UI polish / collaboration / billing / provider expansion, we jointly prove this end-to-end path:

> real harness in E2B → adapter ↔ broker → `user_message` starts a run → assistant text streams → one tool call executes → one file changes → run completes → checkpoint exported → process restarted → session resumes.

We will have the broker/adapter/gateway ready to meet it as soon as P0 + P1 land.

---

## 5. Open boundary questions to confirm with you

1. **Adapter ownership** — we propose **product builds the adapter** (it must speak our normalized protocol up to the broker). You expose only the documented command/event protocol over the socket. OK? (Your handoff lists `/opt/skarmy/adapter` but doesn't say who authors it.)
2. **Socket framing** — NDJSON over the unix socket? Length-prefixed? One stream multiplexing commands + events, or separate channels?
3. **Gateway wire protocol** — confirm the harness can target an **Anthropic-compatible** base URL + bearer token with streaming + prompt-caching passthrough (`SKARMY_MODEL_*`). If your client hard-codes the real Anthropic endpoint, we need a base-URL override hook.
4. **Checkpoint cadence** — does the harness self-checkpoint, or only on our `checkpoint` command? We plan to call `checkpoint` on a cadence + before pause/shutdown.
5. **Capability metadata transport** — is it a field on `session_started`, a response to a `health`/`capabilities` command, or static per harness version?
6. **`workspace_changed` granularity** — per-file change list per turn? We use it to drive commit cadence and the file-tree UI.

---

## 6. Current product-side status (for context)

On branch `feat/live-agent-phase2a`, building the harness-independent foundations now (TDD, against in-memory fakes / local protocol stub):
- ✅ Prisma schema (Session/Event/UsageEvent/QueuedMessage/PartialSnapshot/ProcessedCommand; additive, legacy path untouched)
- ✅ Normalized protocol + `EventKind` types (the shape your events map into)
- ✅ Broker core: fence-gated sequencing, command/event idempotency, validated append, 3-tier replay
- ✅ Gateway authorizer: org-isolation + fail-closed spend caps
- 🔄 Gateway metering, feature flag, org-isolation test suite (in progress)
- ⏳ Persistence, preview proxy, billing cutover, and **the adapter** — next, and the adapter is gated on your P0.

Design spec and plans are committed under `docs/superpowers/`.

---

## 7. One-line summary of the boundary

> **You** ship a versioned, headless, key-agnostic agent runtime with a documented socket command/event protocol, checkpoints, capability metadata, and a fake harness. **We** ship everything else — auth, the edge, normalized events, persistence, E2B lifecycle, preview, billing, org isolation, and the adapter that speaks to you. The boundary is the socket protocol + the checkpoint format + the gateway wire protocol, and it must stay narrow, documented, versioned, and testable.