import { CanvasTexture, SRGBColorSpace } from 'three';
import type { ReagentPlacement } from '../../types/fridge';
import { getItemScale, MESH_BASE_WIDTHS, SHELF_BOTTOM_Y, TEMPLATE_DEPTHS, type getShelfLayout } from '../../utils/reagentPlacementMetrics';

type Paint = CanvasRenderingContext2D;
export type ShelfLayout = ReturnType<typeof getShelfLayout>;

function texture(width: number, height: number, draw: (ctx: Paint, w: number, h: number) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext('2d')!, width, height);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    return map;
}

function gradient(ctx: Paint, x: number, y: number, w: number, h: number, stops: [number, string][]) {
    const fill = ctx.createLinearGradient(x, y, x + w, y + h);
    for (const [at, color] of stops) fill.addColorStop(at, color);
    return fill;
}

// A single baked panel replaces individual holes and shadow maps for each shelf.
export function backingMap(width: number, height: number, layout: ShelfLayout, dark: boolean) {
    return texture(Math.min(1024, width * 128), Math.min(1280, height * 128), (ctx, w, h) => {
        ctx.fillStyle = gradient(ctx, 0, 0, w, 0, dark
            ? [[0, '#1c2b3b'], [0.12, '#31455a'], [0.5, '#40566d'], [0.88, '#31455a'], [1, '#1c2b3b']]
            : [[0, '#9aaab6'], [0.06, '#c9d4de'], [0.26, '#dee6ec'], [0.72, '#e1e8ed'], [0.95, '#cbd7df'], [1, '#a4b4c0']]);
        ctx.fillRect(0, 0, w, h);
        for (const { y, clearance } of layout) {
            const top = h * (1 - (y - SHELF_BOTTOM_Y + clearance) / height);
            const gap = h * clearance / height;
            ctx.fillStyle = gradient(ctx, 0, top, 0, gap, [
                [0, '#10213570'], [0.17, '#15283d1c'], [0.66, '#1e395000'], [0.97, '#15283d16'], [1, '#10213546'],
            ]);
            ctx.fillRect(0, top, w, gap);
        }
        ctx.scale(w / width, h / height);
        for (const x of [0.13, width - 0.27]) {
            ctx.fillStyle = dark ? '#203042' : '#94a8b5';
            ctx.fillRect(x, 0, 0.14, height);
            ctx.fillStyle = dark ? '#536a80' : '#c3d0d9';
            ctx.fillRect(x + 0.01, 0, 0.12, height);
            ctx.fillStyle = dark ? '#7995ae' : '#e3edf2';
            ctx.fillRect(x + 0.01, 0, 0.02, height);
            for (let y = 0.08; y < height; y += 0.19) {
                ctx.fillStyle = dark ? '#92aabd' : '#f0f8fd';
                ctx.fillRect(x + 0.043, y + 0.015, 0.054, 0.088);
                ctx.fillStyle = dark ? '#172536' : '#596e7f';
                ctx.fillRect(x + 0.043, y, 0.054, 0.088);
            }
        }
    });
}

export function deckMap(width: number, depth: number, items: ReagentPlacement[], dark: boolean) {
    return texture(Math.min(1024, width * 96), depth * 96, (ctx, w, h) => {
        ctx.fillStyle = gradient(ctx, 0, 0, 0, h, dark
            ? [[0, '#26384b'], [0.1, '#41566b'], [0.83, '#536a81'], [1, '#3a4f65']]
            : [[0, '#b7c5d2'], [0.1, '#d8e1e8'], [0.83, '#ebf1f3'], [1, '#d4dfe6']]);
        ctx.fillRect(0, 0, w, h);
        // Contact shadows use the model footprint, including wide racks and boxes.
        for (const item of items) {
            const scale = getItemScale(item.template, item.width);
            ctx.save();
            ctx.translate((item.position + item.width / 2) * w / 100, (item.depthPosition ?? 50) * h / 100);
            // The wash bottle is centred on its full bounds, including the side spout.
            const footprintWidth = MESH_BASE_WIDTHS[item.template];
            const footprintDepth = TEMPLATE_DEPTHS[item.template];
            const baseWidth = item.template === 'G' ? footprintDepth : footprintWidth;
            ctx.translate((baseWidth - footprintWidth) * scale * w / (2 * width), 0);
            ctx.scale(baseWidth * scale * w / width, footprintDepth * scale * h / depth);
            const shade = ctx.createRadialGradient(0, 0, 0.24, 0, 0, 0.8);
            shade.addColorStop(0, '#07182785');
            shade.addColorStop(0.51, '#10263c47');
            shade.addColorStop(1, '#213e5500');
            ctx.fillStyle = shade;
            ctx.fillRect(-1, -1, 2, 2);
            ctx.restore();
        }
    });
}

export function shelfTag(level: number) {
    return texture(192, 80, (ctx, w, h) => {
        ctx.fillStyle = '#1d5283';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#58d3e0';
        ctx.fillRect(0, 0, 9, h);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 66px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(level + 1).padStart(2, '0'), w / 2 + 3, h / 2 + 3);
    });
}
