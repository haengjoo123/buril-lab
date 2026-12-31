import { describe, expect, it } from 'vitest';
import i18n from '../../locales/i18n';
import type { SafetyCenterLabCandidate, SafetyCenterRiskItem } from './types';
import {
  assessRiskItem,
  buildSafetyCenterDashboardSummary,
  filterRiskItems,
  getLinkScopeLabel,
  pickPrefillInstitutionName,
} from './safetyCenterUtils';

function createRiskItem(overrides: Partial<SafetyCenterRiskItem> = {}): SafetyCenterRiskItem {
  return {
    source_type: 'inventory',
    item_id: overrides.item_id ?? 'item-1',
    lab_id: overrides.lab_id ?? 'lab-1',
    lab_name: overrides.lab_name ?? 'Lab 1',
    inventory_name: overrides.inventory_name ?? 'Acetone',
    brand: null,
    product_number: null,
    cas_number: '67-64-1',
    quantity: 1,
    capacity: '500 mL',
    storage_type: 'other',
    cabinet_name: null,
    storage_location_name: null,
    expiry_date: null,
    manufacturer_date_type: 'unlabeled',
    received_date: null,
    opened_date: null,
    remaining_percent: 100,
    ghs_h_codes: ['H225'],
    ghs_data_status: 'success',
    ghs_fetched_at: '2026-08-07T00:00:00.000Z',
    ghs_expires_at: '2026-08-14T00:00:00.000Z',
    created_at: '2026-08-07T00:00:00.000Z',
    updated_at: '2026-08-07T00:00:00.000Z',
    ...overrides,
  };
}

function createCandidate(labId: string, labName: string): SafetyCenterLabCandidate {
  return {
    lab_id: labId,
    lab_name: labName,
    institution_name: null,
    institution_type: null,
    research_field: null,
    created_at: '2026-08-07T00:00:00.000Z',
    link_id: `link-${labId}`,
    link_status: 'approved',
    link_scope: ['summary', 'risk_detail'],
    requested_at: null,
    responded_at: null,
  };
}

