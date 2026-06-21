# `skarmy-agent` — headless Skarmy agent runtime (P0)

The harness-side P0 deliverable for the Vibe live-agent integration (see `../passitoff.md`, `../PROTOCOL.md`). A **headless, key-agnostic** agent runtime that speaks the socket command/event protocol over a unix domain socket and bridges to the Claude Code engine.

```
adapter ──unix socket (NDJSON)──► skarmy-agent ──spawn──► claude -p --output-format stream-json ──► Skarmy gateway ──► provider
```

## Run

```bash
# real engine (inside the E2B template)
skarmy-agent server \
  --workspace /workspace/project \
  --session-dir /var/lib/skarmy/session \
  --socket /run/skarmy/agent.sock

# deterministic fake (for the product's adapter conformance tests — no model/E2B needed)
skarmy-agent server --socket /run/skarmy/agent.sock --fake normal
```

Model access is **only** via the gateway env (`../PROTOCOL.md` §6.1): `SKARMY_MODEL_GATEWAY_URL`,
`SKARMY_MODEL_GATEWAY_TOKEN`, `SKARMY_MODEL_ALIAS`. The server maps these to the engine's
`ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL` and leaves all
`CLAUDE_CODE_USE_*` provider-routing vars unset. **No provider credential is ever in the sandbox.**

## Layout

| file | role |
|---|---|
| `src/protocol.ts` | canonical native protocol types + NDJSON framing (`../PROTOCOL.md`) |
| `src/sdk-map.ts` | maps the Claude Code Agent SDK `SDKMessage` stream → native events |
| `src/server.ts` | the real server: spawns the engine in stream-json mode, bridges to the socket |
| `src/fake.ts` | the reference producer: deterministic per-scenario event streams |
| `src/cli.ts` | `skarmy-agent server` entrypoint |
| `test/` | `node --test` suites (mapper, fake, and the real server against a stub engine) |

## Scenarios (the conformance set)

`normal`, `slow-stream`, `permission`, `interrupt`, `queue`, `steer`, `tool-failure`,
`crash-mid-message`, `duplicate-events`, `checkpoint-resume`.

## Test

```bash
node --test test/      # requires Node ≥ 23.6 (native TypeScript) — or `bun test`
```

The real-engine path (`src/server.ts`) is proven end-to-end in `test/server.test.ts` against a
stub `claude` binary that emits a canned stream-json turn, so the wrapper glue is covered without
a live model. The full real engine + E2B integration is the shared Initial Integration Milestone
(`../passitoff.md` §4).
