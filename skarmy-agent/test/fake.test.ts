import { test, after } from "node:test";
import assert from "node:assert";
import net from "node:net";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { FakeHarness } from "../src/fake.ts";
import { NdjsonParser, encodeLine } from "../src/protocol.ts";

function tmpSock() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skarmy-fake-"));
  return path.join(dir, "a.sock");
}
function client(sock) {
  const parser = new NdjsonParser();
  const msgs = [];
  const waiters = [];
  const c = net.createConnection(sock);
  c.setEncoding("utf8");
  c.on("data", (d) => { for (const m of parser.push(d)) { msgs.push(m); for (const w of [...waiters]) if (w.pred(msgs)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(); } } });
  return {
    msgs,
    send: (o) => c.write(encodeLine(o)),
    until: (pred, ms = 3000) => new Promise((res, rej) => { if (pred(msgs)) return res(); const w = { pred, resolve: res }; waiters.push(w); setTimeout(() => { if (waiters.includes(w)) { waiters.splice(waiters.indexOf(w), 1); rej(new Error("timeout")); } }, ms); }),
    close: () => c.destroy(),
  };
}
const names = (m) => m.filter((x) => x.type === "event").map((x) => x.event);

test("fake harness 'normal' emits a complete turn over the socket", async () => {
  const h = new FakeHarness({ scenario: "normal" });
  const sock = tmpSock();
  await h.listen(sock);
  after(() => h.close());
  const c = client(sock);
  c.send({ type: "cmd", cmd: "start_session", cmdId: "s:1", payload: { workspace: "/w", model: "m" } });
  await c.until((m) => names(m).includes("session_started"));
  c.send({ type: "cmd", cmd: "user_message", cmdId: "u:1", payload: { text: "go", mode: "steer" } });
  await c.until((m) => names(m).includes("run_completed"));
  for (const e of ["run_started", "assistant_message_completed", "tool_call_started", "tool_result", "run_completed"]) {
    assert.ok(names(c.msgs).includes(e), e);
  }
  c.close();
});

test("fake harness 'checkpoint-resume' resumes a session", async () => {
  const h = new FakeHarness({ scenario: "checkpoint-resume" });
  const sock = tmpSock();
  await h.listen(sock);
  after(() => h.close());
  const c = client(sock);
  c.send({ type: "cmd", cmd: "resume_session", cmdId: "r:1", payload: { workspace: "/w", checkpoint: { checkpointId: "ckpt_1" } } });
  await c.until((m) => names(m).includes("session_resumed"));
  assert.ok(names(c.msgs).includes("session_resumed"));
  c.close();
});
