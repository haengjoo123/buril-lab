import { Redis } from '@upstash/redis/cloudflare'
import { Ratelimit } from '@upstash/ratelimit'
import * as jose from 'jose'
import { json } from './_shared/json'
import { readLimitedRequestBytes, RequestBodyError, requestBodyErrorResponse, requestBodyTooLarge } from './_shared/requestBody'
import { getApiRequestBodyLimit, isAllowedApiMethod, resolveApiRoutePolicy, type ApiRoutePolicy } from './_routePolicy'

interface Env {
  UPSTASH_REDIS_REST_URL?: string
  UPSTASH_REDIS_REST_TOKEN?: string
  SUPABASE_JWT_SECRET?: string
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  APP_ENVIRONMENT?: string
}

type PagesContext<E = Env> = {
  request: Request
  env: E
  next: (request?: Request) => Promise<Response>
  params: Record<string, string | string[]>
  data: Record<string, unknown>
}

type PagesFunction<E = Env> = (context: PagesContext<E>) => Response | Promise<Response>

// capacitor.config.ts fixes the hostname; Android uses https and iOS uses
// Capacitor's default scheme. Never allow arbitrary native or localhost origins.
const NATIVE_APP_ORIGINS = new Set([
  'https://app.buril-lab.local',
  'capacitor://app.buril-lab.local',
])
const LOCAL_ORIGIN_PATTERN = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/
const IMMUTABLE_STAGING_ORIGIN_PATTERN = /^https:\/\/[a-f0-9]{8}\.buril-lab-staging\.pages\.dev$/
/**
 * Cloudflare keeps every published version running at its own address, so a version replaced
 * because of a flaw would go on offering that flaw there. The web and native apps only use
 * burillab.com, and buril-lab.pages.dev always serves the current version.
 */
const PRODUCTION_VERSION_HOST_PATTERN = /^[^.]+\.buril-lab\.pages\.dev$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DELETION_PROCESSOR_ROUTE = '/api/internal/deletions/process'

function isProductionEnvironment(env: Env): boolean {
  return env.APP_ENVIRONMENT === 'production' || env.APP_ENVIRONMENT === 'production-preview-disabled'
}

export function isAllowedCorsOrigin(origin: string | null, env: Env): origin is string {
  if (!origin) return false
  if (isProductionEnvironment(env)) {
    return origin === 'https://burillab.com' || NATIVE_APP_ORIGINS.has(origin)
  }
  if (env.APP_ENVIRONMENT === 'staging') {
    return origin === 'https://staging.burillab.com'
      || origin === 'https://buril-lab-staging.pages.dev'
      || NATIVE_APP_ORIGINS.has(origin)
      || IMMUTABLE_STAGING_ORIGIN_PATTERN.test(origin)
  }
  if (env.APP_ENVIRONMENT === 'development' || env.APP_ENVIRONMENT === 'local') {
    return NATIVE_APP_ORIGINS.has(origin) || LOCAL_ORIGIN_PATTERN.test(origin)
  }
  // A missing or unrecognized environment cannot expand cross-origin access.
  return false
}

function mergeVary(current: string | null, value: string): string {
  const values = (current || '').split(',').map((entry) => entry.trim()).filter(Boolean)
  if (!values.some((entry) => entry.toLowerCase() === value.toLowerCase())) values.push(value)
  return values.join(', ')
}

const SENSITIVE_API_PATTERNS = [
  /^\/api\/account\//,
  /^\/api\/cabinets\//,
  /^\/api\/labs\//,
  /^\/api\/admin\//,
  /^\/api\/agent\//,
  /^\/api\/(?:ai|gemini)\//,
  /^\/api\/voice\//,
  /^\/api\/analytics\/(?:guest-delete|user-delete)\/?$/,
] as const

export function isSensitiveApiPath(path: string): boolean {
  return SENSITIVE_API_PATTERNS.some((pattern) => pattern.test(path))
}

