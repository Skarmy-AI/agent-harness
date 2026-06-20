#!/usr/bin/env bun
/**
 * Generate protocol fixtures (boundaries.md §3 P0.2).
 *
 * For each scenario, drives the fake harness through the headless dispatcher,
 * captures the resulting wire events, and writes a deterministic
 * `{ scenario, commands, events }` fixture. The product team builds its adapter
 * and integration tests against these instead of a hand-written stub.
 *
 * Run: `bun skarmy/fixtures/generate.ts`  → writes skarmy/fixtures/*.json
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NativeAgentEvent } from '../core/backend.ts'
import { FakeHarness, type Scenario } from '../fake-harness/fakeHarness.ts'
import { HeadlessServer, type HeadlessCommand } from '../headless/server.ts'
import {
  DEFAULT_CAPABILITIES,
  type SocketHarnessServerOptions,
} from '../server/socketServer.ts'
import {
  PROTOCOL_VERSION,
  toWireEvents,
  type WireCommand,
  type WireEvent,
} from '../protocol/wire.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const SESSION_ID = 'sess_fixture'

const versions: SocketHarnessServerOptions['versions'] = {
  harnessVersion: '1.0.0-fixture',
  harnessCommitSha: 'fixturesha',
}

const tick = () => new Promise((r) => setTimeout(r, 30))

/** The 10 P0 scenarios the product team asked for (boundaries.md §3 P0.2). */
const SCENARIOS: { fixture: string; scenario: Scenario }[] = [
  { fixture: 'normal', scenario: 'normal' },
  { fixture: 'slow-stream', scenario: 'slow-stream' },
  { fixture: 'permission', scenario: 'permission' },
  { fixture: 'interrupt', scenario: 'interrupt' },
  { fixture: 'queue', scenario: 'queue' },
  { fixture: 'steer', scenario: 'steer' },
  { fixture: 'tool-failure', scenario: 'tool-failure' },
  { fixture: 'crash-mid-message', scenario: 'crash-mid-message' },
  { fixture: 'duplicate-events', scenario: 'duplicate-events' },
  { fixture: 'checkpoint-resume', scenario: 'checkpoint' },
]

export interface Fixture {
  scenario: string
  protocolVersion: string
  commands: { id: string; payload: WireCommand }[]
  events: WireEvent[]
}

/** Build one fixture by driving the headless server with the fake harness. */
export async function buildFixture(fixture: string, scenario: Scenario): Promise<Fixture> {
  let n = 0
  const natives: NativeAgentEvent[] = []
  const server = new HeadlessServer({
    backend: new FakeHarness({ scenario, idFactory: () => `e${++n}` }),
    onEvent: (e) => natives.push(e),
  })

  const commands: { id: string; payload: WireCommand }[] = []
  const run = async (id: string, payload: WireCommand, cmd: HeadlessCommand): Promise<void> => {
    commands.push({ id, payload })
    await server.handle(cmd)
    await tick()
  }

  // session_started is server-originated (not a harness event).
  const events: WireEvent[] = [
    {
      type: 'session_started',
      sessionId: SESSION_ID,
      sourceEventId: `${SESSION_ID}:session_started`,
      createdAt: new Date(0).toISOString(),
      capabilities: DEFAULT_CAPABILITIES,
      harnessVersion: versions.harnessVersion,
      harnessCommitSha: versions.harnessCommitSha,
      protocolVersion: PROTOCOL_VERSION,
    },
  ]

  await run(
    'cmd_start',
    {
      command: 'start_session',
      sessionId: SESSION_ID,
      workspaceDir: '/workspace/project',
      sessionDir: '/var/lib/skarmy/session',
      modelAlias: 'balanced',
    },
    {
      command: 'start_session',
      options: {
        sessionId: SESSION_ID,
        workspaceDir: '/workspace/project',
        sessionDir: '/var/lib/skarmy/session',
        modelAlias: 'balanced',
      },
    },
  )

  await run(
    'cmd_msg',
    { command: 'user_message', text: 'do the thing' },
    { command: 'user_message', text: 'do the thing' },
  )

  // Scenario-specific follow-ups.
  if (fixture === 'permission') {
    const req = natives.find((e) => e.type === 'tool_permission_request')
    const permissionId = req && req.type === 'tool_permission_request' ? req.requestId : 'perm_unknown'
    await run(
      'cmd_perm',
      { command: 'permission_response', permissionId, decision: 'allow_once' },
      { command: 'permission_response', requestId: permissionId, decision: 'allow' },
    )
  } else if (fixture === 'interrupt') {
    await run('cmd_int', { command: 'interrupt' }, { command: 'interrupt' })
  } else if (fixture === 'checkpoint-resume') {
    await run('cmd_ckpt', { command: 'checkpoint' }, { command: 'checkpoint' })
    await run(
      'cmd_resume',
      { command: 'resume_session', sessionId: SESSION_ID, lastEventSeq: natives.length },
      { command: 'resume_session', sessionId: SESSION_ID, lastEventSeq: natives.length },
    )
  }

  events.push(...natives.flatMap((e) => toWireEvents(e, { sessionId: SESSION_ID })))
  return { scenario: fixture, protocolVersion: PROTOCOL_VERSION, commands, events }
}

/** Example checkpoint metadata (boundaries.md §2.5 exact field set). */
export const EXAMPLE_CHECKPOINT = {
  sessionId: SESSION_ID,
  harnessVersion: '1.0.0-fixture',
  harnessCommitSha: 'fixturesha',
  checkpointVersion: 1,
  lastRunId: 'run_1',
  lastEventSeq: 12,
  workspaceCommitSha: 'a1b2c3d4',
  createdAt: new Date(0).toISOString(),
  checksum: '0000000000000000000000000000000000000000000000000000000000000000',
}

async function main(): Promise<void> {
  const dir = join(HERE, 'data')
  mkdirSync(dir, { recursive: true })
  for (const { fixture, scenario } of SCENARIOS) {
    const f = await buildFixture(fixture, scenario)
    writeFileSync(join(dir, `${fixture}.json`), `${JSON.stringify(f, null, 2)}\n`)
    // biome-ignore lint/suspicious/noConsole: CLI output is the product.
    console.log(`wrote ${fixture}.json (${f.events.length} events)`)
  }
  writeFileSync(
    join(dir, 'checkpoint.json'),
    `${JSON.stringify(EXAMPLE_CHECKPOINT, null, 2)}\n`,
  )
  // biome-ignore lint/suspicious/noConsole: CLI output is the product.
  console.log('wrote checkpoint.json')
}

if ((import.meta as { main?: boolean }).main) void main()
