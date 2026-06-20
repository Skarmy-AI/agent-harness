#!/usr/bin/env bun
/**
 * Forbidden-brand scan (spec §10).
 *
 * Scans the *distributed runtime surface* for original product identity. In real
 * CI this runs over dist/, bundles, Docker layers, etc.; here it scans the
 * provider-neutral Skarmy runtime source as a proxy and is wired into the test
 * suite. Provider names may appear ONLY in allowlisted locations (spec §9):
 * private provider adapters, internal tests, and legally required notices.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** Brand tokens that must not appear in distributed product artifacts. */
export const FORBIDDEN_PATTERN =
  /anthropic|claude[-_\s.]?code|claude\.ai|\bclaude\b|\bsonnet\b|\bopus\b|\bhaiku\b|\.claude\b/i

/** Path fragments allowed to contain provider/brand names (spec §10 allowlist). */
export const DEFAULT_ALLOWLIST = [
  'forbidden-credentials.ts', // the credential blocklist must name the vars it guards
  `${sep}__tests__${sep}`, // internal tests
  '.test.ts',
]

export interface Finding {
  file: string
  line: number
  text: string
}

function walk(root: string): string[] {
  const out: string[] = []
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) {
        if (entry === 'node_modules' || entry === '.git') continue
        visit(full)
      } else if (/\.(ts|tsx|js|json|md)$/.test(entry)) {
        out.push(full)
      }
    }
  }
  visit(root)
  return out
}

export function scan(roots: string[], allowlist: string[] = DEFAULT_ALLOWLIST): Finding[] {
  const findings: Finding[] = []
  for (const root of roots) {
    for (const file of walk(root)) {
      if (allowlist.some((a) => file.includes(a))) continue
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (FORBIDDEN_PATTERN.test(line)) {
          findings.push({ file: relative(process.cwd(), file), line: i + 1, text: line.trim() })
        }
      })
    }
  }
  return findings
}

/** Runtime roots that ship to / run inside the sandbox (must be brand-free). */
export const RUNTIME_ROOTS = [
  'core',
  'checkpoint',
  'headless',
  'gateway-client',
  'protocol',
  'server',
].map((d) => join(HERE, '..', d))

// `import.meta.main` is a Bun extension; cast keeps tsc (node types) happy.
if ((import.meta as { main?: boolean }).main) {
  const roots = process.argv.slice(2)
  const targets = roots.length > 0 ? roots : RUNTIME_ROOTS
  const findings = scan(targets)
  if (findings.length > 0) {
    // biome-ignore lint/suspicious/noConsole: CLI output is the product.
    console.error(`Forbidden-brand scan FAILED with ${findings.length} finding(s):`)
    for (const f of findings) {
      // biome-ignore lint/suspicious/noConsole: CLI output is the product.
      console.error(`  ${f.file}:${f.line}: ${f.text}`)
    }
    process.exit(1)
  }
  // biome-ignore lint/suspicious/noConsole: CLI output is the product.
  console.log(`Forbidden-brand scan passed (${targets.length} root(s)).`)
}
