# Skarmy Agent — Security Posture (`SECURITY.md`)

The harness runs inside an **untrusted sandbox** (it executes model-generated code). The product's edge is the trust boundary. This document states the harness-side assumptions so they line up with the product's (`../skarmyvibe/docs/superpowers/specs/2026-06-19-live-agent-architecture-design.md` §11).

## What the harness never has

- **No end-user auth.** The harness never sees Clerk tokens, user identity beyond opaque `SKARMY_SESSION_ID`/`SKARMY_RUN_ID`, or org identity.
- **No provider credentials.** The only model access is the gateway: `SKARMY_MODEL_GATEWAY_URL` + bearer `SKARMY_MODEL_GATEWAY_TOKEN`. No `ANTHROPIC_API_KEY` for the real provider, no Bedrock/Vertex creds, ever, in the sandbox. The gateway token is run-scoped and short-TTL; the gateway — not the sandbox — is the billing/usage authority. `usage_reported` events are diagnostic only.
- **No publisher credential.** The harness edits files under `workspace` and reports changes (`workspace_changed`); it never creates checkpoint commits, never pushes, and never receives a credential that can write `main`. The product's git proxy + trusted publisher own all git writes.

## Filesystem isolation

| path | owner | writable by generated code? |
|---|---|---|
| `/workspace/project` | customer code | yes |
| `/opt/skarmy/harness` | harness install | **no** |
| `/opt/skarmy/adapter` | adapter install | **no** |
| `/var/lib/skarmy/session` | harness session/checkpoint state | **no** |
| `/run/skarmy/agent.sock` | the protocol socket | **no** |

The harness MUST NOT assume its own repo is the workspace, and MUST run the engine with `cwd = workspace` so generated code cannot reach the install tree. The adapter owns the dev-server process; the harness only edits files and reports.

## Egress

All model traffic egresses to the gateway only. Auxiliary first-party endpoints baked into the Claude Code engine (telemetry, feedback, Files API, OAuth/login, GrowthBook) are **disabled or expected to no-op** in the sandbox — they are not reachable and not required for inference. Network egress is further constrained outside the box by E2B network policy (Phase 3).

## Versioning

Every production deployment pins `harnessCommitSha`, `adapterCommitSha`, `templateVersion`, `protocolVersion`, `checkpointVersion`. Never ship a template built from a moving branch. Compatibility across harness/checkpoint versions is explicit (`resume_session` rejects on mismatch; product falls back per `CHECKPOINTS.md`).
