import { json, internalErrorResponse, requireFeedbackAdmin, rpcRecord, type FeedbackAdminEnv } from '../feedback/_shared'
import type { SafetyCenterReviewReason } from '../../../../src/features/ops/safetyCenterReviewReasons'

export type SafetyCenterAdminEnv = FeedbackAdminEnv

/** Operator rejection reasons and note limit: one closed list for the API and the operator screen. */
export {
  REVIEW_NOTE_MAX as SAFETY_CENTER_REVIEW_NOTE_MAX,
  SAFETY_CENTER_REVIEW_REASONS,
  type SafetyCenterReviewReason,
} from '../../../../src/features/ops/safetyCenterReviewReasons'

export interface SafetyCenterAdminRow {
  id: string
  institution_name: string
  institution_domain: string
  center_name: string
  status: 'pending' | 'approved' | 'rejected'
  created_by: string
  approved_by: string | null
  approved_at: string | null
  verification_document_path: string | null
  verification_document_name: string | null
  verification_document_mime_type: string | null
  verification_document_size: number | null
  verification_document_uploaded_at: string | null
  created_at: string
  updated_at: string
  /** Written only by a rejection with a reason; later approvals keep the stored pair. */
  review_reason: SafetyCenterReviewReason | null
  review_note: string | null
}

// Keep the explicit field list as a literal so Supabase can infer the selected columns.
export const SAFETY_CENTER_SELECT_FIELDS = `
  id, institution_name, institution_domain, center_name, status,
  created_by, approved_by, approved_at,
  verification_document_path, verification_document_name, verification_document_mime_type,
  verification_document_size, verification_document_uploaded_at,
  created_at, updated_at, review_reason, review_note
`

export { json, internalErrorResponse, requireFeedbackAdmin, rpcRecord }
