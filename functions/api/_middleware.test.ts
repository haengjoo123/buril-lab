import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import {
  createApiMiddleware,
  guestNetwork,
  isAllowedCorsOrigin,
  isProtectedApiPath,
  resolvePaidDailyLimit,
  resolveRateLimitCategory,
} from './_middleware'
import { getApiRequestBodyLimit, KNOWN_EXACT_API_ROUTES, resolveApiRoutePolicy } from './_routePolicy'

describe('AI route middleware contract', () => {
  it('protects both new and Android 1.0.4 compatibility routes', () => {
    expect(isProtectedApiPath('/api/ai/classify')).toBe(true)
    expect(isProtectedApiPath('/api/gemini/classify')).toBe(true)
    expect(isProtectedApiPath('/api/voice/query')).toBe(true)
  })

  it('shares the same 10-per-minute AI bucket across new and legacy routes', () => {
    expect(resolveRateLimitCategory('/api/ai/scan-label')).toBe('AI')
    expect(resolveRateLimitCategory('/api/gemini/scan-label')).toBe('AI')
    expect(resolveRateLimitCategory('/api/ai/disposal-guide')).toBe(
      resolveRateLimitCategory('/api/gemini/disposal-guide'),
    )
  })

  it('requires sign-in for agent mode and meters it in its own bucket with a small body', () => {
    expect(isProtectedApiPath('/api/agent/query')).toBe(true)
    expect(resolveRateLimitCategory('/api/agent/query')).toBe('AGENT')
    expect(getApiRequestBodyLimit(resolveApiRoutePolicy('/api/agent/query')!)).toBe(8 * 1024)
    // The switch check sends no text and shares the same sign-in, bucket and body bound.
    expect(isProtectedApiPath('/api/agent/mode')).toBe(true)
    expect(resolveRateLimitCategory('/api/agent/mode')).toBe('AGENT')
    expect(getApiRequestBodyLimit(resolveApiRoutePolicy('/api/agent/mode')!)).toBe(8 * 1024)
  })

  it('does not retain a deleted Google Vision route category', () => {
    expect(resolveRateLimitCategory('/api/vision/ocr')).toBeNull()
    expect(isProtectedApiPath('/api/vision/ocr')).toBe(false)
  })

  it('protects the server join route with its own request bucket and small body bound', () => {
    expect(isProtectedApiPath('/api/labs/join')).toBe(true)
    expect(resolveRateLimitCategory('/api/labs/join')).toBe('LABS')
    expect(getApiRequestBodyLimit(resolveApiRoutePolicy('/api/labs/join')!)).toBe(8 * 1024)
    expect(isProtectedApiPath('/api/labs/delete')).toBe(true)
    expect(resolveRateLimitCategory('/api/labs/delete')).toBe('LABS')
    expect(getApiRequestBodyLimit(resolveApiRoutePolicy('/api/labs/delete')!)).toBe(2 * 1024)
    expect(getApiRequestBodyLimit(resolveApiRoutePolicy('/api/account/delete')!)).toBe(2 * 1024)
  })
})

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const production = { APP_ENVIRONMENT: 'production' }

function setup(path = '/api/chemicals/suggest', method = 'GET', headers: HeadersInit = {}) {
  const next = vi.fn().mockResolvedValue(Response.json({ ok: true }))
  const applyRateLimit = vi.fn().mockResolvedValue({
    success: true, limit: 10, remaining: 9, reset: Date.now() + 60_000,
  })
  const verifyToken = vi.fn().mockResolvedValue({ sub: USER_ID })
  const context = {
    request: new Request(`https://burillab.com${path}`, { method, headers }),
    env: production,
    next,
    params: {},
    data: {} as Record<string, unknown>,
  }
  return { context, next, applyRateLimit, verifyToken, handler: createApiMiddleware({ applyRateLimit, verifyToken }) }
}

