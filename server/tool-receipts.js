// A model's prose is not an execution receipt. Keep identifiers in message
// metadata and use the service's verified text for durable changes.
export function toolReceipts() {
  const entries = new Set()
  const meta = {}
  function report(result) {
    const { text, verified, pending, duplicate } = result
    Object.assign(meta, result.meta)
    if (verified && text) entries.add(text)
    return { text, verified, pending, duplicate }
  }
  function text() {
    return [...entries.values()].join('\n')
  }
  return { report, meta, text }
}
