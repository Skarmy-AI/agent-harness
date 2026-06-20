import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FORBIDDEN_PATTERN, RUNTIME_ROOTS, scan } from '../scripts/forbidden-brand-scan.ts'

describe('forbidden-brand scan (spec §10, §47)', () => {
  it('the distributed runtime surface is brand-free', () => {
    const findings = scan(RUNTIME_ROOTS)
    assert.deepEqual(
      findings,
      [],
      `Expected no brand findings but got:\n${findings
        .map((f) => `${f.file}:${f.line}: ${f.text}`)
        .join('\n')}`,
    )
  })

  it('the pattern detects forbidden tokens', () => {
    assert.match('uses the Anthropic API', FORBIDDEN_PATTERN)
    assert.match('claude-code binary', FORBIDDEN_PATTERN)
    assert.match('~/.claude/settings.json', FORBIDDEN_PATTERN)
    assert.doesNotMatch('skarmy-agent runtime', FORBIDDEN_PATTERN)
  })
})
