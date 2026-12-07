/** How long one call to the KOSHA MSDS open API may take before it is abandoned. */
export const KOSHA_FETCH_TIMEOUT_MS = 6_000

export interface KoshaXmlResponse {
  status: number
  ok: boolean
  body: string
}

const timeoutErrors = new WeakSet<object>()

/** Whether an error thrown by `fetchKoshaXml` came from its own timeout rather than the network. */
export function isKoshaTimeout(error: unknown): boolean {
  return typeof error === 'object' && error !== null && timeoutErrors.has(error)
}

/**
 * One KOSHA MSDS open API call, headers and body included, bounded by
 * `KOSHA_FETCH_TIMEOUT_MS`. A timeout rejects the same way a network failure
 * does, so each caller keeps its own error handling; `isKoshaTimeout` tells
 * the two apart.
 */
export async function fetchKoshaXml(upstreamUrl: string): Promise<KoshaXmlResponse> {
  const controller = new AbortController()
  const timeoutId = globalThis.setTimeout(() => controller.abort(), KOSHA_FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(upstreamUrl, {
      method: 'GET',
      headers: { Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.8' },
      signal: controller.signal,
    })
    return { status: response.status, ok: response.ok, body: await response.text() }
  } catch (error) {
    if (controller.signal.aborted && typeof error === 'object' && error !== null) {
      timeoutErrors.add(error)
    }
    throw error
  } finally {
    globalThis.clearTimeout(timeoutId)
  }
}
