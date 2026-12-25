import { internalErrorResponse, json } from './json'
import { readLimitedRequestBytes } from './requestBody'
import { isUuid } from './validation'

/** JSON answer that no cache may keep. */
export function noStoreJson(data: unknown, status = 200, headers?: ResponseInit['headers']): Response {
  const merged = new Headers(headers)
  merged.set('Cache-Control', 'no-store')
  return json(data, { status, headers: merged })
}

const BEARER_JWT = /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i

/** The Authorization header when it is a well-formed bearer JWT of a sane length, else null. */
export function bearerJwtHeader(request: Request): string | null {
  const header = request.headers.get('Authorization')
  return header && header.length <= 8192 && BEARER_JWT.test(header) ? header : null
}

export function unauthenticatedResponse(): Response {
  return noStoreJson({ error: 'Authentication is required.', code: 'UNAUTHENTICATED' }, 401)
}

/** Size-bounded copy of an upstream answer. A redirect, an oversized body or an abort throws `refused`. */
export async function bufferUpstreamResponse(
  upstream: Response,
  signal: AbortSignal,
  maxBytes: number,
  refused: string,
): Promise<Response> {
  try {
    if (upstream.status >= 300 && upstream.status < 400) throw new Error(refused)
    const bytes = await readLimitedRequestBytes(upstream, maxBytes)
    if (signal.aborted) throw new Error(refused)
    const headers = new Headers(upstream.headers)
    headers.delete('Content-Encoding')
    headers.delete('Transfer-Encoding')
    headers.set('Content-Length', String(bytes.byteLength))
    return new Response(bytes, { status: upstream.status, statusText: upstream.statusText, headers })
  } catch {
    void upstream.body?.cancel().catch(() => undefined)
    throw new Error(refused)
  }
}

/** Auth outage: 503. Missing, anonymous or mismatched user: 401. Otherwise the user id as received. */
export function signedInUser(
  user: { id: string; is_anonymous?: boolean } | null,
  error: { status?: number } | null,
  trustedUserId: unknown,
  scope: string,
): { userId: string } | { response: Response } {
  if (error && (error.status === undefined || error.status < 400 || error.status === 429 || error.status >= 500)) {
    return { response: internalErrorResponse(scope, error, 503) }
  }
  if (error || !user || !isUuid(user.id) || user.is_anonymous === true
    || (trustedUserId !== undefined && trustedUserId !== user.id)) return { response: unauthenticatedResponse() }
  return { userId: user.id }
}
