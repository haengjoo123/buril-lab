import { supabase } from './supabaseClient';
import { v4 as uuidv4 } from 'uuid';
import i18n from '../locales/i18n';
import type {
  LabSafetyCenterLinkRequest,
  LabSafetyCenterRequest,
  SafetyCenter,
  SafetyCenterAuditLog,
  SafetyCenterExportFormat,
  SafetyCenterExportLog,
  SafetyCenterLabCandidate,
  SafetyCenterMember,
  SafetyCenterRequest,
  SafetyCenterRequestEvent,
  SafetyCenterRequestPriority,
  SafetyCenterRequestStatus,
  SafetyCenterRiskItem,
  SafetyCenterInspectionSummary,
  SafetyCenterWasteLog,
  SafetyCenterWastePickup,
} from '../features/safety-center/types';

const SAFETY_CENTER_VERIFICATION_BUCKET = 'safety-center-verifications';
export const SAFETY_CENTER_VERIFICATION_MAX_BYTES = 10 * 1024 * 1024;
export const SAFETY_CENTER_VERIFICATION_ACCEPT = '.pdf,.hwp,.hwpx,.doc,.docx,.png,.jpg,.jpeg';

const VERIFICATION_DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  hwp: 'application/x-hwp',
  hwpx: 'application/vnd.hancom.hwpx',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

const VERIFICATION_DOCUMENT_ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-hwp',
  'application/haansofthwp',
  'application/vnd.hancom.hwp',
  'application/vnd.hancom.hwpx',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
]);

type SupabaseLikeError = {
  code?: string;
  message?: string;
  details?: string;
};

function isMissingSafetyCenterSchema(error: unknown): boolean {
  const err = error as SupabaseLikeError | null | undefined;
  const message = [err?.message, err?.details].filter(Boolean).join('\n');
  return (
    err?.code === 'PGRST202' ||
    err?.code === '42883' ||
    err?.code === '42P01' ||
    message.includes('Could not find the function')
  );
}

function throwUnlessMissingSchema(error: unknown): void {
  if (isMissingSafetyCenterSchema(error)) return;
  throw error;
}

export interface CreateSafetyCenterInput {
  institutionName: string;
  institutionDomain: string;
  centerName: string;
  verificationDocument: File;
}

export interface CreateSafetyCenterRequestInput {
  centerId: string;
  labId: string;
  title: string;
  description?: string;
  priority?: SafetyCenterRequestPriority;
  dueDate?: string | null;
  targetType?: string | null;
  targetId?: string | null;
}

export interface LogSafetyCenterExportInput {
  centerId: string;
  format: SafetyCenterExportFormat;
  datasets: string[];
  labIds: string[];
  filters: Record<string, unknown>;
  rowCount: number;
}

function getFileExtension(fileName: string): string {
  return fileName.split('.').pop()?.trim().toLowerCase() ?? '';
}

function getVerificationDocumentMimeType(file: File): string {
  const browserMimeType = file.type.trim().toLowerCase();
  if (VERIFICATION_DOCUMENT_ALLOWED_MIME_TYPES.has(browserMimeType)) {
    return browserMimeType;
  }

  return VERIFICATION_DOCUMENT_MIME_BY_EXTENSION[getFileExtension(file.name)] ?? browserMimeType;
}

function sanitizeStorageFileName(fileName: string): string {
  const extension = getFileExtension(fileName);
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const sanitizedBaseName = baseName
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return `${sanitizedBaseName || 'document'}${extension ? `.${extension}` : ''}`;
}

function buildVerificationDocumentPath(userId: string, centerId: string, fileName: string): string {
  return `${userId}/${centerId}/${uuidv4()}-${sanitizeStorageFileName(fileName)}`;
}

export function validateSafetyCenterVerificationDocument(file: File): string | null {
  if (file.size > SAFETY_CENTER_VERIFICATION_MAX_BYTES) {
    return i18n.t('msc_safety_doc_too_large');
  }

  const extension = getFileExtension(file.name);
  if (!VERIFICATION_DOCUMENT_MIME_BY_EXTENSION[extension]) {
    return i18n.t('msc_safety_doc_bad_type');
  }

  return null;
}

/** Rows of a list read; empty when this database does not have the safety-center schema yet. */
async function readRows<T>(request: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await request;
  if (error) {
    throwUnlessMissingSchema(error);
    return [];
  }
  return (data ?? []) as T[];
}