describe('Supabase access token validation', () => {
  const env = { ...production, SUPABASE_URL: 'https://auth.invalid/', SUPABASE_JWT_SECRET: 'test-only-secret-'.repeat(4) }
  const claims = {
    sub: USER_ID, aud: 'authenticated', iss: 'https://auth.invalid/auth/v1',
    role: 'authenticated', session_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    exp: Math.floor(Date.now() / 1000) + 600,
  }
  const signed = (overrides = {}, alg = 'HS256') => new SignJWT({ ...claims, ...overrides })
    .setProtectedHeader({ alg }).sign(new TextEncoder().encode(env.SUPABASE_JWT_SECRET))

  async function check(token: string) {
    const run = setup('/api/ai/classify', 'POST', { Authorization: `Bearer ${token}` })
    const handler = createApiMiddleware({ applyRateLimit: run.applyRateLimit })
    const response = await handler({ ...run.context, env })
    return { ...run, response }
  }

  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('accepts a signed user session with a legacy key and a list of audiences', async () => {
    const run = await check(await signed({ aud: ['authenticated'] }))
    expect(run.response.status).toBe(200)
    expect(run.context.data.userId).toBe(USER_ID)
  })

  it('accepts asymmetric sessions using the configured project key set', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256')
    const key = { ...await exportJWK(publicKey), kid: 'local-test', alg: 'ES256' }
    const fetchKeys = vi.fn(async () => Response.json({ keys: [key] }))
    vi.stubGlobal('fetch', fetchKeys)
    const token = await new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: key.kid }).sign(privateKey)
    expect((await check(token)).response.status).toBe(200)
    expect(fetchKeys).toHaveBeenCalledWith('https://auth.invalid/auth/v1/.well-known/jwks.json', expect.anything())
  })

  it.each([
    { iss: 'https://different.invalid/auth/v1' }, { iss: undefined }, { aud: 'anon' }, { aud: undefined },
    { role: 'service_role' }, { role: undefined }, { exp: 1 }, { exp: undefined },
    { session_id: undefined }, { session_id: 'invalid' }, { is_anonymous: true }, { sub: [USER_ID] },
  ])('rejects invalid signed claims %j before any paid work', async (override) => {
    const run = await check(await signed(override))
    expect(run.response.status).toBe(401)
    expect(run.applyRateLimit).not.toHaveBeenCalled()
    expect(run.next).not.toHaveBeenCalled()
    expect(run.context.data.userId).toBeUndefined()
  })

  it('rejects unsupported symmetric algorithms without fetching keys', async () => {
    const fetchKeys = vi.fn()
    vi.stubGlobal('fetch', fetchKeys)
    expect((await check(await signed({}, 'HS512'))).response.status).toBe(401)
    expect(fetchKeys).not.toHaveBeenCalled()
  })
})

describe('environment-specific API CORS', () => {
  it.each(['https://burillab.com', 'https://app.buril-lab.local', 'capacitor://app.buril-lab.local'])('allows the production origin %s', (origin) => {
    expect(isAllowedCorsOrigin(origin, production)).toBe(true)
  })

  it.each([
    'https://localhost', 'http://localhost:5173', 'http://127.0.0.1:8788',
    'https://buril-lab.pages.dev', 'https://d2898282.buril-lab.pages.dev',
    'https://staging.burillab.com', 'https://buril-lab-staging.pages.dev',
    'https://attacker.pages.dev', 'https://burillab.com.evil.test',
    'https://burillab.com:8443', 'https://burillab.com/', 'null', null,
    'capacitor://localhost', 'capacitor://app.buril-lab.local.evil.test',
    'capacitor://app.buril-lab.local/', 'http://app.buril-lab.local',
  ])('rejects %s in production', (origin) => {
    expect(isAllowedCorsOrigin(origin, production)).toBe(false)
  })

  it('isolates Staging and makes local origins opt-in to local development', () => {
    const staging = { APP_ENVIRONMENT: 'staging' }
    expect(isAllowedCorsOrigin('https://staging.burillab.com', staging)).toBe(true)
    expect(isAllowedCorsOrigin('https://123e4567.buril-lab-staging.pages.dev', staging)).toBe(true)
    expect(isAllowedCorsOrigin('capacitor://app.buril-lab.local', staging)).toBe(true)
    expect(isAllowedCorsOrigin('https://feature.buril-lab-staging.pages.dev', staging)).toBe(false)
    expect(isAllowedCorsOrigin('https://burillab.com', staging)).toBe(false)
    expect(isAllowedCorsOrigin('http://localhost:5173', staging)).toBe(false)
    expect(isAllowedCorsOrigin('http://localhost:5173', { APP_ENVIRONMENT: 'development' })).toBe(true)
    expect(isAllowedCorsOrigin('http://localhost:5173', {})).toBe(false)
    expect(isAllowedCorsOrigin('capacitor://app.buril-lab.local', {})).toBe(false)
  })
})

