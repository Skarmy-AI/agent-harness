# CHECKPOINTS.md — Checkpoint format & recovery contract

**Status:** v1 · **Source of truth:** `skarmy/protocol/wire.ts` (`WireCheckpointMetadata`),
`skarmy/checkpoint/checkpoint.ts` (recovery logic). Mirrors boundaries.md §2.5.

`checkpointVersion` = **`1`**.

---

## 1. Metadata (§2.5 — exact field set)

Emitted on `checkpoint_created.metadata` and returned from the `checkpoint`
command. The product stores this in R2 alongside the opaque checkpoint bytes.

```jsonc
{
  "sessionId":          "sess_...",
  "harnessVersion":     "1.0.0",
  "harnessCommitSha":   "abc123",
  "checkpointVersion":  1,
  "lastRunId":          "run_7",          // optional
  "lastEventSeq":       1042,
  "workspaceCommitSha": "a1b2c3d4",       // optional; git SHA of the workspace at checkpoint
  "createdAt":          "2026-06-19T...",
  "checksum":           "<sha256 hex of the checkpoint bytes>"
}
```

Example: `skarmy/fixtures/data/checkpoint.json`.

## 2. Bytes vs. metadata (ownership)

- **Harness** produces the checkpoint **bytes** + **metadata** (incl. `checksum`).
- **Product** persists the bytes to **R2** and the metadata to Postgres, and
  supplies them back on `resume_session` (via `checkpointId`).
- The harness does **not** upload to R2 (no credentials in the sandbox, §2.6/§34).

> **Current fidelity (be aware):** today the reference `RealHarnessBackend`
> checkpoint serializes the canonical message transcript (`getMessages()`), not a
> full process-state snapshot. That makes "resume" effectively *transcript +
> workspace reseed* (recovery tier 2 below), which is correct and robust but not a
> byte-exact process resume. If exact resume-after-death is required, the harness
> seam needs a real serialize/restore — tracked, not yet built.

## 3. Compatibility (§2.5, §2.12)

`resume_session` declares compatibility **explicitly**. A checkpoint is loadable
only when all of these match the running harness (`isCompatible` in
`checkpoint.ts`):

- `checkpointVersion` == runtime checkpoint version
- `protocolVersion`   == runtime protocol version
- `harnessCommitSha`  == runtime harness commit

Unknown/mismatched versions are **never silently loaded** — the harness falls back
down the recovery ladder.

## 4. Recovery order (§2.5)

Driven by `planRecovery(inputs, versions)`:

1. **Compatible + checksum-valid checkpoint** → `resume_checkpoint` (resume state).
2. **Incompatible / corrupt / missing checkpoint, transcript available** →
   `restore_git_and_reseed` (restore the git workspace + reseed from the canonical
   `Event` transcript).
3. **No transcript** → `fresh_with_summary` (new session seeded from a summarized
   prior context).

Integrity: `verifyChecksum(metadata, bytes)` must pass before tier 1; a checksum
mismatch demotes to tier 2.

## 5. Cadence (§5 Q4)

The harness checkpoints **on the `checkpoint` command** only. The product drives
cadence (periodic + before pause/shutdown). The harness does not self-checkpoint.
