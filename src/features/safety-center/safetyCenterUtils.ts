import i18n from '../../locales/i18n';
import type { InventoryItem } from '../../services/inventoryService';
import { getExpiryStatus } from '../../utils/expiryStatus';
import { hasManufacturerDate } from '../../utils/manufacturerDate';
import {
  classifyInventoryHazard,
  type InventoryHazardFilterCategory,
} from '../../utils/inventoryHazardClassifier';
import type {
  SafetyCenterLabCandidate,
  SafetyCenterRequest,
  SafetyCenterRiskItem,
  SafetyCenterWasteLog,
} from './types';

export type SafetyCenterHazardFlag = `hazard_${InventoryHazardFilterCategory}`;

export type SafetyCenterRiskFlag =
  | 'hazard'
  | SafetyCenterHazardFlag
  | 'expired'
  | 'expiring'
  | 'missing_cas'
  | 'low_remaining'
  | 'ghs_data_review';

export type SafetyCenterRiskBand = 'critical' | 'high' | 'moderate' | 'review' | 'low';

export interface RiskItemAssessment {
  flags: SafetyCenterRiskFlag[];
  score: number;
  hazardScore: number;
  operationalScore: number;
  dataQualityScore: number;
  riskBand: SafetyCenterRiskBand;
  hazardCategories: InventoryHazardFilterCategory[];
}

export interface LabRiskSummary {
  labId: string;
  labName: string;
  evaluationStatus: 'evaluated' | 'no_items';
  /** Normalized 0-100 comparison index. */
  riskScore: number;
  /** Raw sum retained for workload/management burden reporting. */
  riskBurden: number;
  topFiveAverage: number;
  averageRiskScore: number;
  hazardCount: number;
  highRiskCount: number;
  expiredCount: number;
  expiringCount: number;
  missingCasCount: number;
  totalItems: number;
}

export interface SafetyCenterDashboardSummary {
  approvedLabCount: number;
  hazardCount: number;
  highRiskCount: number;
  flammableCount: number;
  corrosiveCount: number;
  toxicCount: number;
  otherManagedCount: number;
  expiredOrExpiringCount: number;
  openRequestCount: number;
  recentWasteCount: number;
  labSummaries: LabRiskSummary[];
}

const HAZARD_BASE_SCORES: Record<InventoryHazardFilterCategory, number> = {
  special_high: 60,
  toxic: 45,
  corrosive: 30,
  flammable: 30,
  other_managed: 20,
};

const HAZARD_FLAG_BY_CATEGORY: Record<InventoryHazardFilterCategory, SafetyCenterHazardFlag> = {
  special_high: 'hazard_special_high',
  flammable: 'hazard_flammable',
  corrosive: 'hazard_corrosive',
  toxic: 'hazard_toxic',
  other_managed: 'hazard_other_managed',
};

const HAZARD_CATEGORY_LABELS: Record<InventoryHazardFilterCategory, string> = {
  special_high: 'sc_hazard_special_high',
  flammable: 'sc_hazard_flammable',
  corrosive: 'sc_hazard_corrosive',
  toxic: 'sc_hazard_toxic',
  other_managed: 'sc_hazard_other_managed',
};

