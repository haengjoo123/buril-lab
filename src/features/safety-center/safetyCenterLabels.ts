import i18n from '../../locales/i18n';
import type { SafetyCenterRequest } from './types';

export function getRequestStatusLabel(status: SafetyCenterRequest['status']): string {
  switch (status) {
    case 'open':
      return i18n.t('sc_status_open');
    case 'in_progress':
      return i18n.t('sc_status_in_progress');
    case 'submitted':
      return i18n.t('sc_status_submitted');
    case 'resolved':
      return i18n.t('sc_status_resolved');
    default:
      return status;
  }
}

export function getPriorityLabel(priority: SafetyCenterRequest['priority']): string {
  switch (priority) {
    case 'urgent':
      return i18n.t('sc_priority_urgent');
    case 'high':
      return i18n.t('sc_priority_high');
    case 'normal':
      return i18n.t('sc_priority_normal');
    case 'low':
      return i18n.t('sc_priority_low');
    default:
      return priority;
  }
}

const LINK_SCOPE_LABEL_KEYS: Record<string, string> = {
  summary: 'sc_scope_summary',
  risk_detail: 'sc_scope_risk_detail',
  exports: 'sc_scope_exports',
  waste_management: 'sc_scope_waste_management',
};

/** Readable label for a `safety_center_lab_links.scope` value; unknown values pass through. */
export function getLinkScopeLabel(scope: string): string {
  const key = LINK_SCOPE_LABEL_KEYS[scope];
  return key ? i18n.t(key) : scope;
}
