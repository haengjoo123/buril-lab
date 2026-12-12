import { useEffect, useEffectEvent, useState } from 'react';
import { cabinetService, type Cabinet } from '../../services/cabinetService';
import { renderCabinetPreview } from './cabinetPreview';

type Preview = { revision?: number; src: string };
const BATCH_SIZE = 12;

export function useCabinetPreviews(cabinets: Cabinet[]) {
    const [images, setImages] = useState(new Map<string, Preview>());
    const readCache = useEffectEvent(() => images);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const previous = readCache();
        const next = new Map<string, Preview>();
        const pending: Cabinet[] = [];
        for (const cabinet of cabinets) {
            if (cabinet.image_url) continue;
            const cached = previous.get(cabinet.id);
            if (cabinet.layout_revision != null && cached?.revision === cabinet.layout_revision) {
                next.set(cabinet.id, cached);
            } else {
                pending.push(cabinet);
            }
        }

        async function load() {
            // Keep the list usable during loading. Bound the URL size and paint at
            // most one still per frame, including on mobile.
            for (let i = 0; i < pending.length; i += BATCH_SIZE) {
                const batch = pending.slice(i, i + BATCH_SIZE);
                const layouts = await cabinetService.getCabinetPreviewShelves(batch.map(c => c.id), signal)
                    .catch(() => null);
                if (signal.aborted) return;
                if (!layouts) continue;
                for (const cabinet of batch) {
                    const shelves = layouts.get(cabinet.id);
                    if (!shelves?.length) continue;
                    await new Promise(requestAnimationFrame);
                    if (signal.aborted) return;
                    const src = await renderCabinetPreview(cabinet, shelves).catch(() => null);
                    if (signal.aborted) return;
                    if (src) next.set(cabinet.id, { revision: cabinet.layout_revision, src });
                    // Don't hold the first visible cards until a long list finishes.
                    if (i === 0 && batch.length > 3 && cabinet === batch[2]) setImages(new Map(next));
                }
                setImages(new Map(next));
            }
            if (!pending.length && next.size !== previous.size) setImages(next);
        }

        void load();
        return () => controller.abort();
    }, [cabinets]);

    return (cabinet: Cabinet) => {
        const image = images.get(cabinet.id);
        return image && image.revision === cabinet.layout_revision ? image.src : undefined;
    };
}