function withResponseHeaders(
  response: Response,
  request: Request,
  env: Env,
  policy: ApiRoutePolicy,
  requestId: string,
): Response {
  const headers = new Headers(response.headers)
  const origin = request.headers.get('Origin')
  // A downstream handler must not override this environment's CORS boundary.
  for (const name of [
    'Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials',
    'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers',
    'Access-Control-Expose-Headers', 'Access-Control-Max-Age',
  ]) headers.delete(name)
  headers.set('Vary', mergeVary(headers.get('Vary'), 'Origin'))
  if (isAllowedCorsOrigin(origin, env)) {
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Methods', [...policy.methods, 'OPTIONS'].join(', '))
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Buril-Guest-Subject')
    headers.set('Access-Control-Expose-Headers', 'X-Request-ID, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset')
    headers.set('Access-Control-Max-Age', '86400')
  }
  headers.set('X-Request-ID', requestId)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('X-Frame-Options', 'DENY')
  if (isProductionEnvironment(env)) headers.set('Strict-Transport-Security', 'max-age=31536000')
  if (request.method !== 'GET' || isProtectedApiPath(policy.id) || isSensitiveApiPath(policy.id) || response.status >= 400) {
    headers.set('Cache-Control', 'no-store')
  }
  // Clone headers so upstream Responses with immutable headers are also safe.
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

const supabaseJwksCache = new Map<string, ReturnType<typeof jose.createRemoteJWKSet>>()

const LIMIT_CONFIGS = {
  LABS: {
    user: { count: 30, window: '1 m' },
    ip: { count: 2, window: '1 m' },
    pattern: /^\/api\/labs\//,
  },
  CABINETS: {
    user: { count: 60, window: '1 m' },
    ip: { count: 2, window: '1 m' },
    pattern: /^\/api\/cabinets\//,
  },
  ADMIN: {
    user: { count: 20, window: '1 m' },
    ip: { count: 2, window: '1 m' },
    pattern: /^\/api\/admin\//,
  },
  // Each request may cost one model call; a daily allowance is enforced in the handler as well.
  AGENT: {
    user: { count: 6, window: '1 m' },
    ip: { count: 1, window: '1 m' },
    pattern: /^\/api\/agent\//,
  },
  VOICE: {
    user: { count: 30, window: '1 m' },
    ip: { count: 1, window: '1 m' },
    pattern: /^\/api\/voice\//,
  },
  AI: {
    user: { count: 10, window: '1 m' },
    ip: { count: 5, window: '1 m' },
    pattern: /^\/api\/(?:ai|gemini)\//,
  },
  KOSHA: {
    user: { count: 30, window: '1 m' },
    ip: { count: 5, window: '1 m' },
    pattern: /^\/api\/kosha/,
  },
  CHEMICALS: {
    user: { count: 30, window: '1 m' },
    ip: { count: 8, window: '1 m' },
    pattern: /^\/api\/chemicals\//,
  },
  CHEMICAL_SUGGEST: {
    user: { count: 60, window: '1 m' },
    ip: { count: 20, window: '1 m' },
    pattern: /^\/api\/chemicals\/suggest(?:\/|$)/,
  },
  REAGENTS: {
    user: { count: 20, window: '1 m' },
    ip: { count: 5, window: '1 m' },
    pattern: /^\/api\/reagents\//,
  },
  WASTE: {
    user: { count: 30, window: '1 m' },
    ip: { count: 2, window: '1 m' },
    pattern: /^\/api\/waste\//,
  },
  ANALYTICS: {
    user: { count: 120, window: '1 m' },
    ip: { count: 120, window: '1 m' },
    pattern: /^\/api\/analytics\//,
  },
} as const

/**
 * Provider calls that cost money, per signed-in person and route in one day. Each value is several
 * times a full day of real work (labelling a whole stock room, importing a long ledger), so only a
 * script running on an account reaches it. Agent mode keeps its own daily allowance.
 */
const PAID_DAILY_LIMITS: Readonly<Record<string, number>> = {
  '/api/ai/classify': 1_000,
  '/api/ai/scan-label': 1_000,
  '/api/ai/inventory-import': 1_000,
  '/api/ai/disposal-guide': 500,
  '/api/voice/query': 1_000,
  '/api/voice/transcribe': 500,
  '/api/voice/speak': 500,
}

/** Room for the other guests of a shared network when one IPv6 /64 is metered as a whole. */
const GUEST_NETWORK_FACTOR = 10

type RateLimitCategory = keyof typeof LIMIT_CONFIGS
/** `extra` marks a limit that runs beside the main one and is skipped when it cannot answer. */
type RateLimitConfig = { count: number; window: '1 m' | '1 d'; extra?: true }
type RateLimitResult = {
  success: boolean
  limit: number
  remaining: number
  reset: number
  reason?: string
}

const PROTECTED_API_PATTERNS = [
  /^\/api\/account\//,
  /^\/api\/cabinets\//,
  /^\/api\/labs\//,
  /^\/api\/admin\//,
  /^\/api\/agent\//,
  /^\/api\/ai\//,
  /^\/api\/gemini\//,
  /^\/api\/voice\//,
  /^\/api\/reagents\//,
  /^\/api\/waste\//,
  /^\/api\/chemicals\/regulations-batch\/?$/,
  /^\/api\/analytics\/user-delete\/?$/,
] as const

export function isProtectedApiPath(path: string): boolean {
  return PROTECTED_API_PATTERNS.some((pattern) => pattern.test(path))
}

export function resolveRateLimitCategory(path: string): RateLimitCategory | null {
  if (LIMIT_CONFIGS.CABINETS.pattern.test(path)) return 'CABINETS'
  if (LIMIT_CONFIGS.LABS.pattern.test(path)) return 'LABS'
  if (LIMIT_CONFIGS.ADMIN.pattern.test(path)) return 'ADMIN'
  if (LIMIT_CONFIGS.AGENT.pattern.test(path)) return 'AGENT'
  if (LIMIT_CONFIGS.VOICE.pattern.test(path)) return 'VOICE'
  if (LIMIT_CONFIGS.AI.pattern.test(path)) return 'AI'
  if (LIMIT_CONFIGS.KOSHA.pattern.test(path)) return 'KOSHA'
  if (LIMIT_CONFIGS.CHEMICAL_SUGGEST.pattern.test(path)) return 'CHEMICAL_SUGGEST'
  if (LIMIT_CONFIGS.CHEMICALS.pattern.test(path)) return 'CHEMICALS'
  if (LIMIT_CONFIGS.REAGENTS.pattern.test(path)) return 'REAGENTS'
  if (LIMIT_CONFIGS.WASTE.pattern.test(path)) return 'WASTE'
  if (LIMIT_CONFIGS.ANALYTICS.pattern.test(path)) return 'ANALYTICS'
  return null
}

/** The Android 1.0.4 compatibility routes share the allowance of the route they forward to. */
export function resolvePaidDailyLimit(path: string): { route: string; count: number } | null {
  const route = path.replace(/^\/api\/gemini\//, '/api/ai/')
  const count = PAID_DAILY_LIMITS[route]
  return count ? { route, count } : null
}

/**
 * The network behind a guest address. An IPv6 customer holds at least a whole /64 and can use a new
 * address for every request, so a limit on the single address alone would never be reached.
 */
export function guestNetwork(address: string): string {
  if (!address.includes(':') || address.includes('.')) return address
  const [head, tail] = address.toLowerCase().split('%')[0].split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : []
    while (groups.length + rest.length < 8) groups.push('0')
    groups.push(...rest)
  }
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

export function shouldFailClosedOnRateLimitError(path: string, category: RateLimitCategory | null): boolean {
  return isProtectedApiPath(path) || isSensitiveApiPath(path)
    || (category !== null && category !== 'ANALYTICS')
}

function getSupabaseJwks(issuer: string) {
  let jwks = supabaseJwksCache.get(issuer)
  if (!jwks) {
    jwks = jose.createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))
    supabaseJwksCache.set(issuer, jwks)
  }
  return jwks
}

