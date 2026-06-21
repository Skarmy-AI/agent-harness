import { test, after } from "node:test";
import assert from "node:assert";
import net from "node:net";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SkarmyAgentServer } from "../src/server.ts";
import { NdjsonParser, encodeLine } from "../src/protocol.ts";

const STUB = fileURLToPath(new URL("./fixtures/stub-claude.mjs", import.meta.url));

function tmpSock() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skarmy-srv-"));
  return path.join(dir, "a.sock");
}

function rawClient(sock) {
  const parser = new NdjsonParser();
  const msgs = [];
  const waiters = [];
  const c = net.createConnection(sock);
  c.setEncoding("utf8");
  c.on("data", (d) => {
    for (const m of parser.push(d)) {
      msgs.push(m);
      for (const w of [...waiters]) if (w.pred(msgs)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(); }
    }
  });
  return {
    msgs,
    send: (o) => c.write(encodeLine(o)),
    until: (pred, ms = 3000) => new Promise((resolve, reject) => {
      if (pred(msgs)) return resolve();
      const w = { pred, resolve };
      waiters.push(w);
      setTimeout(() => { if (waiters.includes(w)) { waiters.splice(waiters.indexOf(w), 1); reject(new Error("timeout")); } }, ms);
    }),
    close: () => c.destroy(),
  };
}

const names = (msgs) => msgs.filter((m) => m.type === "event").map((m) => m.event);

test("SkarmyAgentServer bridges the CLI stream to native events for a full turn", async () => {
  const server = new SkarmyAgentServer({ workspace: os.tmpdir(), spawn: { cmd: process.execPath, args: [STUB] } });
  const sock = tmpSock();
  await server.listen(sock);
  after(() => server.close());

  const c = rawClient(sock);
  c.send({ type: "cmd", cmd: "start_session", cmdId: "s:1", payload: { workspace: os.tmpdir(), model: "m" } });
  await c.until((m) => names(m).includes("session_started"));

  c.send({ type: "cmd", cmd: "user_message", cmdId: "u:1", payload: { text: "build a page", mode: "steer" } });
  await c.until((m) => names(m).includes("run_completed"));

  const seq = names(c.msgs);
  // run lifecycle synthesized by the wrapper
  assert.ok(seq.includes("run_started"), "run_started");
  // streaming mapped from stream_event
  assert.ok(seq.includes("assistant_message_started"), "assistant_message_started");
  assert.ok(seq.includes("assistant_text_delta"), "assistant_text_delta");
  // authoritative completed message + tool call + tool result + completion
  assert.ok(seq.includes("assistant_message_completed"), "assistant_message_completed");
  assert.ok(seq.includes("tool_call_started"), "tool_call_started");
  assert.ok(seq.includes("tool_result"), "tool_result");
  assert.ok(seq.includes("run_completed"), "run_completed");
  // ordering: run_started precedes run_completed
  assert.ok(seq.indexOf("run_started") < seq.indexOf("run_completed"));

  // every command was acked
  assert.ok(c.msgs.some((m) => m.type === "ack" && m.cmdId === "s:1"));
  assert.ok(c.msgs.some((m) => m.type === "ack" && m.cmdId === "u:1"));
  // per-connection seq strictly increasing
  const seqs = c.msgs.filter((m) => m.type === "event").map((m) => m.seq);
  for (let i = 1; i < seqs.length; i++) assert.equal(seqs[i], seqs[i - 1] + 1);
  c.close();
});

test("checkpoint command emits checkpoint_created", async () => {
  const server = new SkarmyAgentServer({ workspace: os.tmpdir(), spawn: { cmd: process.execPath, args: [STUB] } });
  const sock = tmpSock();
  await server.listen(sock);
  after(() => server.close());

  const c = rawClient(sock);
  c.send({ type: "cmd", cmd: "start_session", cmdId: "s:1", payload: { workspace: os.tmpdir(), model: "m" } });
  await c.until((m) => names(m).includes("session_started"));
  c.send({ type: "cmd", cmd: "checkpoint", cmdId: "k:1", payload: {} });
  await c.until((m) => names(m).includes("checkpoint_created"));
  const ck = c.msgs.find((m) => m.type === "event" && m.event === "checkpoint_created");
  assert.equal(ck.payload.checkpointVersion, 1);
  c.close();
});
