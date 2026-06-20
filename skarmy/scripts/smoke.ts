#!/usr/bin/env bun
/**
 * Container smoke test (boundaries.md §3 P1, §45 "container smoke test").
 *
 * Boots the real `SocketHarnessServer` on a temporary unix socket, connects a
 * client over NDJSON, runs one fake turn (start_session → user_message), and
 * asserts the run streams and completes. Exits 0 on success, non-zero otherwise.
 *
 * Run: `bun skarmy/scripts/smoke.ts`  (or `pnpm smoke` / `npm run smoke`).
 */

import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeHarness } from '../fake-harness/fakeHarness.ts'
import { DEFAULT_CAPABILITIES, SocketHarnessServer } from '../server/socketServer.ts'
import { encodeFrame, NdjsonDecoder, type WireEvent } from '../protocol/wire.ts'

function fail(msg: string): never {
  // biome-ignore lint/suspicious/noConsole: CLI output is the product.
  console.error(`SMOKE FAIL: ${msg}`)
  process.exit(1)
}

async function main(): Promise<void> {
  const path = join(tmpdir(), `skarmy-smoke-${process.pid}.sock`)
  const server = new SocketHarnessServer({
    backend: new FakeHarness({ scenario: 'normal' }),
    capabilities: DEFAULT_CAPABILITIES,
    versions: {
      harnessVersion: process.env.SKARMY_HARNESS_VERSION ?? '0.0.0-dev',
      harnessCommitSha: process.env.SKARMY_HARNESS_SHA ?? 'dev',
    },
  })
  await server.listen(path)

  const socket = connect(path)
  const decoder = new NdjsonDecoder()
  const events: WireEvent[] = []
  socket.on('data', (chunk) => {
    for (const f of decoder.push(chunk) as Array<Record<string, unknown>>) {
      if (f.kind === 'event') events.push(f.event as WireEvent)
    }
  })
  await new Promise<void>((res, rej) => {
    socket.once('connect', res)
    socket.once('error', rej)
  })

  const send = (id: string, payload: unknown) =>
    socket.write(encodeFrame({ kind: 'command', id, payload } as never))

  send('s', {
    command: 'start_session',
    sessionId: 'smoke',
    workspaceDir: '/workspace/project',
    sessionDir: '/var/lib/skarmy/session',
    modelAlias: 'balanced',
  })
  send('m', { command: 'user_message', text: 'smoke test' })

  const deadline = Date.now() + 5000
  while (!events.some((e) => e.type === 'run_completed')) {
    if (Date.now() > deadline) fail('did not observe run_completed within 5s')
    await new Promise((r) => setTimeout(r, 25))
  }

  const required = [
    'session_started',
    'run_started',
    'assistant_message_started',
    'assistant_text_delta',
    'assistant_message_completed',
    'run_completed',
  ]
  for (const t of required) {
    if (!events.some((e) => e.type === t)) fail(`missing event: ${t}`)
  }

  socket.destroy()
  await server.close()
  // biome-ignore lint/suspicious/noConsole: CLI output is the product.
  console.log(`SMOKE OK: observed ${events.length} events including ${required.join(', ')}`)
  process.exit(0)
}

void main().catch((err) => fail(err instanceof Error ? err.message : String(err)))
