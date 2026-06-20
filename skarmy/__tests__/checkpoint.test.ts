import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import type { CheckpointDescriptor } from '../core/backend.ts'
import {
  describeCheckpoint,
  isCompatible,
  planRecovery,
  type RuntimeVersions,
} from '../checkpoint/checkpoint.ts'

const versions: RuntimeVersions = {
  harnessCommitSha: 'abc123',
  protocolVersion: '1',
  checkpointVersion: 1,
}

function descriptor(overrides: Partial<CheckpointDescriptor> = {}): CheckpointDescriptor {
  return {
    sessionId: 's1',
    harnessVersion: 'v1',
    harnessCommitSha: 'abc123',
    checkpointVersion: 1,
    templateVersion: 't1',
    protocolVersion: '1',
    commitSha: 'commit1',
    lastEventSeq: 42,
    createdAt: '2026-01-01T00:00:00Z',
    checksum: 'x',
    ...overrides,
  }
}

describe('checkpoint recovery (spec §31, §46)', () => {
  it('resumes a compatible, intact checkpoint', () => {
    const bytes = Buffer.from('state-bytes')
    const desc = describeCheckpoint(bytes, descriptor())
    const plan = planRecovery(
      { checkpoint: desc, checkpointBytes: bytes, hasTranscript: true },
      versions,
    )
    assert.equal(plan.strategy, 'resume_checkpoint')
  })

  it('falls back to git+transcript on incompatible version', () => {
    const bytes = Buffer.from('state-bytes')
    const desc = describeCheckpoint(bytes, descriptor({ checkpointVersion: 2 }))
    const plan = planRecovery(
      { checkpoint: desc, checkpointBytes: bytes, hasTranscript: true },
      versions,
    )
    assert.equal(plan.strategy, 'restore_git_and_reseed')
  })

  it('falls back to git+transcript on corrupt checksum', () => {
    const desc = describeCheckpoint(Buffer.from('original'), descriptor())
    const plan = planRecovery(
      { checkpoint: desc, checkpointBytes: Buffer.from('tampered'), hasTranscript: true },
      versions,
    )
    assert.equal(plan.strategy, 'restore_git_and_reseed')
  })

  it('falls back to fresh+summary when no transcript', () => {
    const plan = planRecovery({ hasTranscript: false }, versions)
    assert.equal(plan.strategy, 'fresh_with_summary')
  })

  it('computes a verifiable checksum', () => {
    const bytes = Buffer.from('hello')
    const desc = describeCheckpoint(bytes, descriptor())
    assert.equal(desc.checksum, createHash('sha256').update(bytes).digest('hex'))
    assert.equal(isCompatible(desc, versions), true)
  })
})
