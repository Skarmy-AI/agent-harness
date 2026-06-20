# CAPABILITIES.md — Model capability metadata

**Status:** v1 · **Source of truth:** `skarmy/core/model.ts` (`ModelCapabilities`),
`skarmy/server/socketServer.ts` (`DEFAULT_CAPABILITIES`). Mirrors boundaries.md §2.7.

The harness exposes capability metadata so the product degrades gracefully and
**never keys UI behavior on model family names** (§2.7).

## 1. Schema

```ts
interface ModelCapabilities {
  streaming: boolean
  toolUse: boolean
  parallelToolUse: boolean
  structuredOutput: boolean
  reasoning: 'none' | 'opaque' | 'summary' | 'streaming'
  promptCaching: 'none' | 'automatic' | 'explicit'
  images: boolean
  documents: boolean
  continuation: boolean      // provider-native resume; false ⇒ resume from transcript
  contextWindow: number
  maxOutputTokens: number
}
```

## 2. Transport (§5 Q5)

Delivered three ways, all consistent:
- on the **`session_started`** event (`capabilities` field),
- in the **`health`** command response (`result.capabilities`),
- statically per harness version (this document + `DEFAULT_CAPABILITIES`).

## 3. Default descriptor (current runtime)

```jsonc
{
  "streaming": true, "toolUse": true, "parallelToolUse": true,
  "structuredOutput": true, "reasoning": "streaming", "promptCaching": "explicit",
  "images": true, "documents": true, "continuation": false,
  "contextWindow": 200000, "maxOutputTokens": 8192
}
```

`continuation: false` ⇒ resume uses the canonical transcript, not provider-native
continuation (matches the checkpoint recovery ladder in `CHECKPOINTS.md`).

## 4. Graceful degradation (§2.7)

Reference logic: `skarmy/core/capabilities.ts` (`adaptRequest`, `shouldCompactBeforeSend`,
`resumeStrategy`). The product/harness apply these fallbacks instead of failing:

| Capability gap | Fallback |
|---|---|
| `parallelToolUse: false` | execute tool calls **serially** |
| `promptCaching: 'none'` | ignore cache hints |
| `reasoning: 'none'` | emit `reasoning_status` only, no reasoning content |
| `continuation: false` | resume from canonical transcript |
| `images: false` | reject/preprocess image inputs upstream |
| smaller `contextWindow` | trigger compaction earlier (`shouldCompactBeforeSend`) |
| `maxOutputTokens` exceeded | clamp request to model max |

## 5. Model alias resolution (§2.6)

The sandbox is given `SKARMY_MODEL_ALIAS` (e.g. `balanced`, `fast`). The
**gateway** resolves the alias to a concrete provider model; the harness/product
must not branch on provider/model family names. Capability values reflect the
resolved model and are reported as above.