async function verifySupabaseToken(token: string, env: Env) {
  const url = env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim()
  if (!url) throw new Error('Supabase issuer is not configured.')
  const issuer = `${url.replace(/\/+$/, '')}/auth/v1`
  const options = { issuer, audience: 'authenticated', requiredClaims: ['exp', 'sub', 'role', 'session_id'] }
  const { alg } = jose.decodeProtectedHeader(token)
  // Keep legacy projects working without letting the token select its issuer or key source.
  let payload: jose.JWTPayload
  if (alg === 'HS256' && env.SUPABASE_JWT_SECRET) {
    const key = new TextEncoder().encode(env.SUPABASE_JWT_SECRET)
    payload = (await jose.jwtVerify(token, key, { ...options, algorithms: ['HS256'] })).payload
  } else if (alg === 'ES256' || alg === 'RS256') {
    payload = (await jose.jwtVerify(token, getSupabaseJwks(issuer), { ...options, algorithms: ['ES256', 'RS256'] })).payload
  } else {
    throw new Error('Unsupported token signing method.')
  }
  if (payload.role !== 'authenticated' || payload.is_anonymous === true
    || typeof payload.session_id !== 'string' || !UUID_PATTERN.test(payload.session_id)) {
    throw new Error('A signed-in user session is required.')
  }
  return payload
}

