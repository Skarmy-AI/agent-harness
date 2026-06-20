#!/usr/bin/env node
// Stub of `claude -p --output-format stream-json --input-format stream-json`.
// Emits system/init at startup, then a canned turn per stdin SDKUserMessage.
// Lets us prove the SkarmyAgentServer wrapper end-to-end without a real model.
import readline from "node:readline";

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

out({ type: "system", subtype: "init", session_id: "stub-session", model: "stub-model", tools: ["Write", "Bash"] });

let n = 0;
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type !== "user") return;
  n += 1;
  const mid = `msg_${n}`;
  const tid = `tu_${n}`;
  out({ type: "stream_event", event: { type: "message_start", message: { id: mid } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Build" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "ing." } } });
  out({ type: "stream_event", event: { type: "message_stop" } });
  out({ type: "assistant", session_id: "stub-session", message: { id: mid, content: [
    { type: "text", text: "Building." },
    { type: "tool_use", id: tid, name: "Write", input: { path: "app/page.tsx", contents: "x" } },
  ] } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: tid, content: "wrote app/page.tsx" }] } });
  out({ type: "result", subtype: "success", result: "Built the page", stop_reason: "end_turn", total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 } });
});
rl.on("close", () => process.exit(0));
