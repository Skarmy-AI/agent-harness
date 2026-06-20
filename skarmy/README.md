# Skarmy agent harness

We are the **agent-harness team**. Per `boundaries.md`, our job is a narrow,
versioned, **key-agnostic headless agent runtime** exposed over a documented
**unix-socket command/event protocol**, plus checkpoints, capability metadata,
and a fake harness + fixtures. **The product/cloud team owns everything else** —
auth, the edge (broker/gateway/preview/git proxies), the normalized event log,
persistence (Postgres/R2/GitHub), E2B lifecycle, billing, the browser UI, and
the in-sandbox adapter.

> The boundary is **the socket protocol + the checkpoint format + the gateway
> wire protocol**. It must stay narrow, documented, versioned, and testable.

## The contract (what the product team builds against)

| Doc | Covers | boundaries.md |
| --- | --- | --- |
| [`PROTOCOL.md`](./PROTOCOL.md) | NDJSON socket framing, commands, events, +answers to the §5 open questions | §2.1–§2.4, §2.11, §5 |
| [`CHECKPOINTS.md`](./CHECKPOINTS.md) | checkpoint metadata + recovery ordering | §2.5 |
| [`CAPABILITIES.md`](./CAPABILITIES.md) | model capability schema + graceful degradation | §2.7 |
| [`SECURITY.md`](./SECURITY.md) | untrusted-sandbox posture, no provider keys, isolation | §2.6, §2.8, §2.10 |
| `fixtures/data/*.json` | machine-readable example command/event/checkpoint sequences | §3 P0.2 |

## Run it

```bash
bun run skarmy:test        # 82 unit + integration + parity + socket tests
bun run skarmy:typecheck   # tsc over the whole module
bun run skarmy:scan        # forbidden-brand scan over the runtime surface
bun run skarmy:fixtures    # regenerate fixtures/data/*.json
bun run smoke              # container smoke: boot the socket server, run one turn
bun run start:headless -- --workspace /workspace/project \
  --session-dir /var/lib/skarmy/session --socket /run/skarmy/agent.sock
```

`skarmy-agent server` is also exposed as a `bin`. The product team's
`pnpm start:headless` / `pnpm smoke` map to the same scripts (note: this repo's
package manager is **bun**, not pnpm — see "Build notes" below).

## What's ours (this is the deliverable)

| Path | Role |
| --- | --- |
| `protocol/` | **the wire contract** (commands, events, NDJSON framing, internal→wire mapping) — source of truth for `PROTOCOL.md` |
| `server/` | the unix-socket headless server + `skarmy-agent server` CLI |
| `headless/` | transport-agnostic command dispatcher over `AgentBackend` |
| `core/` | provider-neutral model interface (`ModelRuntime`) + capability negotiation |
| `gateway-client/` | the harness's client to the Skarmy gateway + the `SKARMY_*` config / credential guard |
| `checkpoint/` | checkpoint descriptor + the recovery-ordering decision |
| `real-harness/` | wraps the real `QueryEngine` (`src/`) to satisfy `AgentBackend` |
| `fake-harness/` | scenario-driven fake harness (lets the product team build without us) |
| `fixtures/` | generated example command/event/checkpoint sequences |
| `scripts/` | forbidden-brand scan + container smoke test |

Plus one surgical change in `src/services/api/client.ts`: the **Skarmy gateway
branch** that makes the real harness key-agnostic (§2.6).

## Removed (product-owned, per boundaries.md §1)

The in-sandbox **adapter**, the **broker** (sequencing/fencing/idempotency),
**billing/metering**, and the **gateway server** are the product team's
responsibility — and they already have them landed (broker core + gateway
authorizer). Earlier drafts included reference implementations of these; they
have been **deleted** so this repo contains only the harness-team surface. The
parts of the model boundary we own are `gateway-client/` (the harness's client to
their gateway) and the `core/` interfaces.

## Build notes (for the product team)

- Package manager is **bun** (`bun.lock`). `pnpm install --frozen-lockfile &&
  pnpm build` from boundaries.md §3 P1 maps to `bun install --frozen-lockfile`
  and `bun run build`. If the template requires pnpm, we can add a pnpm lockfile;
  flag it.
- Pin `harnessCommitSha` + `protocolVersion` (=`1`) + `checkpointVersion` (=`1`)
  per template build; never ship from a moving branch (§2.12).
