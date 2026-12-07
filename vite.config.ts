import { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { loadEnv, type Plugin } from 'vite'
import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { onRequestPost as postSearchAnalyticsEvent } from './functions/api/analytics/search-event'
import { onRequestPost as postSearchAnalyticsAction } from './functions/api/analytics/search-action'
import { onRequestPost as deleteGuestSearchAnalytics } from './functions/api/analytics/guest-delete'
import { onRequestPost as deleteUserSearchAnalytics } from './functions/api/analytics/user-delete'
import { onRequestPost as getAnalyticsSummary } from './functions/api/admin/analytics/summary'
import { onRequestPost as getAnalyticsSearches } from './functions/api/admin/analytics/search'
import { onRequestPost as getAnalyticsMixtures } from './functions/api/admin/analytics/mixtures'
import { onRequestPost as manageAnalyticsReviews } from './functions/api/admin/analytics/reviews'
import { onRequestPost as exportAnalyticsCsv } from './functions/api/admin/analytics/export'
import { withRequesterDomains } from './functions/api/admin/safety-centers/_requesterDomain'
import type { SafetyCenterAdminRow } from './functions/api/admin/safety-centers/_shared'
import { parseSafetyCenterReview } from './functions/api/admin/safety-centers/status'
import { createLocalLabJoinApi } from './scripts/ops5-local-join-api'
import { onRequestPost as analyzeInventoryImport } from './functions/api/ai/inventory-import'
import { createAgentModeHandler } from './functions/api/agent/mode'
import { createAgentQueryHandler } from './functions/api/agent/query'
import { pdfJsAssets } from './scripts/vite-pdfjs-assets'

const disabledAutomaticClientEnvPrefix = 'BURIL_AUTO_ENV_DISABLED_'

const explicitClientEnvNames = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'VITE_AUTH_REDIRECT_URL',
  'VITE_INTERNAL_API_BASE_URL',
  'VITE_PUBLIC_APP_URL',
  'VITE_ENABLE_WASTE_V2',
  'VITE_ENABLE_WASTE_CONTAINERS',
  'VITE_ENABLE_LAB_TOOLS',
  'VITE_ENABLE_PH_PREDICTION',
  'VITE_ENABLE_CHEMICAL_ENRICHMENT',
  'VITE_ENABLE_SEARCH_ANALYTICS',
  'VITE_ENABLE_INVENTORY_IMPORT_V2',
  'VITE_ENABLE_CONTAINER_CONTENT_CHECK',
  'VITE_ENABLE_CONTAINER_PICKUP_REQUESTS',
  'VITE_ENABLE_DAILY_INSPECTION',
  'VITE_ENABLE_QR_LABELS',
  'VITE_ENABLE_SDS_ATTACHMENTS',
  'VITE_ENABLE_DEVICE_REMINDERS',
  'VITE_ENABLE_HAZARD_REGISTER_EXPORT',
  'VITE_ENABLE_PURCHASE_REQUESTS',
  'VITE_ENABLE_AI_HANDLING_DRAFTS',
  'VITE_ENABLE_REGULATION_ACTIONS',
  'VITE_ENABLE_REGULATION_BATCH',
  'VITE_ENABLE_CABINET_LOCK_RULES',
  'VITE_ENABLE_INSPECTION_HINTS',
  'VITE_ENABLE_INSPECTION_PREP_EXPORT',
  'VITE_ENABLE_AGENT_MODE',
] as const

type AdminIdentity = {
  id: string
  email: string
}

type LocalAdminContext = {
  adminClient: SupabaseClient
  identity: AdminIdentity
}

type LocalPagesPostHandler = (context: {
  request: Request
  env: Record<string, string>
}) => Promise<Response>

// `npm run dev` has no Pages middleware, KV or Upstash. The local agent endpoint
// therefore verifies the caller itself and uses fixed values for the runtime
// switch and the daily allowance. It still needs the OpenAI secrets to plan.
const localAgentQueryHandler = createAgentQueryHandler({
  resolveConfig: async () => ({ mode: 'actions', dailyQuota: 1_000 }),
  consumeDailyQuota: async () => ({ allowed: true, remaining: 999, retryAfterSeconds: 0 }),
})

