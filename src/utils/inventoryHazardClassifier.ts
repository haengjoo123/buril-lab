/**
 * Inventory Hazard Classifier
 * ════════════════════════════
 * Classifies inventory items by hazard level using chemical name/CAS patterns
 * and optional GHS H-codes when the caller has them available.
 * Adapts the StorageCompatibilityChecker's classification logic
 * to work with InventoryItem.
 *
 * This enables filtering high-risk reagents directly from the
 * inventory list without requiring cabinet placement data.
 */

import type { InventoryItem } from '../services/inventoryService';
import { classifyStoragePlacement, getStorageGroupLabels, type StorageGroup } from './storageCompatibilityChecker';
import type { ReagentGhsStatus, ReagentPlacement } from '../types/fridge';

/**
 * High-risk storage groups that indicate significant hazard.
 * These are groups that pose serious danger if mishandled.
 */
const HIGH_RISK_GROUPS: StorageGroup[] = [
    'EXPLOSIVE',
    'PYROPHORIC',
    'WATER_REACTIVE',
    'TOXIC_CYANIDE',
    'TOXIC_SULFIDE',
    'TOXIC_AZIDE',
    'ACUTE_TOXIC',
    'ORGANIC_PEROXIDE',
    'OXIDIZER',
    'COMPRESSED_GAS',
];

export type HazardLevel = 'high' | 'none';
export type InventoryHazardFilterCategory =
    | 'special_high'
    | 'flammable'
    | 'corrosive'
    | 'toxic'
    | 'other_managed';

export interface HazardClassification {
    level: HazardLevel;
    groups: StorageGroup[];
    needsReview: boolean;
    filterCategories: InventoryHazardFilterCategory[];
    /** Translation keys for group labels */
    groupLabelKeys: string[];
}

export interface InventoryHazardClassificationOptions {
    hCodes?: string[];
    ghsStatus?: ReagentGhsStatus;
    /** Risk dashboards may surface name candidates as review signals. */
    allowNameCandidates?: boolean;
}

/**
 * Classify an inventory item's hazard level by adapting it
 * to a minimal ReagentPlacement for pattern-based and H-code classification.
 */
export function classifyInventoryHazard(
    item: InventoryItem,
    options: InventoryHazardClassificationOptions = {},
): HazardClassification {
    // Create a minimal adapter compatible with the authoritative storage
    // classifier. Name matches remain review candidates and do not become
    // high-risk inventory categories by themselves.
    const pseudoPlacement: ReagentPlacement = {
        id: item.id,
        reagentId: item.id,
        name: item.name,
        position: 0,
        width: 0,
        template: 'A',
        shelfId: '',
        isAcidic: false,
        isBasic: false,
        hCodes: options.hCodes || [],
        ghsStatus: options.ghsStatus,
        notes: item.memo || '',
        casNo: item.cas_number || '',
        capacity: item.capacity || '',
        brand: item.brand || '',
        productNumber: item.product_number || '',
    };

    const classification = classifyStoragePlacement(pseudoPlacement);
    const groups = options.allowNameCandidates
        ? [...new Set([...classification.groups, ...classification.candidateGroups])]
        : classification.groups;
    const hazardousGroups = groups.filter(g => HIGH_RISK_GROUPS.includes(g));
    const hCodes = new Set(options.hCodes || []);
    const filterCategories = new Set<InventoryHazardFilterCategory>();

    if (hazardousGroups.length > 0) filterCategories.add('special_high');
    if (groups.includes('FLAMMABLE')) filterCategories.add('flammable');
    if (groups.some((group) => (
        group === 'INORGANIC_ACID' || group === 'ORGANIC_ACID' || group === 'BASE'
    )) || hCodes.has('H290') || hCodes.has('H314')) {
        filterCategories.add('corrosive');
    }
    if (groups.some((group) => (
        group === 'ACUTE_TOXIC' || group === 'TOXIC_CYANIDE' ||
        group === 'TOXIC_SULFIDE' || group === 'TOXIC_AZIDE'
    )) || [...hCodes].some((code) => /^(?:H30[01]|H31[01]|H33[01]|H34[01]|H35[01]|H36[012])$/.test(code))) {
        filterCategories.add('toxic');
    }
    if (groups.includes('COMPRESSED_GAS') || [...hCodes].some((code) => /^H4\d{2}$/.test(code))) {
        filterCategories.add('other_managed');
    }

    const visibleGroups = groups.filter((group) => group !== 'GENERAL' && group !== 'ORGANIC_SOLVENT');

    return {
        level: hazardousGroups.length > 0 ? 'high' : 'none',
        groups: visibleGroups,
        needsReview: classification.needsReview,
        filterCategories: [...filterCategories],
        groupLabelKeys: getStorageGroupLabels(visibleGroups),
    };
}
