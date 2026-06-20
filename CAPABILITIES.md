# Skarmy Agent — Capabilities (`CAPABILITIES.md`)

The harness advertises a **capability object** so the adapter can degrade gracefully and **never key UI behavior on model-family names**. Transport: it is a field on `session_started` / `session_resumed`, and also returned by the `health` command (so the adapter can re-probe after a model change).

```ts
export interface Capabilities {
  streaming: boolean;            // assistant_text_delta emitted (else only completed messages)
  toolUse: boolean;              // agent can call tools
  parallelToolUse: boolean;     // multiple tool_call_started before results (else serial)
  streamedReasoning: boolean;   // reasoning deltas (else reasoning_status status-only)
  promptCaching: boolean;       // gateway/model honor cache_control breakpoints
  imageSupport: boolean;
  documentSupport: boolean;
  contextWindow: number;        // tokens
  maxOutput: number;            // tokens
  continuation: boolean;        // can continue past max_output via stop_reason handling
  midTurnSteer: boolean;        // true => steer applies mid-turn; false => next-boundary only
  checkpointVersion: number;    // see CHECKPOINTS.md
  harnessVersion: string;
  protocolVersion: 1;
}
```

### Degradation rules the adapter applies

| capability false | adapter behavior |
|---|---|
| `streaming` | no `PARTIAL`/token frames; render only `ASSISTANT_TEXT` on `assistant_message_completed` |
| `parallelToolUse` | serialize tool-call UI; expect one open `tool_call_started` at a time |
| `streamedReasoning` | show a "thinking…" status from `reasoning_status`, no reasoning text |
| `promptCaching` | ignore cache hints; do not surface cache metrics |
| `midTurnSteer` | label steer as "applies at next step"; queue if a tool call is mid-flight |
| `continuation` | warn on truncation at `maxOutput` |

The default real-harness capabilities (Claude Code engine, Anthropic-compatible gateway) are:
`streaming:true, toolUse:true, parallelToolUse:true, streamedReasoning:true, promptCaching:true, imageSupport:true, documentSupport:true, contextWindow:200000, maxOutput:64000, continuation:true, midTurnSteer:false, checkpointVersion:1`.