describe('API response boundary', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })
  afterEach(() => { vi.restoreAllMocks() })

  it.each(['/api/chemicals/regulations-batch/', '/api/analytics/user-delete/', '/api/analytics/user-delete'])(
    'authenticates the canonical route before parsing %s', async (path) => {
      const run = setup(path, 'POST')
      expect((await run.handler(run.context)).status).toBe(401)
      expect(run.applyRateLimit).not.toHaveBeenCalled()
      expect(run.next).not.toHaveBeenCalled()
    },
  )

  it('protects mixed-case cabinet route matches with the same authentication policy', async () => {
    const run = setup(`/api/Cabinets/${USER_ID}/image`, 'POST')
    expect((await run.handler(run.context)).status).toBe(401)
    expect(run.next).not.toHaveBeenCalled()
  })

  it('overrides cache headers on authenticated GET responses', async () => {
    const run = setup('/api/reagents/handling-draft', 'GET', { Authorization: 'Bearer fixture-token' })
    run.next.mockResolvedValue(Response.json({}, { headers: { 'Cache-Control': 'public, max-age=600' } }))
    expect((await run.handler(run.context)).headers.get('Cache-Control')).toBe('no-store')
  })

  it('stops a replaced production version from serving the API at its own address', async () => {
    const serve = async (origin: string, env: { APP_ENVIRONMENT: string }) => {
      const run = setup()
      const request = new Request(`${origin}/api/chemicals/suggest`)
      const response = await run.handler({ ...run.context, request, env })
      return { status: response.status, handled: run.next.mock.calls.length }
    }
    for (const environment of ['production', 'production-preview-disabled']) {
      const env = { APP_ENVIRONMENT: environment }
      expect(await serve('https://d2898282.buril-lab.pages.dev', env)).toEqual({ status: 404, handled: 0 })
      expect(await serve('https://burillab.com', env)).toEqual({ status: 200, handled: 1 })
      expect(await serve('https://buril-lab.pages.dev', env)).toEqual({ status: 200, handled: 1 })
    }
    // Staging is closed to the public and tests each version at its own address.
    expect(await serve('https://123e4567.buril-lab-staging.pages.dev', { APP_ENVIRONMENT: 'staging' }))
      .toEqual({ status: 200, handled: 1 })
  })

  it('returns JSON 404 before auth, Redis, or the SPA fallback', async () => {
    const { handler, context, next, applyRateLimit } = setup('/api/missing')
    const response = await handler(context)
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'API_NOT_FOUND' })
    expect(next).not.toHaveBeenCalled()
    expect(applyRateLimit).not.toHaveBeenCalled()
    expect(response.headers.get('X-Request-ID')).toBe(context.data.requestId)
  })

  it('returns JSON 405 with Allow before invoking a method-specific route', async () => {
    const { handler, context, next, applyRateLimit } = setup('/api/voice/query', 'GET')
    const response = await handler(context)
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST, OPTIONS')
    expect(await response.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED' })
    expect(next).not.toHaveBeenCalled()
    expect(applyRateLimit).not.toHaveBeenCalled()
  })

  it('routes the machine-only deletion processor without treating its secret as a user JWT', async () => {
    const run = setup('/api/internal/deletions/process', 'POST', {
      Authorization: 'Bearer purpose-specific-scheduler-secret',
      'Content-Length': '0',
    })
    const response = await run.handler(run.context)
    expect(response.status).toBe(200)
    expect(run.next).toHaveBeenCalledOnce()
    expect(run.verifyToken).not.toHaveBeenCalled()
    expect(run.applyRateLimit).not.toHaveBeenCalled()
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Request-ID')).toBe(run.context.data.requestId)
  })

  it('rejects any body on the machine-only deletion processor route', async () => {
    const run = setup('/api/internal/deletions/process', 'POST', {
      Authorization: 'Bearer purpose-specific-scheduler-secret',
    })
    run.context.request = new Request('https://burillab.com/api/internal/deletions/process', {
      method: 'POST', body: 'x',
      headers: { Authorization: 'Bearer purpose-specific-scheduler-secret' },
    })
    const response = await run.handler(run.context)
    expect(response.status).toBe(413)
    expect(run.next).not.toHaveBeenCalled()
    expect(run.verifyToken).not.toHaveBeenCalled()
    expect(run.applyRateLimit).not.toHaveBeenCalled()
  })

  it.each(['https://app.buril-lab.local', 'capacitor://app.buril-lab.local'])(
    'answers native preflight for %s without passing it to Redis', async (origin) => {
      const allowed = setup('/api/voice/query', 'OPTIONS', { Origin: origin })
      const response = await allowed.handler(allowed.context)
      expect(response.status).toBe(204)
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS')
      expect(allowed.applyRateLimit).not.toHaveBeenCalled()
      const denied = setup('/api/voice/query', 'OPTIONS', { Origin: 'http://localhost:5173' })
      const rejection = await denied.handler(denied.context)
      expect(rejection.status).toBe(403)
      expect(rejection.headers.has('Access-Control-Allow-Origin')).toBe(false)
      expect(denied.next).not.toHaveBeenCalled()
    },
  )

  it('keeps API security headers on unauthenticated responses', async () => {
    const { handler, context, next } = setup('/api/admin/feedback/list', 'POST')
    const response = await handler(context)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=31536000')
    expect(response.headers.get('X-Request-ID')).toMatch(/^[0-9a-f-]{36}$/)
    expect(next).not.toHaveBeenCalled()
  })

  it('does not trust a submitted request ID or a downstream wildcard CORS header', async () => {
    const run = setup('/api/chemicals/suggest', 'GET', { 'X-Request-ID': 'client-controlled' })
    run.next.mockResolvedValue(new Response('{}', { headers: { 'Access-Control-Allow-Origin': '*', Vary: 'Accept-Encoding' } }))
    const response = await run.handler(run.context)
    expect(response.headers.get('X-Request-ID')).not.toBe('client-controlled')
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false)
    expect(response.headers.get('Vary')).toBe('Accept-Encoding, Origin')
  })

  it('clones immutable response headers before adding rate-limit headers', async () => {
    const run = setup()
    run.next.mockResolvedValue(Response.redirect('https://burillab.com/help'))
    const response = await run.handler(run.context)
    expect(response.status).toBe(302)
    expect(response.headers.get('X-RateLimit-Limit')).toBe('10')
  })

  it.each([
    '/api/admin/feedback/list', '/api/ai/classify', '/api/gemini/scan-label', '/api/agent/query', '/api/agent/mode',
    '/api/voice/query', '/api/account/delete', '/api/analytics/guest-delete', '/api/labs/join', '/api/labs/delete',
  ])('fails closed on Redis failure for %s', async (path) => {
    const run = setup(path, 'POST', { Authorization: 'Bearer fixture-token' })
    run.applyRateLimit.mockRejectedValue(new Error('redis internal detail token=never-expose'))
    const response = await run.handler(run.context)
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(await response.text()).not.toContain('never-expose')
    expect(run.next).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('never-expose')
  })

  it('treats Upstash success:true timeout as an unavailable limiter', async () => {
    const run = setup('/api/voice/query', 'POST', { Authorization: 'Bearer fixture-token' })
    run.applyRateLimit.mockResolvedValue({ success: true, reason: 'timeout', limit: 0, remaining: 0, reset: 0 })
    const response = await run.handler(run.context)
    expect(response.status).toBe(503)
    expect(run.next).not.toHaveBeenCalled()
  })

  it('retains best-effort non-sensitive search telemetry during a limiter outage', async () => {
    const run = setup('/api/analytics/search-event', 'POST')
    run.applyRateLimit.mockRejectedValue(new Error('offline'))
    expect((await run.handler(run.context)).status).toBe(200)
    expect(run.next).toHaveBeenCalledTimes(1)
  })

  it('uses a separate authenticated admin bucket', async () => {
    const run = setup('/api/admin/feedback/list', 'POST', { Authorization: 'Bearer fixture-token' })
    await run.handler(run.context)
    expect(run.applyRateLimit).toHaveBeenCalledWith(production, 'ADMIN', USER_ID, { count: 20, window: '1 m' })
  })

  it('returns 429 with retry seconds and never runs the handler', async () => {
    const run = setup()
    run.applyRateLimit.mockResolvedValue({ success: false, limit: 10, remaining: 0, reset: Date.now() + 30_000 })
    const response = await run.handler(run.context)
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' })
    expect(run.next).not.toHaveBeenCalled()
  })

  it('gives every route that calls a paid provider a daily allowance per person', async () => {
    const paidRoutes = KNOWN_EXACT_API_ROUTES.filter((route) => /^\/api\/(?:ai|gemini|voice)\//.test(route))
    expect(paidRoutes).toHaveLength(10)
    for (const route of paidRoutes) expect(resolvePaidDailyLimit(route)?.count, route).toBeGreaterThanOrEqual(500)
    expect(resolvePaidDailyLimit('/api/gemini/scan-label')).toEqual(resolvePaidDailyLimit('/api/ai/scan-label'))
    expect(resolvePaidDailyLimit('/api/chemicals/enrich')).toBeNull()

    const run = setup('/api/gemini/scan-label', 'POST', { Authorization: 'Bearer fixture-token' })
    expect((await run.handler(run.context)).status).toBe(200)
    expect(run.applyRateLimit.mock.calls.map((call) => call.slice(1))).toEqual([
      ['AI', `/api/ai/scan-label:${USER_ID}`, { count: 1_000, window: '1 d', extra: true }],
      ['AI', USER_ID, { count: 10, window: '1 m' }],
    ])
  })

  it('stops a script at the daily allowance but never turns a person away when that check is down', async () => {
    const reset = Date.now() + 3_600_000
    const allowed = { success: true, limit: 10, remaining: 9, reset }
    const answerDaily = (daily: () => Promise<unknown>) => {
      const run = setup('/api/ai/classify', 'POST', { Authorization: 'Bearer fixture-token' })
      run.applyRateLimit.mockImplementation(async (...args: unknown[]) => (
        (args[3] as { window: string }).window === '1 d' ? daily() : allowed
      ))
      return run
    }

    const spent = answerDaily(async () => ({ success: false, limit: 1_000, remaining: 0, reset }))
    const refusal = await spent.handler(spent.context)
    expect(refusal.status).toBe(429)
    expect(Number(refusal.headers.get('Retry-After'))).toBeGreaterThan(3_000)
    expect(spent.next).not.toHaveBeenCalled()

    for (const daily of [
      async () => { throw new Error('offline') },
      async () => ({ success: true, reason: 'timeout', limit: 0, remaining: 0, reset: 0 }),
    ]) {
      const run = answerDaily(daily)
      const response = await run.handler(run.context)
      expect(response.status).toBe(200)
      expect(response.headers.get('X-RateLimit-Limit')).toBe('10')
    }
  })

  it('meters guest analytics by network, because a guest chooses their own subject', async () => {
    const subjects = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    const metered = []
    for (const subject of subjects) {
      const run = setup('/api/analytics/search-event', 'POST', {
        'cf-connecting-ip': '203.0.113.7', 'X-Buril-Guest-Subject': subject,
      })
      expect((await run.handler(run.context)).status).toBe(200)
      metered.push(run.applyRateLimit.mock.calls.map((call) => call[2]))
    }
    const network = 'network:/api/analytics/search-event:203.0.113.7'
    expect(metered).toEqual(subjects.map((subject) => [network, `guest:${subject}`]))

    // Another guest's searches never use up the allowance for deleting one's own history.
    const removal = setup('/api/analytics/guest-delete', 'POST', { 'cf-connecting-ip': '203.0.113.7' })
    await removal.handler(removal.context)
    expect(removal.applyRateLimit.mock.calls[0][2]).toBe('network:/api/analytics/guest-delete:203.0.113.7')
  })

  it('refuses a guest whose network is over its limit even with an unused subject', async () => {
    const run = setup('/api/analytics/search-event', 'POST', { 'cf-connecting-ip': '203.0.113.7' })
    run.applyRateLimit.mockImplementation(async (...args: unknown[]) => ({
      success: !String(args[2]).startsWith('network:'), limit: 120, remaining: 0, reset: Date.now() + 60_000,
    }))
    expect((await run.handler(run.context)).status).toBe(429)
    expect(run.next).not.toHaveBeenCalled()
  })

  it('meters an IPv6 guest by /64 as well, with room for others on the same network', async () => {
    const addresses = ['2001:db8:1:2::1', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2:3:4:5:6']
    expect(new Set(addresses.map(guestNetwork))).toEqual(new Set(['2001:db8:1:2::/64']))
    expect(guestNetwork('2001:db8:1:3::1')).not.toBe(guestNetwork(addresses[0]))
    expect(guestNetwork('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(guestNetwork('::1')).toBe('0:0:0:0::/64')
    expect(guestNetwork('203.0.113.7')).toBe('203.0.113.7')

    const guest = setup('/api/chemicals/enrich', 'POST', { 'cf-connecting-ip': addresses[0] })
    await guest.handler(guest.context)
    expect(guest.applyRateLimit.mock.calls.map((call) => call.slice(1))).toEqual([
      ['CHEMICALS', 'network:/api/chemicals/enrich:2001:db8:1:2::/64', { count: 80, window: '1 m', extra: true }],
      ['CHEMICALS', addresses[0], { count: 8, window: '1 m' }],
    ])

    // An IPv4 guest and a signed-in person keep exactly the one check they had.
    for (const headers of [
      { 'cf-connecting-ip': '203.0.113.7' },
      { 'cf-connecting-ip': addresses[0], Authorization: 'Bearer fixture-token' },
    ]) {
      const run = setup('/api/chemicals/enrich', 'POST', headers as Record<string, string>)
      await run.handler(run.context)
      expect(run.applyRateLimit).toHaveBeenCalledTimes(1)
    }
  })

  it('does not retry a failing handler or expose its internal exception', async () => {
    const run = setup()
    run.next.mockRejectedValue(new Error('database password=never-expose'))
    const response = await run.handler(run.context)
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'The service is temporarily unavailable.', code: 'INTERNAL_ERROR' })
    expect(run.next).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('never-expose')
  })

  it('rejects a verified token whose subject is not a user UUID', async () => {
    const run = setup('/api/admin/feedback/list', 'POST', { Authorization: 'Bearer fixture-token' })
    run.verifyToken.mockResolvedValue({ sub: 'not-a-user-uuid' })
    expect((await run.handler(run.context)).status).toBe(401)
    expect(run.next).not.toHaveBeenCalled()
  })

  it.each([
    '/api/ai/scan-label', '/api/gemini/scan-label', '/api/voice/transcribe',
    '/api/voice/query', '/api/voice/speak', '/api/admin/analytics/export',
    '/api/analytics/search-event', '/api/chemicals/enrich', '/api/agent/query',
  ])('rejects a declared oversized body for %s before its parser runs', async (path) => {
    const limit = getApiRequestBodyLimit(resolveApiRoutePolicy(path)!)
    const run = setup(path, 'POST', { Authorization: 'Bearer fixture-token' })
    run.context.request = new Request(`https://burillab.com${path}`, {
      method: 'POST', body: '{}',
      headers: { Authorization: 'Bearer fixture-token', 'Content-Length': String(limit + 1) },
    })
    const readerSpy = vi.spyOn(run.context.request.body!, 'getReader')
    const response = await run.handler(run.context)
    expect(response.status).toBe(413)
    expect(response.headers.get('X-Request-ID')).toBe(run.context.data.requestId)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(readerSpy).not.toHaveBeenCalled()
    expect(run.next).not.toHaveBeenCalled()
  })

  it('enforces the actual body byte limit when the size header is missing', async () => {
    const run = setup('/api/analytics/search-event', 'POST')
    run.context.request = new Request('https://burillab.com/api/analytics/search-event', {
      method: 'POST', body: 'x'.repeat(32 * 1024 + 1),
    })
    expect((await run.handler(run.context)).status).toBe(413)
    expect(run.next).not.toHaveBeenCalled()
  })

  it('forwards a size-checked body and preserves its JSON and authorization', async () => {
    const run = setup('/api/voice/speak', 'POST', { Authorization: 'Bearer fixture-token' })
    run.context.request = new Request('https://burillab.com/api/voice/speak', {
      method: 'POST', body: JSON.stringify({ text: '한글' }),
      headers: { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' },
    })
    run.next.mockImplementation(async (forwarded: Request) => {
      expect(forwarded.headers.get('Authorization')).toBe('Bearer fixture-token')
      expect(forwarded.headers.get('Content-Type')).toBe('application/json')
      expect(Number(forwarded.headers.get('Content-Length'))).toBe(new TextEncoder().encode('{"text":"한글"}').length)
      return Response.json(await forwarded.json())
    })
    const response = await run.handler(run.context)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ text: '한글' })
    expect(run.next).toHaveBeenCalledOnce()
  })

  it('does not read an unauthenticated paid request body', async () => {
    const run = setup('/api/voice/speak', 'POST')
    run.context.request = new Request('https://burillab.com/api/voice/speak', { method: 'POST', body: '{}' })
    const readerSpy = vi.spyOn(run.context.request.body!, 'getReader')
    expect((await run.handler(run.context)).status).toBe(401)
    expect(readerSpy).not.toHaveBeenCalled()
    expect(run.next).not.toHaveBeenCalled()
  })
})
