import { BoxGeometry, Color, Float32BufferAttribute, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHELF_BOARD_HEIGHT, SHELF_BOTTOM_Y } from '../../utils/reagentPlacementMetrics';

const WALL = 0.12;
const lightSteel = {
    paint: 0xe7eff2, post: 0xd9e4e9, board: 0xc1cdd4, edge: 0xf7fcff,
    shadow: 0x657d8d, steel: 0xa4b6c2, blue: 0x246eae, base: 0x294159,
};
const darkSteel = {
    paint: 0x34465c, post: 0x435971, board: 0x2d4054, edge: 0x7991aa,
    shadow: 0x17283b, steel: 0x678198, blue: 0x62b5ee, base: 0x162237,
};

// Bake all fittings into the same vertex-coloured mesh as their parent panel.
function steelParts() {
    const parts: BufferGeometry[] = [];
    function block(x: number, y: number, z: number, w: number, h: number, d: number, tone: number, radius = 0) {
        const geometry = radius
            ? new RoundedBoxGeometry(w, h, d, 1, radius)
            : new BoxGeometry(w, h, d).toNonIndexed();
        geometry.translate(x, y, z);
        geometry.deleteAttribute('uv');
        const count = geometry.getAttribute('position').count;
        const color = new Color(tone);
        const rgb = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) color.toArray(rgb, i * 3);
        geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
        parts.push(geometry);
    }
    return { block, merge: () => mergeGeometries(parts) };
}

export function cabinetSteel(width: number, height: number, depth: number, dark: boolean, hideTop: boolean) {
    const { block, merge } = steelParts();
    const c = dark ? darkSteel : lightSteel;
    const bottom = SHELF_BOTTOM_Y;
    const mid = bottom + height / 2;
    const top = bottom + height;
    const front = depth / 2;
    const half = width / 2;

    block(0, mid, -front - WALL / 2, width + WALL * 2, height, WALL, c.paint);
    for (const side of [-1, 1]) {
        block(side * (half + WALL / 2), mid, 0, WALL, height, depth, c.paint);
        block(side * (half + WALL + 0.008), mid, 0, 0.016, height - 0.18, depth - 0.2, c.post);
        // Rolled front posts, reveal and enamel stripe.
        block(side * (half + 0.086), mid, front + 0.054, 0.18, height + 0.04, 0.214, c.post, 0.032);
        block(side * (half + 0.012), mid, front + 0.161, 0.028, height, 0.013, c.shadow);
        block(side * (half + 0.046), mid, front + 0.166, 0.023, height, 0.009, c.blue);
        for (const frac of height > 5 ? [0.14, 0.5, 0.86] : [0.18, 0.82]) {
            const y = bottom + height * frac;
            block(side * (half + 0.111), y, front + 0.172, 0.115, 0.33, 0.075, c.shadow);
            block(side * (half + 0.111), y, front + 0.198, 0.128, 0.233, 0.047, c.steel);
        }
        for (const z of [-1, 1]) {
            block(side * (half - 0.21), bottom - 0.249, z * (front - 0.16), 0.373, 0.094, 0.34, c.base);
        }
    }
    if (!hideTop) {
        block(0, top + 0.09, -0.06, width + 0.26, 0.18, depth + WALL, c.paint);
        block(0, top + 0.11, front + 0.021, width + 0.36, 0.27, 0.298, c.paint, 0.045);
        block(0, top + 0.048, front + 0.171, width + 0.274, 0.069, 0.008, c.blue);
        block(0, top + 0.144, front + 0.176, width + 0.274, 0.021, 0.005, c.edge);
    }
    // Recess the plinth below the working surface of the bottom shelf.
    block(0, bottom - 0.105, 0.009, width + 0.334, 0.169, depth + 0.294, c.steel, 0.032);
    block(0, bottom - 0.207, 0.02, width + 0.13, 0.066, depth + 0.112, c.base);
    block(0, bottom - 0.038, front + 0.164, width + 0.18, 0.036, 0.015, c.base);
    return merge();
}

export function shelfSteel(width: number, depth: number, height: number, floor: boolean, dividers: number[], dark: boolean) {
    const { block, merge } = steelParts();
    const c = dark ? darkSteel : lightSteel;
    const thickness = floor ? 0.05 : SHELF_BOARD_HEIGHT;
    const front = depth / 2;
    block(0, -thickness / 2, 0, width, thickness, depth, c.board);
    if (!floor) {
        block(0, -0.079, front + 0.049, width - 0.013, 0.219, 0.096, c.paint, 0.025);
        block(0, 0.032, front + 0.047, width - 0.025, 0.025, 0.122, c.edge);
        block(0, -0.172, front + 0.092, width - 0.04, 0.024, 0.023, c.steel);
        block(0, -0.196, front + 0.02, width - 0.03, 0.021, 0.073, c.shadow);
        for (const side of [-1, 1]) {
            const x = side * (width / 2 - 0.066);
            block(x, -0.222, front - 0.13, 0.126, 0.09, 0.272, c.steel);
            block(x, -0.282, front - 0.09, 0.083, 0.073, 0.074, c.shadow);
        }
    }
    for (const position of dividers) {
        const x = width * (position / 100 - 0.5);
        block(x, 0.032, 0, 0.074, 0.064, depth - 0.05, c.steel);
        block(x, height / 2, front, 0.032, height, 0.032, c.shadow);
    }
    return merge();
}
