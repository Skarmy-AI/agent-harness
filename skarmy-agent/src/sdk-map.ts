/**
 * Maps the Claude Code Agent SDK message stream (`SDKMessage`, emitted by
 * `claude -p --output-format stream-json`) onto the native socket event taxonomy
 * (../PROTOCOL.md §4). This is the harness-specific translation core; the product's
 * adapter never sees SDKMessages, only the native events this produces.
 *
 * Shapes are duck-typed (we avoid a hard dep on @anthropic-ai/sdk): the decisive
 * facts (assistant text/thinking/tool_use are content[] blocks; tool results come
 * back as a user message; result is the terminal event) come from
 * src/remote/sdkMessageAdapter.ts and src/entrypoints/sdk/coreSchemas.ts.
 */
import { DEFAULT_CAPABILITIES, type Capabilities, type NativeEventName } from "./protocol.ts";

export interface MappedEvent {
  event: NativeEventName;
  runId?: string;
  payload: Record<string, unknown>;
}

type AnyMsg = Record<string, any>;
const byteLen = (s: string) => Buffer.byteLength(s, "utf8");

export class SdkMapper {
  private currentMessageId: string | null = null;
  private deltaIndex = 0;
  private byteOffset = 0;
  private readonly caps: Capabilities;

  constructor(caps?: Partial<Capabilities>) {
    this.caps = { ...DEFAULT_CAPABILITIES, ...(caps ?? {}) };
  }

  map(msg: AnyMsg, runId: string): MappedEvent[] {
    switch (msg.type) {
      case "system":
        return msg.subtype === "init" ? this.onInit(msg) : [];
      case "stream_event":
        return this.onStream(msg.event ?? {}, runId);
      case "assistant":
        return this.onAssistant(msg, runId);
      case "user":
        return this.onUser(msg, runId);
      case "result":
        return this.onResult(msg, runId);
      default:
        return [];
    }
  }

  private onInit(msg: AnyMsg): MappedEvent[] {
    return [{
      event: "session_started",
      payload: {
        sessionId: msg.session_id,
        capabilities: { ...this.caps, ...(msg.model ? {} : {}) },
        model: msg.model,
        tools: msg.tools ?? [],
      },
    }];
  }

  private onStream(event: AnyMsg, runId: string): MappedEvent[] {
    if (event.type === "message_start") {
      this.currentMessageId = event.message?.id ?? `msg_${runId}`;
      this.deltaIndex = 0;
      this.byteOffset = 0;
      return [{ event: "assistant_message_started", runId, payload: { messageId: this.currentMessageId, runId } }];
    }
    if (event.type === "content_block_delta") {
      const d = event.delta ?? {};
      if (d.type === "text_delta") {
        const text = String(d.text ?? "");
        const out: MappedEvent = {
          event: "assistant_text_delta",
          runId,
          payload: { messageId: this.currentMessageId, runId, deltaIndex: this.deltaIndex, utf8ByteOffset: this.byteOffset, text },
        };
        this.deltaIndex += 1;
        this.byteOffset += byteLen(text);
        return [out];
      }
      if (d.type === "thinking_delta") {
        return [{ event: "reasoning_status", runId, payload: { runId, status: "thinking", messageId: this.currentMessageId } }];
      }
      // input_json_delta (tool args streaming) — not surfaced as a durable native event.
      return [];
    }
    if (event.type === "message_stop") {
      this.currentMessageId = null;
      return [];
    }
    return [];
  }

  private onAssistant(msg: AnyMsg, runId: string): MappedEvent[] {
    const messageId = msg.message?.id ?? this.currentMessageId ?? `msg_${runId}`;
    const blocks: AnyMsg[] = Array.isArray(msg.message?.content) ? msg.message.content : [];
    const out: MappedEvent[] = [];
    for (const block of blocks) {
      if (block.type === "text") {
        out.push({ event: "assistant_message_completed", runId, payload: { messageId, runId, text: block.text ?? "" } });
      } else if (block.type === "tool_use") {
        out.push({ event: "tool_call_started", runId, payload: { toolCallId: block.id, runId, name: block.name, input: block.input ?? {} } });
      }
      // thinking blocks: already streamed via reasoning_status; no completed-reasoning native event.
    }
    return out;
  }

  private onUser(msg: AnyMsg, runId: string): MappedEvent[] {
    const blocks: AnyMsg[] = Array.isArray(msg.message?.content) ? msg.message.content : [];
    const out: MappedEvent[] = [];
    for (const block of blocks) {
      if (block.type !== "tool_result") continue;
      if (block.is_error) {
        out.push({ event: "tool_failed", runId, payload: { toolCallId: block.tool_use_id, runId, ok: false, error: { code: "tool_error", message: stringifyContent(block.content) } } });
      } else {
        out.push({ event: "tool_result", runId, payload: { toolCallId: block.tool_use_id, runId, ok: true, result: stringifyContent(block.content) } });
      }
    }
    return out;
  }

  private onResult(msg: AnyMsg, runId: string): MappedEvent[] {
    if (typeof msg.subtype === "string" && msg.subtype.startsWith("error")) {
      return [{ event: "run_failed", runId, payload: { runId, error: { code: msg.subtype, message: (msg.errors ?? []).join("; ") || "run failed" } } }];
    }
    const out: MappedEvent[] = [{
      event: "run_completed",
      runId,
      payload: { runId, stopReason: msg.stop_reason ?? "end_turn", summary: msg.result },
    }];
    if (msg.usage) {
      out.push({
        event: "usage_reported",
        runId,
        payload: {
          runId,
          inputTokens: msg.usage.input_tokens ?? 0,
          outputTokens: msg.usage.output_tokens ?? 0,
          cacheReadTokens: msg.usage.cache_read_input_tokens,
          cacheCreationTokens: msg.usage.cache_creation_input_tokens,
          costUSD: msg.total_cost_usd,
        },
      });
    }
    return out;
  }
}

function stringifyContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((c) => (typeof c === "string" ? c : (c as AnyMsg)?.text ?? JSON.stringify(c))).join("");
  }
  return content == null ? "" : JSON.stringify(content);
}
