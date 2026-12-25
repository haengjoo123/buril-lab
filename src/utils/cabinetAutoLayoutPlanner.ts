import { isCabinetLayoutValid } from './cabinetPlacementValidation';
import type {
    CompatibilityPlanIssue,
    CompatibilityPlanPreview,
    ReagentPlacement,
    ShelfData,
    StorageClassification,
} from '../types/fridge';
import {
    checkCabinetCompatibility,
    checkShelfCompatibility,
    classifyStoragePlacement,
    getStorageGroupPriority,
} from './storageCompatibilityChecker';
import {
    createPlacementWithPosition,
    createSlotOverlapTest,
    getItemDepthPct,
    getItemPhysicalHeight,
    getShelfClearanceMap,
    getShelfZones,
} from './reagentPlacementMetrics';

interface PlacementZone {
    shelfId: string;
    shelfLevel: number;
    xStart: number;
    xEnd: number;
    clearanceHeight: number;
    items: ReagentPlacement[];
    /** One placed bottle per distinct set of storage groups. */
    groupSamples: Map<string, ReagentPlacement>;
}

interface ClassifiedPlacementItem {
    item: ReagentPlacement;
    classification: StorageClassification;
}

const POSITION_STEP = 2;
const DEPTH_STEP = 4;
const HEIGHT_MARGIN = 0.1;

const groupKey = (classification: StorageClassification) => classification.groups.join('|');

function countCompatibilityWarnings(shelves: ShelfData[]): number {
    let count = 0;
    checkCabinetCompatibility(shelves).forEach((warnings) => {
        count += warnings.length;
    });
    return count;
}

function getZoneCategory(
    zone: PlacementZone,
    item: ClassifiedPlacementItem,
    classifications: Map<string, StorageClassification>
): number {
    if (zone.items.length === 0) return 1;

    const zonePrimaryGroups = new Set(
        zone.items.map((placed) => classifications.get(placed.id)?.primaryGroup ?? 'GENERAL')
    );

    if (zonePrimaryGroups.size === 1 && zonePrimaryGroups.has(item.classification.primaryGroup)) {
        return 0;
    }

    return 2;
}

function sortZonesForItem(
    zones: PlacementZone[],
    item: ClassifiedPlacementItem,
    classifications: Map<string, StorageClassification>
): PlacementZone[] {
    const preferUpperShelves = item.classification.primaryGroup === 'GENERAL';
    const categories = new Map(zones.map((zone) => [zone, getZoneCategory(zone, item, classifications)] as const));

    return [...zones].sort((a, b) => {
        const aCategory = categories.get(a)!;
        const bCategory = categories.get(b)!;
        if (aCategory !== bCategory) return aCategory - bCategory;

        if (aCategory === 0 && a.items.length !== b.items.length) {
            return b.items.length - a.items.length;
        }

        if (a.shelfLevel !== b.shelfLevel) {
            return preferUpperShelves
                ? b.shelfLevel - a.shelfLevel
                : a.shelfLevel - b.shelfLevel;
        }

        const aWidth = a.xEnd - a.xStart;
        const bWidth = b.xEnd - b.xStart;
        if (aWidth !== bWidth) return bWidth - aWidth;

        return a.xStart - b.xStart;
    });
}

function findOpenSlot(
    zone: PlacementZone,
    item: ReagentPlacement,
    cabinetWidth: number,
    cabinetDepth: number
): { position: number; depthPosition: number } | null {
    const maxPosition = zone.xEnd - item.width;
    if (maxPosition < zone.xStart) return null;

    const depthPct = getItemDepthPct(item.template, item.width, cabinetDepth);
    const depthHalf = depthPct / 2;
    const minDepth = 5 + depthHalf;
    const maxDepth = 95 - depthHalf;
    const overlaps = createSlotOverlapTest(item, zone.items, cabinetWidth, cabinetDepth);

    for (let position = zone.xStart; position <= maxPosition; position += POSITION_STEP) {
        for (let depthPosition = maxDepth; depthPosition >= minDepth; depthPosition -= DEPTH_STEP) {
            if (!overlaps(position, depthPosition)) return { position, depthPosition };
        }
    }

    return null;
}

function createPlanIssue(
    item: ClassifiedPlacementItem,
    messageKey: string
): CompatibilityPlanIssue {
    return {
        itemId: item.item.id,
        itemName: item.item.name,
        group: item.classification.primaryGroup,
        messageKey,
    };
}

function hasMoved(original: ReagentPlacement, next: ReagentPlacement): boolean {
    return (
        original.shelfId !== next.shelfId ||
        Math.abs(original.position - next.position) > 0.5 ||
        Math.abs((original.depthPosition ?? 50) - (next.depthPosition ?? 50)) > 0.5
    );
}

