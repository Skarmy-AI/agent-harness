#!/usr/bin/env node
/**
 * skarmy-agent entrypoint.
 *
 *   skarmy-agent server --workspace /workspace/project \
 *       --session-dir /var/lib/skarmy/session --socket /run/skarmy/agent.sock
 *
 *   # for product integration tests, run the deterministic fake instead of the engine:
 *   skarmy-agent server --socket /run/skarmy/agent.sock --fake normal
 */
import { SkarmyAgentServer } from "./server.ts";
import { FakeHarness, SCENARIOS, type ScenarioName } from "./fake.ts";

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { out[key] = next; i++; } else { out[key] = "true"; }
    }
  }
  return out;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd !== "server") {
    process.stderr.write("usage: skarmy-agent server --socket <path> [--workspace <dir>] [--session-dir <dir>] [--fake <scenario>]\n");
    process.exit(2);
  }
  const args = parseArgs(rest);
  const socket = args.socket ?? process.env.SKARMY_SOCKET ?? "/run/skarmy/agent.sock";
  const workspace = args.workspace ?? process.env.SKARMY_WORKSPACE ?? "/workspace/project";

  if (args.fake) {
    const scenario = args.fake as ScenarioName;
    if (!SCENARIOS.includes(scenario)) {
      process.stderr.write(`unknown fake scenario: ${scenario} (one of ${SCENARIOS.join(", ")})\n`);
      process.exit(2);
    }
    const fake = new FakeHarness({ scenario });
    await fake.listen(socket);
    process.stderr.write(`[skarmy-agent] fake harness (${scenario}) listening on ${socket}\n`);
    const stop = () => fake.close().then(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }

  const server = new SkarmyAgentServer({ workspace, sessionDir: args["session-dir"] });
  await server.listen(socket);
  process.stderr.write(`[skarmy-agent] server listening on ${socket} (workspace ${workspace})\n`);
  const stop = () => server.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  process.stderr.write(`[skarmy-agent] fatal: ${e?.stack ?? e}\n`);
  process.exit(1);
});