async function applyUpstashRateLimit(
  env: Env,
  category: RateLimitCategory | null,
  identifier: string,
  config: RateLimitConfig,
): Promise<RateLimitResult> {
  const url = env.UPSTASH_REDIS_REST_URL?.trim()
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim()
  if (!url || !token) throw new Error('Rate limiting is not configured.')
  const daily = config.window === '1 d'
  const ratelimit = new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: daily
      ? Ratelimit.fixedWindow(config.count, config.window)
      : Ratelimit.slidingWindow(config.count, config.window),
    prefix: `@upstash/ratelimit/${category || 'GLOBAL'}${daily ? '_DAILY' : ''}`,
    timeout: config.extra ? 1_000 : 3_000,
    analytics: false,
  })
  return ratelimit.limit(identifier)
}

interface MiddlewareDependencies {
  verifyToken?: typeof verifySupabaseToken
  applyRateLimit?: typeof applyUpstashRateLimit
}

function safeLog(event: string, fields: Record<string, string | null>): void {
  // Do not log JWTs, IP addresses, user identifiers, or raw provider errors.
  console.error(JSON.stringify({ event, ...fields }))
}

export function createApiMiddleware(dependencies: MiddlewareDependencies = {}): PagesFunction<Env> {
  const verifyToken = dependencies.verifyToken || verifySupabaseToken
  const applyRateLimit = dependencies.applyRateLimit || applyUpstashRateLimit
  return async (context) => {
    const { request, env, next } = context
    const { hostname, pathname: path } = new URL(request.url)
    if (path !== '/api' && !path.startsWith('/api/')) return next()

    const requestId = crypto.randomUUID()
    context.data.requestId = requestId
    const policy = resolveApiRoutePolicy(path)
    const respond = (response: Response) => withResponseHeaders(
      response, request, env, policy || { id: 'unknown', methods: [] }, requestId,
    )
    if (!policy || (isProductionEnvironment(env) && PRODUCTION_VERSION_HOST_PATTERN.test(hostname))) {
      return respond(json({ error: 'API route was not found.', code: 'API_NOT_FOUND' }, { status: 404 }))
    }
    const origin = request.headers.get('Origin')
    if (origin && !isAllowedCorsOrigin(origin, env)) {
      return respond(json({ error: 'This request origin is not allowed.', code: 'ORIGIN_NOT_ALLOWED' }, { status: 403 }))
    }
    if (request.method === 'OPTIONS') return respond(new Response(null, { status: 204 }))
    if (!isAllowedApiMethod(policy, request.method)) {
      return respond(json({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, {
        status: 405, headers: { Allow: [...policy.methods, 'OPTIONS'].join(', ') },
      }))
    }

    // This machine-only route authenticates a purpose-specific Scheduler
    // secret in its handler. It must not be interpreted as a user Supabase JWT
    // or depend on Upstash before it can fail closed and disable intake.
    if (policy.id === DELETION_PROCESSOR_ROUTE) {
      try {
        const bytes = await readLimitedRequestBytes(request, getApiRequestBodyLimit(policy))
        if (bytes.byteLength !== 0) throw requestBodyTooLarge()
        return respond(await next(new Request(request, { body: null })))
      } catch (error) {
        if (error instanceof RequestBodyError) return respond(requestBodyErrorResponse(error))
        safeLog('api_handler_failed', { requestId, route: policy.id, category: null })
        return respond(json({ error: 'The service is temporarily unavailable.', code: 'INTERNAL_ERROR' }, { status: 500 }))
      }
    }

    // Evaluation uses a short-lived, public-key grant, never a Supabase JWT.
    if (policy.id === '/api/internal/decisions/evaluate') {
      if (env.APP_ENVIRONMENT !== 'staging' && !(env.APP_ENVIRONMENT === 'production'
        && new URL(request.url).origin === 'https://burillab.com')) return respond(json({ code: 'NOT_FOUND' }, { status: 404 }))
      try {
        const bytes = await readLimitedRequestBytes(request, getApiRequestBodyLimit(policy))
        return respond(await next(new Request(request, { body: bytes })))
      } catch (error) {
        if (error instanceof RequestBodyError) return respond(requestBodyErrorResponse(error))
        return respond(json({ code: 'INTERNAL_ERROR' }, { status: 500 }))
      }
    }

    const clientAddress = request.headers.get('cf-connecting-ip') || 'anonymous'
    let identifier = clientAddress
    let isUser = false
    let authVerificationFailed = false
    const authHeader = request.headers.get('Authorization')
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const payload = await verifyToken(authHeader.substring(7), env)
        if (typeof payload.sub === 'string' && UUID_PATTERN.test(payload.sub)) {
          identifier = payload.sub
          isUser = true
          context.data.userId = payload.sub
        } else {
          authVerificationFailed = true
        }
      } catch {
        safeLog('api_auth_verification_failed', { requestId, route: policy.id })
        authVerificationFailed = true
      }
    }
    // Always authorize and meter the same canonical route that selected the handler.
    if (!isUser && LIMIT_CONFIGS.ANALYTICS.pattern.test(policy.id)) {
      const guestSubject = request.headers.get('X-Buril-Guest-Subject')
      identifier = guestSubject && UUID_PATTERN.test(guestSubject)
        ? `guest:${guestSubject.toLowerCase()}` : 'analytics-guest-unidentified'
    }
    if (isProtectedApiPath(policy.id) && !isUser) {
      return respond(json({
        error: authVerificationFailed ? 'Invalid authentication token.' : 'Authentication is required.',
        code: authVerificationFailed ? 'INVALID_AUTH_TOKEN' : 'AUTH_REQUIRED',
      }, { status: 401 }))
    }

    const category = resolveRateLimitCategory(policy.id)
    const config: RateLimitConfig = category
      ? (isUser ? LIMIT_CONFIGS[category].user : LIMIT_CONFIGS[category].ip)
      : { count: 50, window: '1 m' }
    // These run beside the main check, so they add no waiting, and the main check still holds when
    // one of them cannot answer, so an outage here never turns anyone away.
    const extraChecks: Array<Promise<RateLimitResult | null>> = []
    const addExtraCheck = (subject: string, count: number, window: RateLimitConfig['window']) => {
      extraChecks.push(applyRateLimit(env, category, subject, { count, window, extra: true }).catch(() => {
        safeLog('api_extra_limit_unavailable', { requestId, route: policy.id, category })
        return null
      }))
    }
    // A guest picks their own analytics subject and can change IPv6 address at will, so the network
    // they come from is metered too. Each route has its own allowance: one guest's searches never
    // stand in the way of another guest deleting their history.
    const network = isUser ? identifier : guestNetwork(clientAddress)
    if (network !== identifier) {
      addExtraCheck(`network:${policy.id}:${network}`,
        category === 'ANALYTICS' ? config.count : config.count * GUEST_NETWORK_FACTOR, config.window)
    }
    const paidDailyLimit = isUser ? resolvePaidDailyLimit(policy.id) : null
    if (paidDailyLimit) addExtraCheck(`${paidDailyLimit.route}:${identifier}`, paidDailyLimit.count, '1 d')

    let rateLimit: RateLimitResult | null = null
    try {
      rateLimit = await applyRateLimit(env, category, identifier, config)
      // Upstash reports its timeout as success:true, not as a rejected promise.
      // Treat that outcome as an unavailable limiter before any paid/sensitive work.
      if (rateLimit.reason === 'timeout') throw new Error('Rate limiter timed out.')
    } catch {
      rateLimit = null
      safeLog('api_rate_limit_unavailable', { requestId, route: policy.id, category })
      if (shouldFailClosedOnRateLimitError(policy.id, category)) {
        return respond(json({
          error: 'Request limiting is temporarily unavailable.', code: 'RATE_LIMIT_UNAVAILABLE',
        }, { status: 503, headers: { 'Retry-After': '60' } }))
      }
    }
    if (!rateLimit || rateLimit.success) {
      rateLimit = (await Promise.all(extraChecks)).find((result) => result && !result.success) || rateLimit
    }
    if (rateLimit && !rateLimit.success) {
      const retryAfterSeconds = Math.max(1, Math.ceil((rateLimit.reset - Date.now()) / 1_000))
      return respond(json({
        error: 'Too many requests. Please try again later.', code: 'RATE_LIMITED', retryAfterSeconds,
      }, { status: 429, headers: {
        'Retry-After': retryAfterSeconds.toString(),
        'X-RateLimit-Limit': rateLimit.limit.toString(),
        'X-RateLimit-Remaining': rateLimit.remaining.toString(),
        'X-RateLimit-Reset': rateLimit.reset.toString(),
      } }))
    }

    let response: Response
    try {
      if (request.method === 'POST') {
        // Auth and rate limiting run first. Downstream JSON/multipart parsers only
        // receive a size-checked body, including when Content-Length was absent.
        const bytes = await readLimitedRequestBytes(request, getApiRequestBodyLimit(policy))
        const headers = new Headers(request.headers)
        headers.delete('Transfer-Encoding')
        headers.set('Content-Length', String(bytes.byteLength))
        response = respond(await next(new Request(request, {
          body: bytes.byteLength ? bytes : null, headers,
        })))
      } else {
        response = respond(await next())
      }
    } catch (error) {
      if (error instanceof RequestBodyError) return respond(requestBodyErrorResponse(error))
      safeLog('api_handler_failed', { requestId, route: policy.id, category })
      return respond(json({ error: 'The service is temporarily unavailable.', code: 'INTERNAL_ERROR' }, { status: 500 }))
    }
    if (rateLimit) {
      response.headers.set('X-RateLimit-Limit', rateLimit.limit.toString())
      response.headers.set('X-RateLimit-Remaining', rateLimit.remaining.toString())
      response.headers.set('X-RateLimit-Reset', rateLimit.reset.toString())
    }
    return response
  }
}

export const onRequest = createApiMiddleware()
