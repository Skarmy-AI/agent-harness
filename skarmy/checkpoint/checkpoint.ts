/**
 * Harness checkpoints and recovery ordering (spec §31).
 *
 * Recovery order:
 *   1. Compatible checkpoint → resume exact supported state.
 *   2. Incompatible/unavailable → restore Git workspace + reseed from canonical
 *      transcript.
 *   3. Transcript unavailable → fresh session with compacted summary.
 *
 * Checkpoint migration must be explicit; unknown versions are never silently
 * loaded (spec §46).
 */

import { createHash } from 'node:crypto'
import type { CheckpointDescriptor } from '../core/backend.ts'

export type { CheckpointDescriptor }

/** Versions the current runtime understands. */
export interface RuntimeVersions {
  harnessCommitSha: string
  protocolVersion: string
  checkpointVersion: number
}

export type RecoveryPlan =
  | { strategy: 'resume_checkpoint'; descriptor: CheckpointDescriptor }
  | { strategy: 'restore_git_and_reseed'; reason: string; lastEventSeq?: number }
  | { strategy: 'fresh_with_summary'; reason: string }

export interface RecoveryInputs {
  checkpoint?: CheckpointDescriptor
  /** Whether the checkpoint bytes verified against the recorded checksum. */
  checkpointBytes?: Buffer
  /** Whether a canonical transcript exists for reseeding. */
  hasTranscript: boolean
  lastEventSeq?: number
}

/** Verify checkpoint integrity against the embedded checksum. */
export function verifyChecksum(descriptor: CheckpointDescriptor, bytes: Buffer): boolean {
  const actual = createHash('sha256').update(bytes).digest('hex')
  return actual === descriptor.checksum
}

/** True only when the checkpoint is compatible with the current runtime (spec §46). */
export function isCompatible(
  descriptor: CheckpointDescriptor,
  versions: RuntimeVersions,
): boolean {
  return (
    descriptor.checkpointVersion === versions.checkpointVersion &&
    descriptor.protocolVersion === versions.protocolVersion &&
    descriptor.harnessCommitSha === versions.harnessCommitSha
  )
}

/** Choose a recovery plan honoring the §31 ordering. */
export function planRecovery(
  inputs: RecoveryInputs,
  versions: RuntimeVersions,
): RecoveryPlan {
  const { checkpoint, checkpointBytes, hasTranscript, lastEventSeq } = inputs

  if (checkpoint) {
    if (!isCompatible(checkpoint, versions)) {
      return fallback('checkpoint incompatible', hasTranscript, lastEventSeq)
    }
    if (checkpointBytes && !verifyChecksum(checkpoint, checkpointBytes)) {
      return fallback('checkpoint corrupt', hasTranscript, lastEventSeq)
    }
    if (!checkpointBytes) {
      return fallback('checkpoint unavailable', hasTranscript, lastEventSeq)
    }
    return { strategy: 'resume_checkpoint', descriptor: checkpoint }
  }

  return fallback('no checkpoint', hasTranscript, lastEventSeq)
}

function fallback(
  reason: string,
  hasTranscript: boolean,
  lastEventSeq?: number,
): RecoveryPlan {
  if (hasTranscript) {
    return { strategy: 'restore_git_and_reseed', reason, lastEventSeq }
  }
  return { strategy: 'fresh_with_summary', reason }
}

/** Compute a descriptor for newly produced checkpoint bytes. */
export function describeCheckpoint(
  bytes: Buffer,
  meta: Omit<CheckpointDescriptor, 'checksum'>,
): CheckpointDescriptor {
  return { ...meta, checksum: createHash('sha256').update(bytes).digest('hex') }
}
