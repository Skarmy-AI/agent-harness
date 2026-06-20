#!/usr/bin/env bun
/**
 * `skarmy-agent server` — the headless production entrypoint (boundaries.md §2.1).
 *
 *   skarmy-agent server \
 *     --workspace /workspace/project \
 *     --session-dir /var/lib/skarmy/session \
 *     --socket /run/skarmy/agent.sock
 *
 * Backends:
 *   --backend fake [--scenario normal]   runnable today; what the product team's
 *                                        adapter integrates against (P0).
 *   --backend real                       wraps the real QueryEngine; requires the
 *                                        integration config (see HARNESS_INTEGRATION.md).
 *
 * Key-agnostic by construction: model access is configured via SKARMY_MODEL_*
 * (boundaries.md §2.6); no provider key is read here.
 */

import type { AgentBackend } from '../core/backend.ts'
import { assertNoProviderCredentials } from '../gateway-client/config.ts'
import { FakeHarness, type Scenario } from '../fake-harness/fakeHarness.ts'
import {
  DEFAULT_CAPABILITIES,
  SocketHarnessServer,
} from './socketServer.ts'

interface Args {
  workspace: string
  sessionDir: string
  socket: string
  backend: 'fake' | 'real'
  scenario: Scenario
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string, def?: string): string => {
    const i = argv.indexOf(flag)
    if (i === -1 || i + 1 >= argv.length) {
      if (def !== undefined) return def
      throw new Error(`missing required flag ${flag}`)
    }
    return argv[i + 1]
  }
  return {
    workspace: get('--workspace', '/workspace/project'),
    sessionDir: get('--session-dir', '/var/lib/skarmy/session'),
    socket: get('--socket', '/run/skarmy/agent.sock'),
    backend: (get('--backend', 'fake') as 'fake' | 'real'),
    scenario: get('--scenario', 'normal') as Scenario,
  }
}

async function main(): Promise<void> {
  const sub = process.argv[2]
  if (sub !== 'server') {
    // biome-ignore lint/suspicious/noConsole: CLI output is the product.
    console.error('usage: skarmy-agent server --workspace <dir> --session-dir <dir> --socket <path> [--backend fake|real] [--scenario <name>]')
    process.exit(2)
  }
  const args = parseArgs(process.argv.slice(3))

  // Defense in depth: no long-lived provider credential may be present (§2.6, §34.2).
  assertNoProviderCredentials()

  const versions = {
    harnessVersion: process.env.SKARMY_HARNESS_VERSION ?? '0.0.0-dev',
    harnessCommitSha: process.env.SKARMY_HARNESS_SHA ?? 'dev',
  }

  let backend: AgentBackend
  if (args.backend === 'real') {
    // The real harness reaches the model only through the gateway (§2.6); refuse
    // to start without it rather than fall back to a provider key.
    if (!process.env.SKARMY_MODEL_GATEWAY_URL) {
      // biome-ignore lint/suspicious/noConsole: CLI output is the product.
      console.error(
        'real backend requires SKARMY_MODEL_GATEWAY_URL (the Skarmy inference gateway). Refusing to start without it.',
      )
      process.exit(3)
    }
    const { createRealHarnessBackend } = await import(
      '../real-harness/connectRealQueryEngine.ts'
    )
    backend = await createRealHarnessBackend({
      workspaceDir: args.workspace,
      modelAlias: process.env.SKARMY_MODEL_ALIAS,
      runtimeVersions: {
        harnessVersion: versions.harnessVersion,
        harnessCommitSha: versions.harnessCommitSha,
        protocolVersion: '1',
        checkpointVersion: 1,
        templateVersion: process.env.SKARMY_TEMPLATE_VERSION ?? 'dev',
      },
    })
  } else {
    backend = new FakeHarness({ scenario: args.scenario })
  }

  const server = new SocketHarnessServer({
    backend,
    capabilities: DEFAULT_CAPABILITIES,
    versions,
  })

  await server.listen(args.socket)
  // biome-ignore lint/suspicious/noConsole: CLI output is the product.
  console.error(
    `skarmy-agent server listening on ${args.socket} (backend=${args.backend}, scenario=${args.scenario}, workspace=${args.workspace})`,
  )

  const shutdown = async (): Promise<void> => {
    await server.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

void main()
