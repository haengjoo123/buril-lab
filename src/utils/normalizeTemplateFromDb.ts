import type { ReagentTemplateType } from '../types/fridge';

import { isReagentType } from './reagentModels';

// Code E was used by the original glass bottle, never reuse it for a new model.
export function normalizeTemplateFromDb(raw: unknown): ReagentTemplateType {
    const t = String(raw ?? 'A').trim().toUpperCase();
    if (t === 'E') return 'C';
    if (isReagentType(t)) return t;
    return 'A';
}