export const safetyCenterService = {
  async getMyCenters(): Promise<SafetyCenter[]> {
    return readRows<SafetyCenter>(supabase.rpc('get_my_safety_centers'));
  },

  async createCenter(input: CreateSafetyCenterInput): Promise<string> {
    const documentValidationError = validateSafetyCenterVerificationDocument(input.verificationDocument);
    if (documentValidationError) {
      throw new Error(documentValidationError);
    }

    const { data, error } = await supabase.rpc('create_safety_center', {
      p_institution_name: input.institutionName,
      p_institution_domain: input.institutionDomain,
      p_center_name: input.centerName,
    });

    if (error) throw error;

    const centerId = data as string;
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      throw userError ?? new Error('Authentication is required.');
    }

    const documentMimeType = getVerificationDocumentMimeType(input.verificationDocument);
    const documentPath = buildVerificationDocumentPath(userData.user.id, centerId, input.verificationDocument.name);

    const { error: uploadError } = await supabase.storage
      .from(SAFETY_CENTER_VERIFICATION_BUCKET)
      .upload(documentPath, input.verificationDocument, {
        cacheControl: '3600',
        contentType: documentMimeType,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    const { error: attachError } = await supabase.rpc('attach_safety_center_verification_document', {
      p_center_id: centerId,
      p_path: documentPath,
      p_name: input.verificationDocument.name,
      p_mime_type: documentMimeType,
      p_size: input.verificationDocument.size,
    });

    if (attachError) {
      await supabase.storage.from(SAFETY_CENTER_VERIFICATION_BUCKET).remove([documentPath]);
      throw attachError;
    }

    return centerId;
  },

  async getCenterMembers(centerId: string): Promise<SafetyCenterMember[]> {
    return readRows<SafetyCenterMember>(supabase
      .from('safety_center_members')
      .select('*')
      .eq('center_id', centerId)
      .order('joined_at', { ascending: true }));
  },

  async getLabCandidates(centerId: string, search = ''): Promise<SafetyCenterLabCandidate[]> {
    return readRows<SafetyCenterLabCandidate>(supabase.rpc('get_safety_center_lab_candidates', {
      p_center_id: centerId,
      p_search: search,
    }));
  },

  async requestLabLink(centerId: string, labId: string, scope = ['summary', 'risk_detail', 'exports']): Promise<string> {
    const { data, error } = await supabase.rpc('request_safety_center_lab_link', {
      p_center_id: centerId,
      p_lab_id: labId,
      p_scope: scope,
    });

    if (error) throw error;
    return data as string;
  },

  async getLabLinkRequests(labId: string): Promise<LabSafetyCenterLinkRequest[]> {
    return readRows<LabSafetyCenterLinkRequest>(supabase.rpc('get_lab_safety_center_link_requests', {
      p_lab_id: labId,
    }));
  },

  async respondLabLink(linkId: string, status: 'approved' | 'rejected' | 'revoked'): Promise<void> {
    const { error } = await supabase.rpc('respond_safety_center_lab_link', {
      p_link_id: linkId,
      p_status: status,
    });

    if (error) throw error;
  },

  async getRiskItems(centerId: string): Promise<SafetyCenterRiskItem[]> {
    return readRows<SafetyCenterRiskItem>(supabase.rpc('get_safety_center_risk_items', {
      p_center_id: centerId,
    }));
  },

  async getWasteLogs(centerId: string): Promise<SafetyCenterWasteLog[]> {
    return readRows<SafetyCenterWasteLog>(supabase.rpc('get_safety_center_waste_logs', {
      p_center_id: centerId,
      p_created_after: null,
      p_created_before: null,
    }));
  },

  async getWastePickups(centerId: string): Promise<SafetyCenterWastePickup[]> {
    return readRows<SafetyCenterWastePickup>(supabase.rpc('get_safety_center_waste_pickups_v1', { p_center_id: centerId }));
  },

  async getInspectionSummary(centerId: string, days = 30): Promise<SafetyCenterInspectionSummary[]> {
    return readRows<SafetyCenterInspectionSummary>(supabase.rpc('get_safety_center_inspection_summary_v1', {
      p_center_id: centerId,
      p_days: days,
    }));
  },

  async getAuditLogs(centerId: string, limit = 100): Promise<SafetyCenterAuditLog[]> {
    return readRows<SafetyCenterAuditLog>(supabase.rpc('get_safety_center_audit_logs', {
      p_center_id: centerId,
      p_limit: limit,
    }));
  },

  async getRequests(centerId: string): Promise<SafetyCenterRequest[]> {
    return readRows<SafetyCenterRequest>(supabase.rpc('get_safety_center_requests', {
      p_center_id: centerId,
    }));
  },

  async getLabRequests(labId: string): Promise<LabSafetyCenterRequest[]> {
    return readRows<LabSafetyCenterRequest>(supabase.rpc('get_lab_safety_center_requests', {
      p_lab_id: labId,
    }));
  },

  async createRequest(input: CreateSafetyCenterRequestInput): Promise<string> {
    const { data, error } = await supabase.rpc('create_safety_center_request', {
      p_center_id: input.centerId,
      p_lab_id: input.labId,
      p_title: input.title,
      p_description: input.description ?? null,
      p_priority: input.priority ?? 'normal',
      p_due_date: input.dueDate ?? null,
      p_target_type: input.targetType ?? null,
      p_target_id: input.targetId ?? null,
    });

    if (error) throw error;
    return data as string;
  },

  async addRequestEvent(requestId: string, body?: string, nextStatus?: SafetyCenterRequestStatus): Promise<void> {
    const { error } = await supabase.rpc('add_safety_center_request_event', {
      p_request_id: requestId,
      p_body: body ?? null,
      p_to_status: nextStatus ?? null,
    });

    if (error) throw error;
  },

  async getRequestEvents(requestId: string): Promise<SafetyCenterRequestEvent[]> {
    return readRows<SafetyCenterRequestEvent>(supabase
      .from('safety_center_request_events')
      .select('*')
      .eq('request_id', requestId)
      .order('created_at', { ascending: true }));
  },

  async logExport(input: LogSafetyCenterExportInput): Promise<string | null> {
    const { data, error } = await supabase.rpc('log_safety_center_export', {
      p_center_id: input.centerId,
      p_format: input.format,
      p_datasets: input.datasets,
      p_lab_ids: input.labIds,
      p_filters: input.filters,
      p_row_count: input.rowCount,
    });

    if (error) {
      throwUnlessMissingSchema(error);
      return null;
    }

    return data as string;
  },

  async getExportLogs(centerId: string): Promise<SafetyCenterExportLog[]> {
    return readRows<SafetyCenterExportLog>(supabase
      .from('safety_center_exports')
      .select('*')
      .eq('center_id', centerId)
      .order('created_at', { ascending: false })
      .limit(50));
  },
};
