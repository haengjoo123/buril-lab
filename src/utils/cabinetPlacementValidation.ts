import type { ReagentPlacement, ShelfData } from '../types/fridge';
import { getItemDepthPct, getItemPhysicalHeight, getItemVisualWidthPct, getShelfClearanceHeight } from './reagentPlacementMetrics';

export interface PlacementDimensions { cabinetWidth: number; cabinetHeight: number; cabinetDepth: number }

/** A resize keeps the pointer and the object's centre aligned. */
export function resizedPlacement(position: number, width: number, scale: number) {
    const nextWidth = width * scale;
    return { position: position + (width - nextWidth) / 2, width: nextWidth };
}

/** Only a newly placed template may start at the smaller size. */
export function initialPlacementScale(position: number, width: number, canShrink: boolean,
    collides: (position: number, width: number) => boolean) {
    if (!collides(position, width)) return 1;
    if (canShrink) {
        const small = resizedPlacement(position, width, 0.8);
        if (!collides(small.position, small.width)) return 0.8;
    }
    return null;
}

export function hasPlacementCollision(shelves: ShelfData[], dimensions: PlacementDimensions, candidate: Pick<ReagentPlacement, 'shelfId' | 'position' | 'width' | 'depthPosition' | 'template'>, ignoreId?: string): boolean {
    const shelf = shelves.find(s => s.id === candidate.shelfId);
    const { position, width, template } = candidate;
    const depth = candidate.depthPosition ?? 50;
    if (!shelf || ![position, width, depth, dimensions.cabinetWidth, dimensions.cabinetHeight, dimensions.cabinetDepth].every(Number.isFinite) || dimensions.cabinetWidth <= 0 || dimensions.cabinetHeight <= 0 || dimensions.cabinetDepth <= 0 || width <= 0 || position < 0 || position + width > 100) return true;
    const halfX = getItemVisualWidthPct(template, width, dimensions.cabinetWidth) / 2;
    const halfZ = getItemDepthPct(template, width, dimensions.cabinetDepth) / 2;
    const center = position + width / 2;
    if (center - halfX < 1 || center + halfX > 99 || depth - halfZ < 1 || depth + halfZ > 99) return true;
    if (getItemPhysicalHeight(template, width) + 0.05 > getShelfClearanceHeight(shelves, dimensions.cabinetHeight, shelf) + 1e-9) return true;
    if (shelf.dividers.some(d => d >= center - halfX - 1 && d <= center + halfX + 1)) return true;
    return shelf.items.some(item => {
        if (item.id === ignoreId) return false;
        const otherHalfX = getItemVisualWidthPct(item.template, item.width, dimensions.cabinetWidth) / 2;
        const otherHalfZ = getItemDepthPct(item.template, item.width, dimensions.cabinetDepth) / 2;
        return Math.abs(center - item.position - item.width / 2) < halfX + otherHalfX + 0.5
            && Math.abs(depth - (item.depthPosition ?? 50)) < halfZ + otherHalfZ + 0.5;
    });
}

export function isCabinetLayoutValid(shelves: ShelfData[], dimensions: PlacementDimensions): boolean {
    if (!shelves.length || shelves.some(s => getShelfClearanceHeight(shelves, dimensions.cabinetHeight, s) < 0.2 - 1e-9)) return false;
    return shelves.every(s => s.items.every(item => !hasPlacementCollision(shelves, dimensions, item, item.id)));
}
