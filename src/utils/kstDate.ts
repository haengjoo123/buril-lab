/** Korea is UTC+9 all year (no daylight saving since 1988). */
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Day number (days since the epoch) of a moment on the Korean calendar. */
export function kstDayNumber(time: number): number {
    return Math.floor((time + KST_OFFSET_MS) / DAY_MS);
}

/** Calendar date (YYYY-MM-DD) in Korea, whatever the device's time zone. */
export function kstDateString(time: number = Date.now()): string {
    return new Date(time + KST_OFFSET_MS).toISOString().slice(0, 10);
}
