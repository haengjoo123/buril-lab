import { CanvasTexture, SRGBColorSpace } from 'three';
import type { ReagentPlacement } from '../../types/fridge';
import { paintBacking, paintDeck, paintTag, type ShelfLayout } from './cabinetPaint';

export type { ShelfLayout };

function texture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext('2d')!, width, height);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    return map;
}

export function backingMap(width: number, height: number, layout: ShelfLayout, dark: boolean) {
    return texture(Math.min(1024, width * 128), Math.min(1280, height * 128), paintBacking(width, height, layout, dark));
}

export function deckMap(width: number, depth: number, items: ReagentPlacement[], dark: boolean) {
    return texture(Math.min(1024, width * 96), depth * 96, paintDeck(width, depth, items, dark));
}

export function shelfTag(level: number) {
    return texture(192, 80, paintTag(level));
}