describe('Safety Center risk scoring v2', () => {
  it('scores ordinary flammables instead of treating them as zero hazard', () => {
    const assessment = assessRiskItem(createRiskItem());

    expect(assessment.hazardCategories).toContain('flammable');
    expect(assessment.flags).toContain('hazard_flammable');
    expect(assessment.flags).not.toContain('hazard_special_high');
    expect(assessment.hazardScore).toBe(30);
    expect(assessment.score).toBe(30);
  });

  it('applies expiry risk to minimum shelf life but excludes unlabeled dates', () => {
    const minimumShelfLife = assessRiskItem(createRiskItem({
      expiry_date: '2000-01-01',
      manufacturer_date_type: 'minimum_shelf_life',
    }));
    const unlabeled = assessRiskItem(createRiskItem({
      expiry_date: '2000-01-01',
      manufacturer_date_type: 'unlabeled',
    }));

    expect(minimumShelfLife.flags).toContain('expired');
    expect(unlabeled.flags).not.toContain('expired');
  });

  it('calls a bottle in its last days expiring, not expired, at the same weight', () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const [last, passed] = [soon, '2000-01-01'].map((expiry_date) => assessRiskItem(createRiskItem({
      expiry_date,
      manufacturer_date_type: 'expiry',
    })));

    expect(last.flags).toContain('expiring');
    expect(last.flags).not.toContain('expired');
    expect(last.score).toBe(passed.score);
  });

  it('scores corrosive H-codes from the GHS payload', () => {
    const assessment = assessRiskItem(createRiskItem({
      inventory_name: 'Hydrochloric acid',
      cas_number: '7647-01-0',
      ghs_h_codes: ['H314'],
    }));

    expect(assessment.hazardCategories).toContain('corrosive');
    expect(assessment.flags).toContain('hazard_corrosive');
    expect(assessment.score).toBe(30);
  });

  it('caps overlapping category contribution instead of double-counting special high toxicity', () => {
    const assessment = assessRiskItem(createRiskItem({
      inventory_name: 'Sodium azide',
      cas_number: '26628-22-8',
      ghs_h_codes: [],
    }));

    expect(assessment.hazardCategories).toEqual(expect.arrayContaining(['special_high', 'toxic']));
    expect(assessment.hazardScore).toBe(65);
    expect(assessment.riskBand).toBe('critical');
  });

  it('keeps missing CAS as a small data-quality contribution', () => {
    const assessment = assessRiskItem(createRiskItem({
      inventory_name: 'Unidentified sample',
      cas_number: null,
      ghs_h_codes: [],
      ghs_data_status: null,
    }));

    expect(assessment.hazardScore).toBe(0);
    expect(assessment.dataQualityScore).toBe(5);
    expect(assessment.flags).toContain('missing_cas');
    expect(assessment.riskBand).toBe('review');
  });

  it('keeps normalized lab risk stable when identical low-risk rows are duplicated', () => {
    const oneItem = createRiskItem({ item_id: 'a-1', lab_id: 'lab-a', lab_name: 'Lab A' });
    const tenItems = Array.from({ length: 10 }, (_, index) => createRiskItem({
      item_id: `b-${index}`,
      lab_id: 'lab-b',
      lab_name: 'Lab B',
    }));
    const summary = buildSafetyCenterDashboardSummary({
      candidates: [createCandidate('lab-a', 'Lab A'), createCandidate('lab-b', 'Lab B')],
      riskItems: [oneItem, ...tenItems],
      requests: [],
      wasteLogs: [],
    });
    const labA = summary.labSummaries.find((lab) => lab.labId === 'lab-a');
    const labB = summary.labSummaries.find((lab) => lab.labId === 'lab-b');

    expect(labA?.riskScore).toBe(labB?.riskScore);
    expect(labA?.riskBurden).toBe(30);
    expect(labB?.riskBurden).toBe(300);
  });

  it('filters Safety Center rows by detailed hazard category', () => {
    const flammable = createRiskItem({ item_id: 'flammable', inventory_name: 'Acetone' });
    const corrosive = createRiskItem({
      item_id: 'corrosive',
      inventory_name: 'Hydrochloric acid',
      cas_number: '7647-01-0',
      ghs_h_codes: ['H314'],
    });

    const result = filterRiskItems({
      items: [flammable, corrosive],
      labId: 'all',
      riskFlag: 'hazard_corrosive',
      casState: 'all',
      expiryState: 'all',
      query: '',
    });

    expect(result.map((item) => item.item_id)).toEqual(['corrosive']);
  });

  it('does not present an approved lab with no risk rows as an evaluated zero', () => {
    const summary = buildSafetyCenterDashboardSummary({
      candidates: [createCandidate('lab-empty', 'Empty Lab')],
      riskItems: [],
      requests: [],
      wasteLogs: [],
    });

    expect(summary.labSummaries[0]).toMatchObject({
      evaluationStatus: 'no_items',
      riskScore: 0,
      totalItems: 0,
    });
  });
});

describe('getLinkScopeLabel', () => {
  it('maps stored link scopes to readable labels and passes unknown scopes through', async () => {
    await i18n.changeLanguage('ko');
    expect(['summary', 'risk_detail', 'exports'].map(getLinkScopeLabel)).toEqual(['요약', '위험 상세', '내보내기']);
    expect(getLinkScopeLabel('future_scope')).toBe('future_scope');
    // The waste policy scope the database already uses has its own label too.
    expect(getLinkScopeLabel('waste_management')).not.toBe('waste_management');
  });
});

describe('pickPrefillInstitutionName', () => {
  const membership = (labId: string, institutionName?: string | null) => ({
    lab_id: labId,
    lab: { institution_name: institutionName },
  });

  it('prefers the current lab and falls back to any lab with an institution name', () => {
    expect(pickPrefillInstitutionName([
      membership('lab-a', 'A University'),
      membership('lab-b', '  B Institute  '),
    ], 'lab-b')).toBe('B Institute');
    expect(pickPrefillInstitutionName([
      membership('lab-a', null),
      membership('lab-b', 'B Institute'),
    ], 'lab-a')).toBe('B Institute');
  });

  it('returns an empty string when no lab has an institution name', () => {
    expect(pickPrefillInstitutionName([membership('lab-a', '   ')], 'lab-a')).toBe('');
    expect(pickPrefillInstitutionName([], null)).toBe('');
  });
});
