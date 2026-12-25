import type { ReagentPlacement, ReagentTemplateType, ShelfData } from '../types/fridge';

import { byReagentType } from './reagentModels';

export const CONTAINER_BASE_WIDTHS = byReagentType(model => model.width);
export const TEMPLATE_DEPTHS = byReagentType(model => model.z);
export const MESH_BASE_WIDTHS = byReagentType(model => model.x);
export const TEMPLATE_HEIGHTS = byReagentType(model => model.y);

export interface ShelfZone {
    xStart: number;
    xEnd: number;
}

export const SHELF_BOTTOM_Y = -0.25;
const SHELF_BOTTOM_OFFSET = 0.02;
export const SHELF_BOARD_HEIGHT = 0.2;
export const DEFAULT_HEIGHT_WEIGHT = 100;
const WALL_MARGIN_PCT = 4;
const DIVIDER_MARGIN_PCT = 2;

export function getItemScale(template: ReagentTemplateType, width: number): number {
    return width / (CONTAINER_BASE_WIDTHS[template] || 10);
}

export function getItemVisualWidthPct(
    template: ReagentTemplateType,
    width: number,
    cabinetWidth: number
): number {
    const scale = getItemScale(template, width);
    const visualWidth = (MESH_BASE_WIDTHS[template] || 0.5) * scale;
    return (visualWidth / cabinetWidth) * 100;
}

export function getItemDepthPct(
    template: ReagentTemplateType,
    width: number,
    cabinetDepth: number
): number {
    const scale = getItemScale(template, width);
    return ((TEMPLATE_DEPTHS[template] || 0.44) * scale / cabinetDepth) * 100;
}

export function getItemPhysicalHeight(
    template: ReagentTemplateType,
    width: number
): number {
    const scale = getItemScale(template, width);
    return (TEMPLATE_HEIGHTS[template] || 1) * scale;
}

type ShelfHeight = Pick<ShelfData, 'level' | 'heightWeight'>;

export const shelfWeight = (shelf: ShelfHeight) => shelf.heightWeight ?? DEFAULT_HEIGHT_WEIGHT;

// Only the clear space is proportional. The floor and steel boards keep their thickness.
function heightPerWeight(shelves: ShelfHeight[], cabinetHeight: number) {
    const usable = cabinetHeight - SHELF_BOTTOM_OFFSET - (shelves.length - 1) * SHELF_BOARD_HEIGHT;
    return usable / (shelves.reduce((sum, shelf) => sum + shelfWeight(shelf), 0) || 1);
}

export function getShelfClearanceHeight(shelves: ShelfData[], cabinetHeight: number, shelf: ShelfData) {
    return heightPerWeight(shelves, cabinetHeight) * shelfWeight(shelf);
}

export function getShelfLayout<T extends ShelfHeight>(shelves: T[], cabinetHeight: number) {
    const unit = heightPerWeight(shelves, cabinetHeight);
    let y = SHELF_BOTTOM_Y + SHELF_BOTTOM_OFFSET;
    return [...shelves].sort((a, b) => a.level - b.level).map(shelf => {
        const clearance = unit * shelfWeight(shelf);
        const row = { shelf, y, clearance };
        y += clearance + SHELF_BOARD_HEIGHT;
        return row;
    });
}

export function getShelfClearanceMap(shelves: ShelfData[], cabinetHeight: number): Map<string, number> {
    return new Map(getShelfLayout(shelves, cabinetHeight).map(({ shelf, clearance }) => [shelf.id, clearance]));
}

export function getShelfZones(dividers: number[]): ShelfZone[] {
    const sortedDividers = [...dividers].sort((a, b) => a - b);
    const boundaries = [0, ...sortedDividers, 100];
    const zones: ShelfZone[] = [];

    for (let i = 0; i < boundaries.length - 1; i++) {
        const rawStart = boundaries[i];
        const rawEnd = boundaries[i + 1];
        const xStart = rawStart + (rawStart === 0 ? WALL_MARGIN_PCT : DIVIDER_MARGIN_PCT);
        const xEnd = rawEnd - (rawEnd === 100 ? WALL_MARGIN_PCT : DIVIDER_MARGIN_PCT);

        if (xEnd - xStart > 2) {
            zones.push({ xStart, xEnd });
        }
    }

    return zones;
}

/** Overlap test for one container against the bottles already on a shelf; every box is measured once. */
export function createSlotOverlapTest(
    container: Pick<ReagentPlacement, 'template' | 'width'>,
    placedItems: readonly ReagentPlacement[],
    cabinetWidth: number,
    cabinetDepth: number,
    gapXPct = 0,
    gapZPct = 0,
): (position: number, depthPosition: number) => boolean {
    const box = (item: Pick<ReagentPlacement, 'template' | 'width'>) => {
        const visualWidth = getItemVisualWidthPct(item.template, item.width, cabinetWidth);
        const depth = getItemDepthPct(item.template, item.width, cabinetDepth);
        return (position: number, depthPosition: number) => ({
            xStart: position + item.width / 2 - visualWidth / 2 - gapXPct / 2,
            xEnd: position + item.width / 2 + visualWidth / 2 + gapXPct / 2,
            zStart: depthPosition - depth / 2 - gapZPct / 2,
            zEnd: depthPosition + depth / 2 + gapZPct / 2,
        });
    };
    const placed = placedItems.map((item) => box(item)(item.position, item.depthPosition ?? 50));
    const at = box(container);
    return (position, depthPosition) => {
        const c = at(position, depthPosition);
        return placed.some((p) => !(c.xEnd <= p.xStart || c.xStart >= p.xEnd) && !(c.zEnd <= p.zStart || c.zStart >= p.zEnd));
    };
}

export function createPlacementWithPosition(
    item: ReagentPlacement,
    shelfId: string,
    position: number,
    depthPosition: number
): ReagentPlacement {
    return {
        ...item,
        shelfId,
        position,
        depthPosition,
    };
}
