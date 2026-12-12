import catalog from './reagentModels.json';

export type ReagentTemplateType = keyof typeof catalog;

export const REAGENT_TYPES = Object.keys(catalog) as ReagentTemplateType[];

export function isReagentType(raw: unknown): raw is ReagentTemplateType {
    return typeof raw === 'string' && Object.hasOwn(catalog, raw);
}

export const REAGENT_MODELS = REAGENT_TYPES.map((type) => {
    const entry = catalog[type];
    const url = '/models/reagents/' + entry.file;
    return { ...entry, type, modelUrl: url + '.glb?v=2', detailUrl: url + '.detail.glb', previewUrl: url + '.png' };
});

export function byReagentType<T>(value: (entry: (typeof REAGENT_MODELS)[number]) => T) {
    return Object.fromEntries(REAGENT_MODELS.map((entry) => [entry.type, value(entry)])) as Record<
        ReagentTemplateType,
        T
    >;
}

// Use a wider exit margin so small orbit/zoom changes do not swap models repeatedly.
export function shouldShowDetail(screenPixels: number, detailed: boolean, viewportWidth: number) {
    // On narrow screens the camera's closest distance limits a vial to ~26% of the width.
    const enter = Math.min(115, Math.max(64, viewportWidth * 0.2));
    return screenPixels >= (detailed ? enter * 0.78 : enter);
}

export const MODEL_BY_TYPE = byReagentType((entry) => entry);