interface LabRiskAccumulator {
  labId: string;
  labName: string;
  scores: number[];
  riskBurden: number;
  hazardCount: number;
  highRiskCount: number;
  expiredCount: number;
  expiringCount: number;
  missingCasCount: number;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function createLabAccumulator(labId: string, labName: string): LabRiskAccumulator {
  return {
    labId,
    labName,
    scores: [],
    riskBurden: 0,
    hazardCount: 0,
    highRiskCount: 0,
    expiredCount: 0,
    expiringCount: 0,
    missingCasCount: 0,
  };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function finalizeLabRiskSummary(accumulator: LabRiskAccumulator): LabRiskSummary {
  const scores = [...accumulator.scores].sort((left, right) => right - left);
  const peakRiskScore = scores[0] ?? 0;
  const topFiveAverage = average(scores.slice(0, 5));
  const averageRiskScore = average(scores);
  const totalItems = scores.length;

  // Peak risk catches a critical item; the top-five and mean terms describe
  // concentration without allowing inventory row count to dominate the index.
  const weightedIndex = (
    peakRiskScore * 0.45
    + topFiveAverage * 0.35
    + averageRiskScore * 0.20
  );
  const criticalFloor = accumulator.highRiskCount > 0 ? peakRiskScore : 0;

  return {
    labId: accumulator.labId,
    labName: accumulator.labName,
    evaluationStatus: totalItems > 0 ? 'evaluated' : 'no_items',
    riskScore: clampScore(Math.max(weightedIndex, criticalFloor)),
    riskBurden: Math.round(accumulator.riskBurden),
    topFiveAverage: Math.round(topFiveAverage),
    averageRiskScore: Math.round(averageRiskScore),
    hazardCount: accumulator.hazardCount,
    highRiskCount: accumulator.highRiskCount,
    expiredCount: accumulator.expiredCount,
    expiringCount: accumulator.expiringCount,
    missingCasCount: accumulator.missingCasCount,
    totalItems,
  };
}

export function asInventoryItem(item: SafetyCenterRiskItem): InventoryItem {
  return {
    id: item.item_id,
    lab_id: item.lab_id,
    user_id: null,
    name: item.inventory_name,
    brand: item.brand,
    product_number: item.product_number,
    cas_number: item.cas_number,
    quantity: item.quantity,
    capacity: item.capacity,
    storage_type: item.storage_type,
    cabinet_id: null,
    storage_location_id: null,
    product_id: null,
    expiry_date: item.expiry_date,
    manufacturer_date_type: item.manufacturer_date_type,
    received_date: item.received_date,
    opened_date: item.opened_date,
    memo: null,
    remaining_percent: item.remaining_percent,
    created_at: item.created_at,
    updated_at: item.updated_at,
    cabinet_name: item.cabinet_name,
    storage_location_name: item.storage_location_name,
    _source: item.source_type,
  };
}

export function getHazardCategoryLabel(category: InventoryHazardFilterCategory): string {
  return i18n.t(HAZARD_CATEGORY_LABELS[category]);
}

function scoreRiskItem(item: SafetyCenterRiskItem): RiskItemAssessment {
  const flags: SafetyCenterRiskFlag[] = [];
  const hazard = classifyInventoryHazard(asInventoryItem(item), {
    hCodes: item.ghs_h_codes ?? [],
    allowNameCandidates: true,
  });
  const hazardCategories = hazard.filterCategories;
  const expiry = getExpiryStatus(hasManufacturerDate(item.manufacturer_date_type) ? item.expiry_date : null);
  const isMissingCas = !item.cas_number?.trim();
  const isLowRemaining = (item.remaining_percent ?? 100) <= 10;
  const ghsDataNeedsReview = item.ghs_data_status === 'transient_error';

  if (hazardCategories.length > 0) {
    flags.push('hazard');
    hazardCategories.forEach((category) => flags.push(HAZARD_FLAG_BY_CATEGORY[category]));
  }
  if (expiry?.level === 'expired') flags.push('expired');
  else if (expiry?.level === 'critical' || expiry?.level === 'warning') flags.push('expiring');
  if (isMissingCas) flags.push('missing_cas');
  if (isLowRemaining) flags.push('low_remaining');
  if (ghsDataNeedsReview) flags.push('ghs_data_review');

  const highestHazardScore = hazardCategories.reduce(
    (highest, category) => Math.max(highest, HAZARD_BASE_SCORES[category]),
    0,
  );
  const overlapBonus = Math.min(10, Math.max(0, hazardCategories.length - 1) * 5);
  const hazardScore = Math.min(70, highestHazardScore + overlapBonus);
  const operationalScore = (
    // The last days before the date weigh as much as a passed one.
    (expiry?.level === 'expired' || expiry?.level === 'critical' ? 25 : 0)
    + (expiry?.level === 'warning' ? 12 : 0)
    + (flags.includes('low_remaining') ? 8 : 0)
  );
  const dataQualityScore = (
    (isMissingCas ? 5 : 0)
    + (ghsDataNeedsReview ? 5 : 0)
  );
  const score = clampScore(hazardScore + operationalScore + dataQualityScore);
  const riskBand: SafetyCenterRiskBand = hazardCategories.includes('special_high')
    ? 'critical'
    : score >= 45
      ? 'high'
      : score >= 25
        ? 'moderate'
        : dataQualityScore > 0
          ? 'review'
          : 'low';

  return {
    flags,
    score,
    hazardScore,
    operationalScore,
    dataQualityScore,
    riskBand,
    hazardCategories,
  };
}

/** One assessment per row object and local calendar day: the expiry part depends on today's date. */
let assessedDay = '';
let assessedItems = new WeakMap<SafetyCenterRiskItem, RiskItemAssessment>();

export function assessRiskItem(item: SafetyCenterRiskItem): RiskItemAssessment {
  const day = new Date().toDateString();
  if (day !== assessedDay) {
    assessedDay = day;
    assessedItems = new WeakMap();
  }
  const known = assessedItems.get(item);
  if (known) return known;
  const assessment = scoreRiskItem(item);
  assessedItems.set(item, assessment);
  return assessment;
}

export function getRiskFlagLabel(flag: SafetyCenterRiskFlag): string {
  if (flag.startsWith('hazard_')) {
    const category = flag.slice('hazard_'.length) as InventoryHazardFilterCategory;
    return getHazardCategoryLabel(category);
  }

  switch (flag) {
    case 'hazard':
      return i18n.t('sc_flag_hazard');
    case 'expired':
      return i18n.t('sc_flag_expired');
    case 'expiring':
      return i18n.t('sc_flag_expiring');
    case 'missing_cas':
      return i18n.t('sc_flag_missing_cas');
    case 'low_remaining':
      return i18n.t('sc_flag_low_remaining');
    case 'ghs_data_review':
      return i18n.t('sc_flag_ghs_review');
    default:
      return flag;
  }
}

export { getLinkScopeLabel, getPriorityLabel, getRequestStatusLabel } from './safetyCenterLabels';

/**
 * Institution name to prefill the center application with: the current lab's,
 * otherwise the first membership that has one.
 */
export function pickPrefillInstitutionName(
  memberships: Array<{ lab_id: string; lab?: { institution_name?: string | null } | null }>,
  currentLabId: string | null,
): string {
  const nameOf = (membership: (typeof memberships)[number] | undefined) => membership?.lab?.institution_name?.trim() ?? '';
  const current = nameOf(memberships.find((membership) => membership.lab_id === currentLabId));
  if (current) return current;
  for (const membership of memberships) {
    const name = nameOf(membership);
    if (name) return name;
  }
  return '';
}

export function buildSafetyCenterDashboardSummary(input: {
  candidates: SafetyCenterLabCandidate[];
  riskItems: SafetyCenterRiskItem[];
  requests: SafetyCenterRequest[];
  wasteLogs: SafetyCenterWasteLog[];
}): SafetyCenterDashboardSummary {
  const assessments = input.riskItems.map((item) => ({
    item,
    assessment: assessRiskItem(item),
  }));
  const labMap = new Map<string, LabRiskAccumulator>();

  input.candidates
    .filter((candidate) => candidate.link_status === 'approved')
    .forEach((candidate) => {
      labMap.set(candidate.lab_id, createLabAccumulator(candidate.lab_id, candidate.lab_name));
    });

  for (const { item, assessment } of assessments) {
    const existing = labMap.get(item.lab_id) ?? createLabAccumulator(item.lab_id, item.lab_name);

    existing.scores.push(assessment.score);
    existing.riskBurden += assessment.score;
    if (assessment.hazardCategories.length > 0) existing.hazardCount += 1;
    if (assessment.hazardCategories.includes('special_high')) existing.highRiskCount += 1;
    if (assessment.flags.includes('expired')) existing.expiredCount += 1;
    if (assessment.flags.includes('expiring')) existing.expiringCount += 1;
    if (assessment.flags.includes('missing_cas')) existing.missingCasCount += 1;
    labMap.set(item.lab_id, existing);
  }

  const labSummaries = Array.from(labMap.values())
    .map(finalizeLabRiskSummary)
    .sort((left, right) => right.riskScore - left.riskScore || right.riskBurden - left.riskBurden);

  return {
    approvedLabCount: input.candidates.filter((candidate) => candidate.link_status === 'approved').length,
    hazardCount: assessments.filter(({ assessment }) => assessment.hazardCategories.length > 0).length,
    highRiskCount: assessments.filter(({ assessment }) => assessment.hazardCategories.includes('special_high')).length,
    flammableCount: assessments.filter(({ assessment }) => assessment.hazardCategories.includes('flammable')).length,
    corrosiveCount: assessments.filter(({ assessment }) => assessment.hazardCategories.includes('corrosive')).length,
    toxicCount: assessments.filter(({ assessment }) => assessment.hazardCategories.includes('toxic')).length,
    otherManagedCount: assessments.filter(({ assessment }) => assessment.hazardCategories.includes('other_managed')).length,
    expiredOrExpiringCount: assessments.filter(({ assessment }) =>
      assessment.flags.includes('expired') || assessment.flags.includes('expiring')
    ).length,
    openRequestCount: input.requests.filter((request) => request.status !== 'resolved').length,
    recentWasteCount: input.wasteLogs.length,
    labSummaries,
  };
}

export function filterRiskItems(input: {
  items: SafetyCenterRiskItem[];
  labId: string;
  riskFlag: string;
  casState: string;
  expiryState: string;
  query: string;
}): SafetyCenterRiskItem[] {
  const normalizedQuery = input.query.trim().toLowerCase();

  return input.items.filter((item) => {
    const assessment = assessRiskItem(item);
    if (input.labId !== 'all' && item.lab_id !== input.labId) return false;

    const matchesRiskFlag = input.riskFlag === 'all'
      || assessment.flags.includes(input.riskFlag as SafetyCenterRiskFlag);
    if (!matchesRiskFlag) return false;

    if (input.casState === 'missing' && item.cas_number?.trim()) return false;
    if (input.casState === 'present' && !item.cas_number?.trim()) return false;

    if (input.expiryState !== 'all') {
      const expiry = getExpiryStatus(hasManufacturerDate(item.manufacturer_date_type) ? item.expiry_date : null);
      if (input.expiryState === 'expired' && expiry?.level !== 'expired') return false;
      if (input.expiryState === 'warning' && expiry?.level !== 'warning' && expiry?.level !== 'critical') return false;
      if (input.expiryState === 'none' && expiry) return false;
    }

    if (!normalizedQuery) return true;

    return [
      item.inventory_name,
      item.lab_name,
      item.cas_number ?? '',
      item.brand ?? '',
      item.product_number ?? '',
      item.cabinet_name ?? '',
      item.storage_location_name ?? '',
    ].join(' ').toLowerCase().includes(normalizedQuery);
  });
}