const localAgentModeHandler = createAgentModeHandler({
  resolveConfig: async () => ({ mode: 'actions', dailyQuota: 1_000 }),
})

async function localAgentCaller(request: Request, env: Record<string, string>): Promise<Record<string, unknown>> {
  const authHeader = request.headers.get('Authorization')
  const { url, anonKey } = getSupabaseConfig(env)
  if (!authHeader?.startsWith('Bearer ') || !url || !anonKey) return {}
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const userId = (await userClient.auth.getUser()).data.user?.id ?? null
  return userId ? { userId } : {}
}

const planLocalAgentQuery: LocalPagesPostHandler = async ({ request, env }) => (
  localAgentQueryHandler({ request, env, data: await localAgentCaller(request, env) })
)

const readLocalAgentMode: LocalPagesPostHandler = async ({ request, env }) => (
  localAgentModeHandler({ request, env, data: await localAgentCaller(request, env) })
)

const localPagesPostHandlers: Record<string, LocalPagesPostHandler> = {
  '/api/agent/mode': readLocalAgentMode,
  '/api/agent/query': planLocalAgentQuery,
  '/api/ai/inventory-import': analyzeInventoryImport,
  '/api/analytics/search-event': postSearchAnalyticsEvent,
  '/api/analytics/search-action': postSearchAnalyticsAction,
  '/api/analytics/guest-delete': deleteGuestSearchAnalytics,
  '/api/analytics/user-delete': deleteUserSearchAnalytics,
  '/api/admin/analytics/summary': getAnalyticsSummary,
  '/api/admin/analytics/search': getAnalyticsSearches,
  '/api/admin/analytics/mixtures': getAnalyticsMixtures,
  '/api/admin/analytics/reviews': manageAnalyticsReviews,
  '/api/admin/analytics/export': exportAnalyticsCsv,
}

// The feedback and safety-center fields below need the lab admin action audit migration
// (20261106100000_lab_admin_action_audit_v1.sql) on the database the dev server points at.
const feedbackSelectFields = [
  'id',
  'type',
  'message',
  'contact',
  'user_email',
  'user_id',
  'user_agent',
  'created_at',
  'status',
  'resolved_at',
  'resolved_by',
  'lab_id',
  'source_screen',
  'lab:labs(name)',
].join(', ')

/** Same shape as functions/api/admin/feedback/list.ts: the labs(name) embed becomes lab_name. */
function withFeedbackLabName(row: Record<string, unknown>): Record<string, unknown> {
  const { lab, ...rest } = row
  const name = lab && typeof lab === 'object' ? (lab as { name?: unknown }).name : null
  return { ...rest, lab_name: typeof name === 'string' ? name : null }
}

const safetyCenterSelectFields = [
  'id',
  'institution_name',
  'institution_domain',
  'center_name',
  'status',
  'created_by',
  'approved_by',
  'approved_at',
  'verification_document_path',
  'verification_document_name',
  'verification_document_mime_type',
  'verification_document_size',
  'verification_document_uploaded_at',
  'created_at',
  'updated_at',
  'review_reason',
  'review_note',
].join(', ')

function sendJson(response: ServerResponse, status: number, data: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(data))
}

function parseAdminEmails(...rawValues: Array<string | undefined>): Set<string> {
  return new Set(
    rawValues
      .filter(Boolean)
      .join(',')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )
}

function getHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function getSupabaseConfig(env: Record<string, string>) {
  return {
    url: env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim(),
    anonKey: env.SUPABASE_ANON_KEY?.trim() || env.VITE_SUPABASE_ANON_KEY?.trim(),
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  }
}

async function readJsonBody<TBody>(request: IncomingMessage): Promise<TBody> {
  const chunks: Buffer[] = []

  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }

  const raw = Buffer.concat(chunks).toString('utf8')
  return (raw ? JSON.parse(raw) : {}) as TBody
}

