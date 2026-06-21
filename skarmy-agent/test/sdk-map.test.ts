import { test } from "node:test";
import assert from "node:assert";
import { SdkMapper } from "../src/sdk-map.ts";

const RUN = "run_1";

test("system/init → session_started with model + tools + capabilities", () => {
  const m = new SdkMapper();
  const out = m.map({ type: "system", subtype: "init", session_id: "s1", model: "claude-x", tools: ["Write", "Bash"] }, RUN);
  assert.equal(out.length, 1);
  assert.equal(out[0].event, "session_started");
  assert.equal((out[0].payload as any).model, "claude-x");
  assert.deepEqual((out[0].payload as any).tools, ["Write", "Bash"]);
  assert.equal((out[0].payload as any).capabilities.protocolVersion, 1);
});

test("stream_event message_start → assistant_message_started", () => {
  const m = new SdkMapper();
  const out = m.map({ type: "stream_event", event: { type: "message_start", message: { id: "msg_1" } } }, RUN);
  assert.equal(out[0].event, "assistant_message_started");
  assert.equal((out[0].payload as any).messageId, "msg_1");
});

test("text_delta → assistant_text_delta with incrementing index + byte offset", () => {
  const m = new SdkMapper();
  m.map({ type: "stream_event", event: { type: "message_start", message: { id: "msg_1" } } }, RUN);
  const a = m.map({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "hé" } } }, RUN);
  const b = m.map({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "llo" } } }, RUN);
  assert.equal(a[0].event, "assistant_text_delta");
  assert.equal((a[0].payload as any).deltaIndex, 0);
  assert.equal((a[0].payload as any).utf8ByteOffset, 0);
  assert.equal((b[0].payload as any).deltaIndex, 1);
  assert.equal((b[0].payload as any).utf8ByteOffset, Buffer.byteLength("hé", "utf8")); // 3
});

test("thinking_delta → reasoning_status thinking; input_json_delta → nothing", () => {
  const m = new SdkMapper();
  m.map({ type: "stream_event", event: { type: "message_start", message: { id: "msg_1" } } }, RUN);
  const th = m.map({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } } }, RUN);
  assert.equal(th[0].event, "reasoning_status");
  assert.equal((th[0].payload as any).status, "thinking");
  const ij = m.map({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } } }, RUN);
  assert.equal(ij.length, 0);
});

test("assistant message text block → assistant_message_completed; tool_use block → tool_call_started", () => {
  const m = new SdkMapper();
  const out = m.map({
    type: "assistant",
    session_id: "s1",
    message: { id: "msg_1", content: [
      { type: "text", text: "Done." },
      { type: "tool_use", id: "tu_1", name: "Write", input: { path: "a.ts" } },
    ] },
  }, RUN);
  const names = out.map((e) => e.event);
  assert.deepEqual(names, ["assistant_message_completed", "tool_call_started"]);
  assert.equal((out[0].payload as any).text, "Done.");
  assert.equal((out[1].payload as any).toolCallId, "tu_1");
  assert.equal((out[1].payload as any).name, "Write");
});

test("user tool_result (ok) → tool_result; is_error → tool_failed", () => {
  const m = new SdkMapper();
  const ok = m.map({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: "wrote" }] } }, RUN);
  assert.equal(ok[0].event, "tool_result");
  assert.equal((ok[0].payload as any).ok, true);
  const bad = m.map({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_2", is_error: true, content: "nope" }] } }, RUN);
  assert.equal(bad[0].event, "tool_failed");
  assert.equal((bad[0].payload as any).ok, false);
});

test("result success → run_completed + usage_reported", () => {
  const m = new SdkMapper();
  const out = m.map({ type: "result", subtype: "success", result: "All set", stop_reason: "end_turn", total_cost_usd: 0.012, usage: { input_tokens: 100, output_tokens: 50 } }, RUN);
  const names = out.map((e) => e.event);
  assert.ok(names.includes("run_completed"));
  assert.ok(names.includes("usage_reported"));
  const rc = out.find((e) => e.event === "run_completed")!;
  assert.equal((rc.payload as any).summary, "All set");
  const usage = out.find((e) => e.event === "usage_reported")!;
  assert.equal((usage.payload as any).inputTokens, 100);
});

test("result error → run_failed", () => {
  const m = new SdkMapper();
  const out = m.map({ type: "result", subtype: "error_max_turns", errors: ["too many"] }, RUN);
  assert.equal(out[0].event, "run_failed");
  assert.equal((out[0].payload as any).error.code, "error_max_turns");
});

test("unknown / ignored message types yield no native events", () => {
  const m = new SdkMapper();
  assert.equal(m.map({ type: "system", subtype: "status", status: "compacting" }, RUN).length, 0);
  assert.equal(m.map({ type: "tool_use_summary" }, RUN).length, 0);
});