export function buildCabinetAutoLayoutPlan(
    shelves: ShelfData[],
    cabinetWidth: number,
    cabinetHeight: number,
    cabinetDepth: number
): CompatibilityPlanPreview {
    const originalItems = shelves.flatMap((shelf) => shelf.items);
    const beforeWarningCount = countCompatibilityWarnings(shelves);

    if (originalItems.length === 0) {
        return {
            plannedShelves: shelves,
            beforeWarningCount,
            afterWarningCount: beforeWarningCount,
            movedItemCount: 0,
            movedItemIds: [],
            reviewItems: [],
            unplacedItems: [],
            canApply: false,
        };
    }

    const clearanceByShelfId = getShelfClearanceMap(shelves, cabinetHeight);
    const plannedShelves: ShelfData[] = shelves.map((shelf) => ({
        ...shelf,
        items: [],
    }));
    const plannedShelfById = new Map(plannedShelves.map((shelf) => [shelf.id, shelf]));
    const classifications = new Map<string, StorageClassification>();
    const reviewItems: CompatibilityPlanIssue[] = [];
    const unplacedItems: CompatibilityPlanIssue[] = [];

    const confidenceOrder = {
        high: 0,
        medium: 1,
        low: 2,
        review: 3,
    } as const;

    const itemsToPlace: ClassifiedPlacementItem[] = originalItems
        .map((item) => {
            const classification = classifyStoragePlacement(item);
            classifications.set(item.id, classification);
            return { item, classification };
        })
        .sort((a, b) => {
            const priorityDiff =
                getStorageGroupPriority(a.classification.primaryGroup) -
                getStorageGroupPriority(b.classification.primaryGroup);
            if (priorityDiff !== 0) return priorityDiff;

            const confidenceDiff =
                confidenceOrder[a.classification.confidence] -
                confidenceOrder[b.classification.confidence];
            if (confidenceDiff !== 0) return confidenceDiff;

            if (a.item.width !== b.item.width) return b.item.width - a.item.width;
            return a.item.name.localeCompare(b.item.name);
        });

    const zones: PlacementZone[] = [...shelves]
        .sort((a, b) => a.level - b.level)
        .flatMap((shelf) =>
            getShelfZones(shelf.dividers).map((zone) => ({
                shelfId: shelf.id,
                shelfLevel: shelf.level,
                xStart: zone.xStart,
                xEnd: zone.xEnd,
                clearanceHeight: clearanceByShelfId.get(shelf.id) ?? 0,
                items: [],
                groupSamples: new Map<string, ReagentPlacement>(),
            }))
        );

    // The pair rules read only the storage groups, so one verdict per pair of group sets is enough.
    const verdicts = new Map<string, boolean>();
    const isCompatible = (zone: PlacementZone, candidate: ClassifiedPlacementItem): boolean => {
        const candidateKey = groupKey(candidate.classification);
        for (const [placedKey, sample] of zone.groupSamples) {
            const key = `${placedKey}>${candidateKey}`;
            let compatible = verdicts.get(key);
            if (compatible === undefined) {
                compatible = checkShelfCompatibility([sample, candidate.item], []).length === 0;
                verdicts.set(key, compatible);
            }
            if (!compatible) return false;
        }
        return true;
    };

    for (const classifiedItem of itemsToPlace) {
        const itemHeight = getItemPhysicalHeight(classifiedItem.item.template, classifiedItem.item.width);

        if (classifiedItem.classification.confidence === 'review') {
            reviewItems.push(createPlanIssue(classifiedItem, 'cabinet_auto_place_review_identity'));
            unplacedItems.push(createPlanIssue(classifiedItem, 'cabinet_auto_place_unplaced_identity'));
            continue;
        }

        if (!zones.some((zone) => itemHeight + HEIGHT_MARGIN <= zone.clearanceHeight)) {
            unplacedItems.push(createPlanIssue(classifiedItem, 'cabinet_auto_place_unplaced_height'));
            continue;
        }

        const candidateZones = sortZonesForItem(zones, classifiedItem, classifications);
        let placed = false;
        let hasCompatibleZone = false;

        for (const zone of candidateZones) {
            if (itemHeight + HEIGHT_MARGIN > zone.clearanceHeight) continue;
            if (!isCompatible(zone, classifiedItem)) continue;
            hasCompatibleZone = true;

            const slot = findOpenSlot(zone, classifiedItem.item, cabinetWidth, cabinetDepth);
            if (!slot) continue;

            const placedItem = createPlacementWithPosition(
                classifiedItem.item,
                zone.shelfId,
                slot.position,
                slot.depthPosition
            );

            zone.items.push(placedItem);
            zone.groupSamples.set(groupKey(classifiedItem.classification), placedItem);
            plannedShelfById.get(zone.shelfId)?.items.push(placedItem);
            placed = true;

            if (classifiedItem.classification.needsReview) {
                reviewItems.push(createPlanIssue(classifiedItem, 'cabinet_auto_place_review_general'));
            }

            break;
        }

        if (!placed) {
            unplacedItems.push(
                createPlanIssue(
                    classifiedItem,
                    hasCompatibleZone
                        ? 'cabinet_auto_place_unplaced_space'
                        : 'cabinet_auto_place_unplaced_conflict'
                )
            );
        }
    }

    plannedShelves.forEach((shelf) => {
        shelf.items.sort((a, b) => {
            if (a.position !== b.position) return a.position - b.position;
            return (b.depthPosition ?? 50) - (a.depthPosition ?? 50);
        });
    });

    const afterWarningCount = countCompatibilityWarnings(plannedShelves);
    const plannedById = new Map<string, ReagentPlacement>();
    for (const shelf of plannedShelves) {
        for (const item of shelf.items) {
            if (!plannedById.has(item.id)) plannedById.set(item.id, item);
        }
    }
    const movedItemIds = originalItems
        .filter((item) => {
            const nextItem = plannedById.get(item.id);
            return nextItem ? hasMoved(item, nextItem) : false;
        })
        .map((item) => item.id);

    return {
        plannedShelves,
        beforeWarningCount,
        afterWarningCount,
        movedItemCount: movedItemIds.length,
        movedItemIds,
        reviewItems,
        unplacedItems,
        canApply: isCabinetLayoutValid(plannedShelves, { cabinetWidth, cabinetHeight, cabinetDepth })
            && afterWarningCount === 0
            && reviewItems.length === 0
            && unplacedItems.length === 0,
    };
}
