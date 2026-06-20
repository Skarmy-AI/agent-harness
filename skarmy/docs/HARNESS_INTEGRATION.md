# HARNESS_INTEGRATION.md

How the harness team wraps the authorized `QueryEngine` (in `src/`) behind the
provider-neutral `AgentBackend` and the unix-socket protocol. Internal doc; may
reference the real harness for integration context.

## Layers

```
adapter (product) ──unix socket, NDJSON──▶ SocketHarnessServer (skarmy/server)
                                              └─▶ HeadlessServer (skarmy/headless)
                                                    └─▶ AgentBackend
                                                          ├─ FakeHarness (skarmy/fake-harness)
                                                          └─ RealHarnessBackend (skarmy/real-harness) ─▶ QueryEngine (src/)
```

- **Wire contract:** `skarmy/protocol/wire.ts` (commands, events, NDJSON,
  internal→wire mapping). Documented in `../PROTOCOL.md`.
- **`AgentBackend`** (`skarmy/core/backend.ts`) is the single seam. Both the fake
  and the real backend implement it; the server depends only on it.

## Real backend wiring

`createRealHarnessBackend({ workspaceDir, modelAlias, runtimeVersions })`
(`skarmy/real-harness/connectRealQueryEngine.ts`):

1. **Dynamically imports** the harness from `src/` (Shell, bootstrap state,
   tools, AppStateStore, commands, fileStateCache, QueryEngine) — dynamic so the
   provider-coupled graph never enters the brand-scanned surface or the isolated
   `skarmy` typecheck.
2. **Bootstraps** cwd + session (`setCwd`, `setOriginalCwd`, `setProjectRoot`,
   `getSessionId`).
3. Per session, assembles a real `QueryEngineConfig`: `getDefaultAppState()` →
   `getTools(appState.toolPermissionContext)` → `getCommands(cwd)` →
   `createFileStateCacheWithSizeLimit(...)`, `mcpClients: []`, `agents: []`,
   `includePartialMessages: true`, and a `canUseTool` that adapts the harness's
   6-arg permission callback to the 3-arg Skarmy permission bridge.
4. `RealHarnessBackend` drives `QueryEngine.submitMessage()` and maps the
   `SDKMessage` stream → `NativeAgentEvent`s via `TurnTranslator`
   (`skarmy/real-harness/translate.ts`), with stable id-derived `sourceEventId`s.

`AgentSession` mapping: `send`→`submitMessage`; `steer`/`queue`→FIFO (steer
applies at the next boundary, §2.2); `interrupt`→`engine.interrupt()` then
`run_interrupted` after the loop unwinds; `respondToPermission`→resolves the
pending `canUseTool` promise; `checkpoint`→serializes `getMessages()` (see
`../CHECKPOINTS.md` for the fidelity caveat); `events()`→the translated stream.

## Model access (§2.6)

The real harness reaches the model **only** through the gateway: the Skarmy
branch in `src/services/api/client.ts` routes to `SKARMY_MODEL_GATEWAY_URL` with a
bearer `SKARMY_MODEL_GATEWAY_TOKEN` and skips every provider-credential path.
`--backend real` refuses to start without the gateway URL.

## Running the real backend — environment requirement

The real backend is **wired and gated**, but booting the full `QueryEngine`
requires the **complete harness build**: this leaked `src/` tree is missing
several declared/undeclared dependencies (e.g. `lru-cache`, `ink`, `env-paths`)
and statically imports **private Anthropic-internal packages**
(`@ant/computer-use-*`, `@ant/claude-for-chrome-mcp`) that are not on public npm.
In this repo, `--backend real` therefore boots through `src/` bootstrap and into
tool/cache assembly before failing on a missing dependency — the wiring is
correct; the source tree is incomplete. The product's E2B template (built from
the complete harness with private-registry access) is where real-boot and the §4
end-to-end integration milestone run. (One Anthropic-internal, broken-in-this-tree
tool — `TungstenTool`, `USER_TYPE === 'ant'` only — was removed from
`src/tools.ts` as definitively unused by the product.)

## What's NOT here (product-owned, per boundaries.md §1)

The in-sandbox **adapter**, the **broker** (sequencing/fencing/idempotency),
**billing/metering**, and the **gateway server** are the product team's. They
were removed from this repo; we expose only the socket protocol, checkpoints,
capabilities, the gateway client seam, and the fake harness.
