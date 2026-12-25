export function json(data: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  })
}

export async function readJsonObject<T>(request: Request): Promise<{ ok: true; body: T } | { ok: false; response: Response }> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return { ok: false, response: json({ error: 'A valid JSON body is required.' }, { status: 400 }) }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, response: json({ error: 'A JSON object is required.' }, { status: 400 }) }
  }
  return { ok: true, body: body as T }
}

export function logInternalError(scope: string, error: unknown): void {
  const rawCode = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  const providerCode = typeof rawCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : null
  // Provider messages can contain SQL, object paths, user input, or credentials.
  // Keep only the operation and an allowlisted-format code in application logs.
  console.error(JSON.stringify({ event: 'api_internal_error', scope, providerCode }))
}

export function internalErrorResponse(scope: string, error: unknown, status = 500): Response {
  logInternalError(scope, error)
  return json(
    { error: 'The service is temporarily unavailable.', code: 'INTERNAL_ERROR' },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}
