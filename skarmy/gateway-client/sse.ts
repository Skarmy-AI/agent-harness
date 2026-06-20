/**
 * Minimal Server-Sent Events parser used by the gateway client.
 *
 * The gateway streams provider-neutral {@link ModelEvent}s as SSE `data:` lines,
 * each containing one JSON-encoded event. This parser is provider-agnostic and
 * has no SDK dependency.
 */

/** Parse a UTF-8 byte/string stream of SSE into successive `data:` payloads. */
export async function* parseSSE(
  stream: AsyncIterable<Uint8Array | string>,
): AsyncIterable<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of stream) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    let idx: number
    // SSE events are separated by a blank line ("\n\n").
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      const data = extractData(raw)
      if (data !== null) yield data
    }
  }
  const tail = extractData(buffer)
  if (tail !== null) yield tail
}

/** Join all `data:` lines of one SSE event; returns null if there are none. */
function extractData(eventBlock: string): string | null {
  const lines = eventBlock.split('\n')
  const dataLines = lines
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).replace(/^ /, ''))
  if (dataLines.length === 0) return null
  return dataLines.join('\n')
}
