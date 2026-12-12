import type { CabinetDimensions, CabinetPreviewShelf } from '../../services/cabinetService';
import { MODEL_BY_TYPE, type ReagentTemplateType } from '../../utils/reagentModels';
import { getItemScale, getShelfLayout, SHELF_BOARD_HEIGHT, SHELF_BOTTOM_Y } from '../../utils/reagentPlacementMetrics';
import { gradient, paintBacking, paintDeck, paintTag } from './cabinetPaint';

// Only the catalog artwork is shared between labs. These are the transparent
// stills rendered from the GLBs for the placement tray.
const artwork = new Map<ReagentTemplateType, Promise<HTMLImageElement>>();

function loadModel(type: ReagentTemplateType) {
    const cached = artwork.get(type);
    if (cached) return cached;
    const image = new Image();
    image.src = MODEL_BY_TYPE[type].previewUrl;
    const ready = image.decode().then(() => image).catch(error => {
        artwork.delete(type);
        throw error;
    });
    artwork.set(type, ready);
    return ready;
}

export async function renderCabinetPreview(
    { width, height, depth }: CabinetDimensions,
    shelves: CabinetPreviewShelf[],
) {
    const types = new Set(shelves.flatMap(s => s.items.map(item => item.template)));
    const models = new Map(await Promise.all([...types].map(async type => [type, await loadModel(type)] as const)));
    const layout = getShelfLayout(shelves, height);

    // Project the front plane and the depth axis separately. Reduce the angle
    // for deep cabinets so that the front posts don't hide the back row.
    const dx = Math.min(depth * 0.29, width * 0.12);
    const dy = Math.min(depth * 0.16, ...layout.map(row => row.clearance * 0.3));
    const slope = dx * dy / (depth * depth);
    const totalWidth = width + dx + 0.4;
    const totalHeight = height + dy + slope * width + 0.6;
    const longEdge = Math.max(totalWidth, totalHeight);
    const scale = 384 / longEdge;
    // Fitting a small cabinet to the card also magnifies its contents. Cap one
    // model unit at 9% of the thumbnail and preserve relative container sizes.
    const itemScale = Math.min(1, longEdge * 0.09);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(totalWidth * scale);
    canvas.height = Math.ceil(totalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    ctx.setTransform(scale, slope * scale, 0, scale, 0.2 * scale, (dy + 0.28) * scale);
    ctx.imageSmoothingQuality = 'high';
    const rect = (x: number, y: number, w: number, h: number, fill: string | CanvasGradient) => {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, h);
    };

    // Enamel top and right side, then the recess inside the two front posts.
    ctx.save();
    ctx.transform(1, 0, -dx, dy, dx - 0.18, -dy - 0.24);
    rect(0, 0, width + 0.36, 1, gradient(ctx, 0, 0, 0, 1, [[0, '#aebfce'], [1, '#f5fafc']]));
    ctx.restore();
    ctx.save();
    ctx.transform(dx, -dy, 0, 1, width + 0.18, 0);
    rect(0, -0.24, 1, height + 0.44, gradient(ctx, 0, 0, 1, 0, [[0, '#8196ac'], [0.14, '#acbece'], [1, '#8ea5bc']]));
    rect(0, height + 0.17, 1, 0.06, '#425b71');
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    rect(0, 0, width, height, gradient(ctx, 0, 0, dx, 0, [[0, '#bbcbd8'], [1, '#8094a7']]));
    ctx.save();
    ctx.translate(dx, -dy);
    paintBacking(width, height, layout, false)(ctx, width, height);
    ctx.restore();

    // Work upwards so each shelf occludes the tops of objects below it.
    for (const { shelf, y, clearance } of layout) {
        const base = height - (y - SHELF_BOTTOM_Y);
        // Scale around each item's centre so its placement and contact shadow agree.
        const items = shelf.items.map(item => {
            if (itemScale === 1) return item;
            const scaledWidth = item.width * itemScale;
            return { ...item, width: scaledWidth, position: item.position + (item.width - scaledWidth) / 2 };
        });
        ctx.save();
        ctx.transform(1, 0, -dx / depth, dy / depth, dx, base - dy);
        paintDeck(width, depth, items, false)(ctx, width, depth);
        ctx.restore();

        for (const item of items.sort((a, b) => (a.depthPosition ?? 50) - (b.depthPosition ?? 50))) {
            const model = MODEL_BY_TYPE[item.template];
            const size = getItemScale(item.template, item.width);
            const back = 1 - (item.depthPosition ?? 50) / 100;
            const x = (item.position + item.width / 2) * width / 100 + dx * back;
            const center = base - dy * back - model.y * size / 2;
            // The tray PNGs frame the longest projected axis at 86% (previews.mjs).
            const span = Math.max(model.x + model.z * 0.3, model.y + model.z * 0.18) * size / 0.86;
            ctx.drawImage(models.get(item.template)!, x - span / 2, center - span / 2, span, span);
        }
        for (const position of shelf.dividers) {
            const x = width * position / 100;
            ctx.save();
            ctx.transform(dx, -dy, 0, 1, x, base);
            rect(0, -clearance, 1, clearance, '#799bb73d');
            ctx.restore();
            rect(x - 0.02, base - clearance, 0.04, clearance, '#58738e');
        }
        rect(0, base, width, SHELF_BOARD_HEIGHT, gradient(ctx, 0, base, 0, SHELF_BOARD_HEIGHT,
            [[0, '#ffffff'], [0.25, '#d7e1e9'], [0.78, '#c0cfdc'], [1, '#526d89']]));
        rect(0, base + SHELF_BOARD_HEIGHT - 0.035, width, 0.04, '#647e96');
    }
    ctx.restore();

    // Folded posts, hinges, blue trim and recessed plinth from the 3D frame.
    for (const x of [-0.18, width]) {
        rect(x, 0, 0.18, height, gradient(ctx, x, 0, 0.18, 0, [[0, '#9badbd'], [0.43, '#f6fbff'], [1, '#99abbb']]));
        rect(x < 0 ? -0.046 : width, 0, 0.046, height, '#286496');
        for (const fraction of height > 5 ? [0.14, 0.5, 0.86] : [0.18, 0.82]) {
            rect(x, height * fraction - 0.16, 0.18, 0.32, '#73889d');
            rect(x, height * fraction - 0.11, 0.18, 0.22, '#bdcdd9');
        }
    }
    rect(-0.18, -0.25, width + 0.36, 0.26, gradient(ctx, 0, -0.25, 0, 0.26,
        [[0, '#f6fbff'], [0.65, '#aebfce'], [1, '#d6e2eb']]));
    rect(-0.15, -0.11, width + 0.3, 0.09, '#2167a6');
    rect(-0.16, height - 0.02, width + 0.32, 0.21, '#9fb4c7');
    rect(-0.1, height + 0.16, width + 0.2, 0.08, '#354e67');
    for (const x of [0, width - 0.4]) rect(x, height + 0.24, 0.4, 0.06, '#263d55');
    for (const { shelf, y } of layout) {
        ctx.save();
        ctx.translate(0.1, height - (y - SHELF_BOTTOM_Y) - 0.012);
        ctx.scale(0.54 / 192, 0.22 / 80);
        paintTag(shelf.level)(ctx, 192, 80);
        ctx.restore();
    }

    // Compress off the paint path. A data URL can be shared by both images
    // and is freed with the list, without persistent storage or an upload.
    return new Promise<string>((resolve, reject) => {
        canvas.toBlob(blob => {
            if (!blob) return reject(new Error('Cabinet image encoding failed'));
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        }, 'image/webp', 0.92);
    });
}
