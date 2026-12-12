import {
  internalErrorResponse,
  json,
  requireFeedbackAdmin,
  type SafetyCenterAdminEnv,
} from './_shared'
import { isUuid } from '../../_shared/validation'

interface SafetyCenterDocumentUrlBody {
  centerId?: unknown
}

// Match buildVerificationDocumentPath in safetyCenterService. Any center manager
// can upload, so check the center segment independently of the uploader.
function verificationExtension(path: unknown, centerId: string): string | null {
  if (typeof path !== 'string' || path.length > 1024) return null
  const segments = path.split('/')
  if (segments.length !== 3 || !isUuid(segments[0]) || segments[1] !== centerId.toLowerCase()) return null
  return /^[\w.-]+\.(pdf|hwpx?|docx?|png|jpe?g)$/i.exec(segments[2])?.[1].toLowerCase() ?? null
}

function verificationDownloadName(name: unknown, extension: string): string {
  // Storage inserts the download name into its URL. Preserve ordinary Unicode
  // filenames, excluding query delimiters, path separators and direction controls.
  const original = typeof name === 'string' ? name : ''
  const dot = original.lastIndexOf('.')
  const base = dot < 0 ? original : original.slice(0, dot)
  const safeBase = base.replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, '-').trim()
  return `${Array.from(safeBase).slice(0, 80).join('') || 'document'}.${extension}`
}

export const onRequestPost = async (context: {
  request: Request
  env: SafetyCenterAdminEnv
  data?: { requestId?: unknown }
}) => {
  const auth = await requireFeedbackAdmin(context.request, context.env, context.data?.requestId)
  if (!auth.ok) {
    return auth.response
  }

  let body: SafetyCenterDocumentUrlBody
  try {
    body = await context.request.json() as SafetyCenterDocumentUrlBody
  } catch {
    return json({ error: 'A valid JSON body is required.' }, { status: 400 })
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'A JSON object is required.' }, { status: 400 })
  }
  const centerId = typeof body.centerId === 'string' ? body.centerId.trim() : null
  if (!isUuid(centerId)) {
    return json({ error: 'centerId must be a UUID.' }, { status: 400 })
  }

  const { adminClient } = auth.context
  const { data: center, error: fetchError } = await adminClient
    .from('safety_centers')
    .select('verification_document_path, verification_document_name')
    .eq('id', centerId)
    .single()

  if (fetchError) {
    return fetchError.code === 'PGRST116'
      ? json({ error: 'Safety center was not found.' }, { status: 404 })
      : internalErrorResponse('admin.safety-centers.document.read', fetchError)
  }

  const path = center?.verification_document_path
  if (!path) {
    return json({ error: 'Verification document is not attached.' }, { status: 404 })
  }

  const extension = verificationExtension(path, centerId)
  if (!extension) return internalErrorResponse('admin.safety-centers.document.path', null)
  const fileName = verificationDownloadName(center.verification_document_name, extension)

  const { data: signedUrl, error: signedUrlError } = await adminClient.storage
    .from('safety-center-verifications')
    .createSignedUrl(path, 60, { download: fileName })

  if (signedUrlError) {
    return internalErrorResponse('admin.safety-centers.document.sign', signedUrlError)
  }

  return json({
    url: signedUrl.signedUrl,
    expiresIn: 60,
    fileName,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
