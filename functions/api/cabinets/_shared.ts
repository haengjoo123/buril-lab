import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { internalErrorResponse } from '../_shared/json'
import { supabaseAnonKey, supabaseUrl, type SupabaseEnv } from '../_shared/supabaseEnv'
import { bearerJwtHeader, bufferUpstreamResponse, noStoreJson as photoResponse, signedInUser, unauthenticatedResponse } from '../_shared/userRequest'
import { isUuid } from '../_shared/validation'

export const CABINET_PHOTO_MAX_BYTES = 2 * 1024 * 1024
export const CABINET_PHOTO_SIGNED_URL_SECONDS = 60 * 60
export const CABINET_PHOTO_UPSTREAM_TIMEOUT_MS = 20_000
const UPSTREAM_RESPONSE_BYTES = 512 * 1024

export type CabinetPhotoEnv = SupabaseEnv

export interface CabinetPhotoContext {
  request: Request
  env: CabinetPhotoEnv
  data?: Record<string, unknown>
  params?: Record<string, string | string[]>
}

export type CabinetPhotoAdmin = SupabaseClient

export { photoResponse }

export function boundedCabinetPhotoFetch(
  rawOrigin: string,
  signal: AbortSignal,
  allowedPrefixes: readonly string[],
  maxRequests: number,
): typeof fetch {
  const origin = new URL(rawOrigin).origin
  let requests = 0
  return async (input, init) => {
    if (signal.aborted || ++requests > maxRequests) throw new Error('CABINET_PHOTO_REQUEST_REFUSED')
    const target = new URL(input instanceof Request ? input.url : input.toString())
    if (target.origin !== origin || target.username || target.password || target.hash
      || !allowedPrefixes.some((prefix) => target.pathname.startsWith(prefix))) {
      throw new Error('CABINET_PHOTO_TARGET_REFUSED')
    }
    const upstream = await fetch(input, { ...init, signal, redirect: 'manual' })
    return bufferUpstreamResponse(upstream, signal, UPSTREAM_RESPONSE_BYTES, 'CABINET_PHOTO_RESPONSE_REFUSED')
  }
}

export async function runCabinetPhotoRequest(
  context: CabinetPhotoContext,
  handler: (session: { userId: string; admin: CabinetPhotoAdmin; signal: AbortSignal; origin: string }) => Promise<Response>,
): Promise<Response> {
  const authHeader = bearerJwtHeader(context.request)
  if (!authHeader) return unauthenticatedResponse()
  const origin = supabaseUrl(context.env)
  const anonKey = supabaseAnonKey(context.env)
  const serviceKey = context.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!origin || !anonKey || !serviceKey) {
    return photoResponse({ error: 'Cabinet photo service is unavailable.', code: 'PHOTO_SERVICE_UNAVAILABLE' }, 503)
  }
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('INVALID_ORIGIN')
  } catch {
    return photoResponse({ error: 'Cabinet photo service is unavailable.', code: 'PHOTO_SERVICE_UNAVAILABLE' }, 503)
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('CABINET_PHOTO_TIMEOUT')) },
      CABINET_PHOTO_UPSTREAM_TIMEOUT_MS)
  })
  const run = async (): Promise<Response> => {
    const userClient = createClient(origin, anonKey, {
      global: { headers: { Authorization: authHeader },
        fetch: boundedCabinetPhotoFetch(origin, controller.signal, ['/auth/v1/'], 1) },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
    const { data, error } = await userClient.auth.getUser(authHeader.slice(7))
    if (controller.signal.aborted) throw new Error('CABINET_PHOTO_TIMEOUT')
    const session = signedInUser(data.user, error, context.data?.userId, 'cabinets.photo.authentication')
    if ('response' in session) return session.response
    const admin = createClient(origin, serviceKey, {
      global: { fetch: boundedCabinetPhotoFetch(origin, controller.signal,
        ['/rest/v1/', '/storage/v1/'], 10) },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
    return handler({ userId: session.userId.toLowerCase(), admin, signal: controller.signal, origin })
  }
  try { return await Promise.race([run(), deadline]) }
  catch { return internalErrorResponse('cabinets.photo', null, 503) }
  finally { clearTimeout(timer); controller.abort() }
}

export function isWebp(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
}

export function validPhotoPath(path: unknown, cabinetId: string): path is string {
  if (typeof path !== 'string' || path.length > 1024 || !isUuid(cabinetId)) return false
  const match = new RegExp(`^(?:labs|users)/([0-9a-f-]{36})/cabinets/(${cabinetId})/([0-9a-f-]{36})\\.webp$`, 'i').exec(path)
  return Boolean(match && isUuid(match[1]) && isUuid(match[2]) && isUuid(match[3]))
}

export function validPhotoPrefix(prefix: unknown, cabinetId: string): prefix is string {
  if (typeof prefix !== 'string' || prefix.length > 512 || !isUuid(cabinetId)) return false
  const match = new RegExp(`^(?:labs|users)/([0-9a-f-]{36})/cabinets/(${cabinetId})$`, 'i').exec(prefix)
  return Boolean(match && isUuid(match[1]) && isUuid(match[2]))
}

export function checkedSignedUrl(value: unknown, origin: string, expectedPath: string): string | null {
  if (typeof value !== 'string' || value.length < 1 || value.length > 8192
    || typeof expectedPath !== 'string' || expectedPath.length > 1024) return null
  try {
    const url = new URL(value)
    return url.origin === origin && !url.username && !url.password && !url.hash
      && url.pathname === `/storage/v1/object/sign/cabinets/${expectedPath}`
      && Boolean(url.searchParams.get('token')) ? url.toString() : null
  } catch { return null }
}

export { sha256Hex } from '../_shared/hash'
