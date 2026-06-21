# Skarmy Agent — Checkpoints (`CHECKPOINTS.md`)

A checkpoint is **versioned, exportable, resumable harness state**. The product stores the *bytes* in R2 and the *metadata* in Postgres (`Session.checkpointR2Key`); the harness owns the format.

## Metadata (returned on `checkpoint_created`, stored by the product)

```ts
export interface CheckpointMeta {
  sessionId: string;
  harnessVersion: string;
  harnessCommitSha: string;
  checkpointVersion: number;     // bumped on any breaking change to the on-disk format
  lastRunId: string | null;
  lastEventSeq: number;          // the per-connection socket seq at checkpoint time
  workspaceCommitSha: string | null;  // git SHA the workspace was at (adapter fills if null)
  createdAt: string;             // RFC3339
  checksum: string;              // sha256 of the checkpoint blob
}
```

`checkpoint_created` event payload = `{ checkpointId, checkpointVersion, lastRunId, workspaceDigest?, checksum }`; the adapter merges in `sessionId`, `harnessVersion/Sha` (known from `session_started`), `lastEventSeq` (the event's `seq`), and `workspaceCommitSha` (from the git proxy) to form `CheckpointMeta`.

## Format

The checkpoint blob is an opaque, self-describing archive the harness writes under `--session-dir` (default `/var/lib/skarmy/session`) and the adapter ships to R2. For the Claude Code engine it is the conversation transcript + agent state the engine's own `--resume` consumes. The harness MUST be able to round-trip: `checkpoint` → export blob → fresh process → `resume_session{checkpoint}` → `session_resumed` → continue.

## Compatibility & cold-recovery order

`resume_session` declares compatibility by `checkpointVersion` + `harnessVersion`. On mismatch the harness emits `error{code:"checkpoint_incompatible"}` and the product falls back **down this order** (it never treats E2B snapshots as durable):

1. **Compatible harness checkpoint** → `resume_session`.
2. **Canonical Event transcript + git workspace** → fresh session seeded from the replayed transcript at `workspaceCommitSha`.
3. **Fresh session** seeded from a summarized prior context.

## Cadence

The harness self-checkpoints opportunistically, but the **product drives cadence** via the `checkpoint` command: on `run_completed`/`run_interrupted`, before idle→pause, and before `shutdown`. `checkpoint{reason}` always produces exactly one `checkpoint_created`.
