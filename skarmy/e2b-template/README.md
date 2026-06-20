# E2B template — agent harness

The deterministic build of the headless harness for the product team's E2B
template (boundaries.md §3 P1, §32, §33). The product owns the E2B lifecycle and
the in-sandbox adapter; this provides the harness image + entrypoint.

## Build

From the repo root (the Dockerfile expects the repo as build context):

```bash
docker build -f skarmy/e2b-template/Dockerfile \
  --build-arg SKARMY_HARNESS_SHA=$(git rev-parse HEAD) \
  --build-arg SKARMY_HARNESS_VERSION=1.0.0 \
  --build-arg SKARMY_TEMPLATE_VERSION=2026.06.19.1 \
  -t skarmy-harness:2026.06.19.1 .
```

The build runs `bun run smoke` (boots the socket server, runs one fake turn) and
fails if the harness is broken.

## Run (what E2B does)

```
skarmy-agent server \
  --workspace /workspace/project \
  --session-dir /var/lib/skarmy/session \
  --socket /run/skarmy/agent.sock \
  --backend real
```

The product's in-sandbox adapter connects to `/run/skarmy/agent.sock` and speaks
the NDJSON protocol in `../PROTOCOL.md`.

### Runtime environment (injected by the product, §2.6)

```
SKARMY_MODEL_GATEWAY_URL   SKARMY_MODEL_GATEWAY_TOKEN   SKARMY_MODEL_ALIAS
SKARMY_MODEL_PROTOCOL      SKARMY_SESSION_ID            SKARMY_RUN_ID
```

`--backend real` **refuses to start** without `SKARMY_MODEL_GATEWAY_URL` — it will
never fall back to a provider key. No long-lived provider/cloud credential may be
present (`assertNoProviderCredentials()` runs at startup).

## Filesystem & users (§32.2, §32.3)

| Path | Owner | Purpose |
|---|---|---|
| `/opt/skarmy/harness` | `harness` | runtime install (project code cannot modify) |
| `/workspace/project` | `workspace` | customer code |
| `/var/lib/skarmy/session` | `harness` | session state |
| `/run/skarmy` | `harness` | the control socket |

> Privilege separation for **tool execution** (running generated code as the
> unprivileged `workspace` user) is the product/sandbox's concern; the image
> ships the two users and the ownership split to build on.

## Package manager

The repo uses **bun** (`bun.lock`); the Dockerfile uses `bun install
--frozen-lockfile`. A **`pnpm-lock.yaml`** is also committed (generated via
`pnpm import` from `package-lock.json`) for templates that standardize on pnpm —
swap the install line to `pnpm install --frozen-lockfile` and run with
`pnpm start:headless` if preferred. Flag if you need bun dropped entirely.

## Versioning (§2.12, §46)

Pin per template build and record them: `SKARMY_HARNESS_SHA`,
`SKARMY_HARNESS_VERSION`, `SKARMY_TEMPLATE_VERSION`, plus `protocolVersion=1` and
`checkpointVersion=1`. Never build from a moving branch.
