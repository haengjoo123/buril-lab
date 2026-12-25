/** A finite number, also when a row carries it as text; null for anything else. */
export function asNumberOrNull(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

/** The strings in an array; an empty list for anything else. */
export function asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Text of a thrown value: Supabase errors are plain objects with a message, not Error instances. */
export function errorMessageOf(error: unknown): string {
    return error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : String(error ?? '');
}