async function runLocalPagesPostHandler(
  handler: LocalPagesPostHandler,
  request: IncomingMessage,
  response: ServerResponse,
  env: Record<string, string>,
): Promise<void> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) value.forEach((item) => headers.append(name, item))
    else if (value !== undefined) headers.set(name, value)
  }
  const rawBody = Buffer.concat(chunks).toString('utf8')
  const webRequest = new Request(
    new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`),
    {
      method: 'POST',
      headers,
      body: rawBody,
    },
  )
  const webResponse = await handler({ request: webRequest, env })
  response.statusCode = webResponse.status
  webResponse.headers.forEach((value, name) => response.setHeader(name, value))
  response.end(Buffer.from(await webResponse.arrayBuffer()))
}

type LocalOperatorRole = 'reader' | 'approver' | 'raw_exporter'

type LocalAdminFailure = { ok: false; status: number; error: string; code?: string }

// Mirrors OPERATOR_ACTIONS in functions/api/admin/feedback/_shared.ts so the
// dev mock refuses the same actions the deployed functions refuse.
const localAdminRouteRoles: Record<string, LocalOperatorRole> = {
  '/api/admin/feedback/list': 'reader',
  '/api/admin/feedback/status': 'approver',
  '/api/admin/safety-centers/list': 'reader',
  '/api/admin/safety-centers/status': 'approver',
  '/api/admin/safety-centers/document-url': 'raw_exporter',
}

function localOperatorRoleRequired(error: string): LocalAdminFailure {
  return { ok: false, status: 403, error, code: 'OPERATOR_ROLE_REQUIRED' }
}

// Same body shape as internalErrorResponse in functions/api/_shared/json.ts.
// The message stays descriptive because this mock only runs in `npm run dev`.
function sendLocalInternalError(response: ServerResponse, error: string, status = 500) {
  sendJson(response, status, { error, code: 'INTERNAL_ERROR' })
}

function sendLocalSupabaseError(
  response: ServerResponse,
  error: { code?: string; message: string },
  notFoundMessage?: string,
) {
  if (notFoundMessage && error.code === 'PGRST116') {
    sendJson(response, 404, { error: notFoundMessage })
    return
  }
  sendLocalInternalError(response, error.message)
}

async function requireLocalAdmin(
  request: IncomingMessage,
  env: Record<string, string>,
  pathname: string,
): Promise<{ ok: true; context: LocalAdminContext } | LocalAdminFailure> {
  const authHeader = getHeaderValue(request.headers.authorization)
  if (!authHeader?.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication is required.' }
  }

  const { url, anonKey, serviceRoleKey } = getSupabaseConfig(env)
  if (!url || !anonKey) {
    return { ok: false, status: 503, error: 'Supabase URL or anon key is not configured.', code: 'INTERNAL_ERROR' }
  }

  if (!serviceRoleKey) {
    return { ok: false, status: 503, error: 'Supabase service role key is not configured.', code: 'INTERNAL_ERROR' }
  }

  const userClient = createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: authHeader,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })

  const { data, error } = await userClient.auth.getUser()
  if (error || !data.user) {
    return { ok: false, status: 401, error: 'Authentication is required.' }
  }

  // The deployed functions refuse a missing or unmatched allowlist the same way
  // as an unassigned server role: 403 with OPERATOR_ROLE_REQUIRED.
  const allowlist = parseAdminEmails(env.OPS_ADMIN_EMAILS, env.FEEDBACK_ADMIN_EMAILS)
  if (allowlist.size === 0) {
    return localOperatorRoleRequired('Operator admin allowlist is not configured (set OPS_ADMIN_EMAILS).')
  }

  const email = data.user.email?.trim().toLowerCase()
  if (!email || !allowlist.has(email)) {
    return localOperatorRoleRequired('The required operator role is not assigned.')
  }

  if (localAdminRouteRoles[pathname] === 'raw_exporter' && !parseAdminEmails(env.OPS_ANALYTICS_EXPORT_EMAILS).has(email)) {
    return localOperatorRoleRequired('The raw_exporter operator role is not assigned (set OPS_ANALYTICS_EXPORT_EMAILS).')
  }

  return {
    ok: true,
    context: {
      adminClient: createClient(url, serviceRoleKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }),
      identity: {
        id: data.user.id,
        email,
      },
    },
  }
}

function localAdminApiPlugin(env: Record<string, string>): Plugin {
  const localJoinApi = createLocalLabJoinApi(env)
  return {
    name: 'buril-local-admin-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname

        if (/^\/api\/labs\/join\/?$/.test(pathname)) {
          await localJoinApi(request, response)
          return
        }

        const pagesHandler = localPagesPostHandlers[pathname]
        if (pagesHandler) {
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'Method not allowed.' })
            return
          }
          try {
            await runLocalPagesPostHandler(pagesHandler, request, response, env)
          } catch (error) {
            sendJson(response, 500, { error: error instanceof Error ? error.message : 'Local API request failed.' })
          }
          return
        }

        if (!pathname.startsWith('/api/admin/feedback/') && !pathname.startsWith('/api/admin/safety-centers/')) {
          next()
          return
        }

        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'Method not allowed.' })
          return
        }

        const auth = await requireLocalAdmin(request, env, pathname)
        if (!auth.ok) {
          sendJson(response, auth.status, auth.code ? { error: auth.error, code: auth.code } : { error: auth.error })
          return
        }

        try {
          if (pathname === '/api/admin/feedback/list') {
            const { data, error } = await auth.context.adminClient
              .from('feedback')
              .select(feedbackSelectFields)
              .order('created_at', { ascending: false })
              .limit(200)

            if (error) {
              sendLocalSupabaseError(response, error)
              return
            }
            sendJson(response, 200, {
              items: ((data || []) as unknown as Array<Record<string, unknown>>).map(withFeedbackLabName),
            })
            return
          }

          if (pathname === '/api/admin/feedback/status') {
            const body = await readJsonBody<{ feedbackId?: string; status?: string }>(request)
            const feedbackId = body.feedbackId?.trim()
            const status = body.status?.trim()

            if (!feedbackId || !status || !['new', 'in_progress', 'resolved'].includes(status)) {
              sendJson(response, 400, { error: 'feedbackId and a valid status are required.' })
              return
            }

            const nowIso = new Date().toISOString()
            const { data, error } = await auth.context.adminClient
              .from('feedback')
              .update({
                status,
                updated_at: nowIso,
                resolved_at: status === 'resolved' ? nowIso : null,
                resolved_by: status === 'resolved' ? auth.context.identity.id : null,
              })
              .eq('id', feedbackId)
              .select(feedbackSelectFields)
              .single()

            if (error) {
              sendLocalSupabaseError(response, error, 'Feedback was not found.')
              return
            }
            sendJson(response, 200, { item: withFeedbackLabName(data as unknown as Record<string, unknown>) })
            return
          }

          if (pathname === '/api/admin/safety-centers/list') {
            const { data, error } = await auth.context.adminClient
              .from('safety_centers')
              .select(safetyCenterSelectFields)
              .order('created_at', { ascending: false })
              .limit(200)

            if (error) {
              sendLocalSupabaseError(response, error)
              return
            }
            // Same requester_email_domain / domain_matches fields as functions/api/admin/safety-centers/list.ts.
            sendJson(response, 200, {
              items: await withRequesterDomains(auth.context.adminClient, (data || []) as unknown as SafetyCenterAdminRow[]),
            })
            return
          }

          if (pathname === '/api/admin/safety-centers/status') {
            const body = await readJsonBody<{ centerId?: string; status?: string; reasonPreset?: unknown; note?: unknown }>(request)
            const centerId = body.centerId?.trim()
            const status = body.status?.trim()

            if (!centerId || !status || !['pending', 'approved', 'rejected'].includes(status)) {
              sendJson(response, 400, { error: 'centerId and a valid status are required.' })
              return
            }

            // Same checks as the deployed status function, before any write.
            const review = parseSafetyCenterReview(status, body.reasonPreset, body.note)
            if (!review.ok) {
              sendJson(response, 400, { error: review.error })
              return
            }

            const nowIso = new Date().toISOString()

            if (status === 'approved') {
              const { data: existingCenter, error: fetchError } = await auth.context.adminClient
                .from('safety_centers')
                .select('id, verification_document_path')
                .eq('id', centerId)
                .single()

              if (fetchError) {
                sendLocalSupabaseError(response, fetchError, 'Safety center was not found.')
                return
              }

              if (!existingCenter?.verification_document_path) {
                sendJson(response, 400, { error: 'Verification document is required before approving a safety center.' })
                return
              }
            }

            const { data, error } = await auth.context.adminClient
              .from('safety_centers')
              .update({
                status,
                approved_by: status === 'approved' ? auth.context.identity.id : null,
                approved_at: status === 'approved' ? nowIso : null,
                updated_at: nowIso,
                // Like operator_safety_center_status_v2: a rejection with a reason replaces the pair
                // (the note may become null); anything else keeps the stored reason and note.
                ...(status === 'rejected' && review.reasonPreset
                  ? { review_reason: review.reasonPreset, review_note: review.note }
                  : {}),
              })
              .eq('id', centerId)
              .select(safetyCenterSelectFields)
              .single()

            if (error) {
              sendLocalSupabaseError(response, error, 'Safety center was not found.')
              return
            }
            sendJson(response, 200, { item: data })
            return
          }

          if (pathname === '/api/admin/safety-centers/document-url') {
            const body = await readJsonBody<{ centerId?: string }>(request)
            const centerId = body.centerId?.trim()

            if (!centerId) {
              sendJson(response, 400, { error: 'centerId is required.' })
              return
            }

            const { data: center, error: fetchError } = await auth.context.adminClient
              .from('safety_centers')
              .select('verification_document_path, verification_document_name')
              .eq('id', centerId)
              .single()

            if (fetchError) {
              sendLocalSupabaseError(response, fetchError, 'Safety center was not found.')
              return
            }

            if (!center?.verification_document_path) {
              sendJson(response, 404, { error: 'Verification document is not attached.' })
              return
            }

            const { data: signedUrl, error: signedUrlError } = await auth.context.adminClient.storage
              .from('safety-center-verifications')
              .createSignedUrl(center.verification_document_path, 60, {
                download: center.verification_document_name || undefined,
              })

            if (signedUrlError) {
              sendLocalInternalError(response, signedUrlError.message)
              return
            }
            sendJson(response, 200, {
              url: signedUrl.signedUrl,
              expiresIn: 60,
              fileName: center.verification_document_name,
            })
            return
          }

          sendJson(response, 404, { error: 'Admin API route was not found.' })
        } catch (error) {
          sendLocalInternalError(response, error instanceof Error ? error.message : 'Admin API request failed.')
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // `envPrefix` cannot be empty. Reserve a prefix that must never be used and
  // fail closed if it appears, leaving `define` below as the only client-env
  // allowlist. This also protects builds that still have legacy VITE_* secret
  // names in a developer's ignored local environment.
  const automaticClientEnvNames = new Set([
    ...Object.keys(process.env),
    ...Object.keys(env),
  ])
  const unexpectedAutomaticClientEnvNames = [...automaticClientEnvNames]
    .filter((name) => name.startsWith(disabledAutomaticClientEnvPrefix))
    .sort()

  if (unexpectedAutomaticClientEnvNames.length > 0) {
    throw new Error(
      `Automatic client environment exposure is disabled; remove: ${unexpectedAutomaticClientEnvNames.join(', ')}`,
    )
  }

  const explicitClientEnv = Object.fromEntries(
    explicitClientEnvNames.map((name) => [name, env[name] || '']),
  ) as Record<(typeof explicitClientEnvNames)[number], string>

  return {
  test: {
    // Codex and local tooling may create ignored temporary worktrees that
    // contain third-party test fixtures. They are not application tests and
    // must not make the repository test command depend on their packages.
    exclude: [...configDefaults.exclude, '**/.codex-tmp/**', '**/.claude/worktrees/**'],
  },
  // Vite exposes every variable matching envPrefix through import.meta.env.
  // Automatic exposure is intentionally disabled; only the explicit public
  // browser configuration below is injected.
  envPrefix: disabledAutomaticClientEnvPrefix,
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(explicitClientEnv.VITE_SUPABASE_URL),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(explicitClientEnv.VITE_SUPABASE_ANON_KEY),
    'import.meta.env.VITE_AUTH_REDIRECT_URL': JSON.stringify(explicitClientEnv.VITE_AUTH_REDIRECT_URL),
    'import.meta.env.VITE_INTERNAL_API_BASE_URL': JSON.stringify(explicitClientEnv.VITE_INTERNAL_API_BASE_URL),
    'import.meta.env.VITE_PUBLIC_APP_URL': JSON.stringify(explicitClientEnv.VITE_PUBLIC_APP_URL),
    'import.meta.env.VITE_ENABLE_WASTE_V2': JSON.stringify(explicitClientEnv.VITE_ENABLE_WASTE_V2),
    'import.meta.env.VITE_ENABLE_WASTE_CONTAINERS': JSON.stringify(explicitClientEnv.VITE_ENABLE_WASTE_CONTAINERS),
    'import.meta.env.VITE_ENABLE_LAB_TOOLS': JSON.stringify(explicitClientEnv.VITE_ENABLE_LAB_TOOLS),
    'import.meta.env.VITE_ENABLE_PH_PREDICTION': JSON.stringify(explicitClientEnv.VITE_ENABLE_PH_PREDICTION),
    'import.meta.env.VITE_ENABLE_CHEMICAL_ENRICHMENT': JSON.stringify(explicitClientEnv.VITE_ENABLE_CHEMICAL_ENRICHMENT),
    'import.meta.env.VITE_ENABLE_SEARCH_ANALYTICS': JSON.stringify(explicitClientEnv.VITE_ENABLE_SEARCH_ANALYTICS),
    'import.meta.env.VITE_ENABLE_INVENTORY_IMPORT_V2': JSON.stringify(explicitClientEnv.VITE_ENABLE_INVENTORY_IMPORT_V2),
    'import.meta.env.VITE_ENABLE_CONTAINER_CONTENT_CHECK': JSON.stringify(explicitClientEnv.VITE_ENABLE_CONTAINER_CONTENT_CHECK),
    'import.meta.env.VITE_ENABLE_CONTAINER_PICKUP_REQUESTS': JSON.stringify(explicitClientEnv.VITE_ENABLE_CONTAINER_PICKUP_REQUESTS),
    'import.meta.env.VITE_ENABLE_DAILY_INSPECTION': JSON.stringify(explicitClientEnv.VITE_ENABLE_DAILY_INSPECTION),
    'import.meta.env.VITE_ENABLE_QR_LABELS': JSON.stringify(explicitClientEnv.VITE_ENABLE_QR_LABELS),
    'import.meta.env.VITE_ENABLE_SDS_ATTACHMENTS': JSON.stringify(explicitClientEnv.VITE_ENABLE_SDS_ATTACHMENTS),
    'import.meta.env.VITE_ENABLE_DEVICE_REMINDERS': JSON.stringify(explicitClientEnv.VITE_ENABLE_DEVICE_REMINDERS),
    'import.meta.env.VITE_ENABLE_HAZARD_REGISTER_EXPORT': JSON.stringify(explicitClientEnv.VITE_ENABLE_HAZARD_REGISTER_EXPORT),
    'import.meta.env.VITE_ENABLE_PURCHASE_REQUESTS': JSON.stringify(explicitClientEnv.VITE_ENABLE_PURCHASE_REQUESTS),
    'import.meta.env.VITE_ENABLE_AI_HANDLING_DRAFTS': JSON.stringify(explicitClientEnv.VITE_ENABLE_AI_HANDLING_DRAFTS),
    'import.meta.env.VITE_ENABLE_REGULATION_ACTIONS': JSON.stringify(explicitClientEnv.VITE_ENABLE_REGULATION_ACTIONS),
    'import.meta.env.VITE_ENABLE_REGULATION_BATCH': JSON.stringify(explicitClientEnv.VITE_ENABLE_REGULATION_BATCH),
    'import.meta.env.VITE_ENABLE_CABINET_LOCK_RULES': JSON.stringify(explicitClientEnv.VITE_ENABLE_CABINET_LOCK_RULES),
    'import.meta.env.VITE_ENABLE_INSPECTION_HINTS': JSON.stringify(explicitClientEnv.VITE_ENABLE_INSPECTION_HINTS),
    'import.meta.env.VITE_ENABLE_INSPECTION_PREP_EXPORT': JSON.stringify(explicitClientEnv.VITE_ENABLE_INSPECTION_PREP_EXPORT),
    'import.meta.env.VITE_ENABLE_AGENT_MODE': JSON.stringify(explicitClientEnv.VITE_ENABLE_AGENT_MODE),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  optimizeDeps: { include: ['html2pdf.js'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // React and the bundler's own runtime helpers must have their own chunk.
          // Left unassigned, Rollup hoists them into three-vendor (which also
          // uses them), and then every first visit downloads the whole 3D
          // engine before the app can start.
          if (
            id.includes('vite/preload-helper') ||
            id.includes('commonjsHelpers') ||
            /node_modules\/(?:react|react-dom|scheduler|zustand|use-sync-external-store)\//.test(id)
          ) {
            return 'react-vendor'
          }

          if (id.includes('node_modules/xlsx')) {
            return 'xlsx-vendor'
          }

          if (
            id.includes('node_modules/html2canvas') ||
            id.includes('node_modules/jspdf') ||
            id.includes('node_modules/html2pdf.js')
          ) {
            return 'pdf-vendor'
          }

          if (id.includes('node_modules/lucide-react')) {
            return 'icons-vendor'
          }

          if (id.includes('node_modules/react-router') || id.includes('node_modules/@remix-run/router')) {
            return 'router-vendor'
          }

          if (id.includes('node_modules/@supabase/supabase-js')) {
            return 'supabase-vendor'
          }

          if (
            id.includes('node_modules/three') ||
            id.includes('node_modules/@react-three') ||
            id.includes('node_modules/@react-spring/three') ||
            id.includes('node_modules/three-stdlib') ||
            id.includes('node_modules/camera-controls') ||
            id.includes('node_modules/meshline') ||
            id.includes('node_modules/maath') ||
            id.includes('node_modules/troika') ||
            id.includes('node_modules/suspend-react') ||
            id.includes('node_modules/stats-gl')
          ) {
            return 'three-vendor'
          }

          if (
            id.includes('node_modules/openai') ||
            id.includes('node_modules/axios') ||
            id.includes('node_modules/cheerio') ||
            id.includes('node_modules/fast-xml-parser')
          ) {
            return 'ai-vendor'
          }
        },
      },
    },
  },
  plugins: [
    localAdminApiPlugin(env),
    pdfJsAssets(),
    react(),
    tailwindcss(),
    VitePWA({
      // Security and account controls must not remain hidden behind an old
      // installed PWA shell after a successful deployment.
      registerType: 'autoUpdate',
      includeAssets: ['pwa-192.png', 'pwa-512.png', 'pwa-maskable-512.png'],
      manifest: {
        name: 'Buril-Lab — 랩실 폐시약 안전 관리',
        short_name: 'Buril-Lab',
        description: '실험실 폐시약을 안전하게 분류하고 처리하는 솔루션',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        categories: ['education', 'utilities'],
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'pwa-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        importScripts: ['/sw-legacy-refresh.js'],
        navigateFallbackDenylist: [
          /^\/api(?:\/|$)/,
          /^\/release\.json$/,
          /^\/sw\.js$/,
          /^\/cdn-cgi(?:\/|$)/,
          // Crawler files must reach the network, not the SPA shell.
          /^\/(?:robots\.txt|sitemap\.xml|llms\.txt)$/,
        ],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,hdr}'],
        // 현재 메인 번들이 기본 precache 한도(2 MiB)를 넘어서므로 배포 빌드를 위해 상향합니다.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          // PubChem API — NetworkFirst (offline fallback to cache)
          {
            urlPattern: /^https:\/\/pubchem\.ncbi\.nlm\.nih\.gov\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pubchem-api-cache',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // KOSHA API — NetworkFirst
          {
            urlPattern: /^https:\/\/msds\.kosha\.or\.kr\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'kosha-api-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // Google Fonts stylesheets — StaleWhileRevalidate
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              }
            }
          },
          // Google Fonts webfonts — CacheFirst
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // Pretendard Font CDN — CacheFirst
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pretendard-font-cache',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  server: {
    // 같은 Wi‑Fi의 모바일에서 접속 가능 (주소는 터미널에 표시됨)
    host: true,
    proxy: {
      '/api/kosha': {
        target: 'https://msds.kosha.or.kr/openapi/service/msdschem',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/kosha/, ''),
      },
    },
  },
  }
})
