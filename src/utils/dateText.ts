const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * The same text as date.toLocaleString(locale, options), which builds a formatter for every call and is
 * slow in long lists. Calls made in one go share a formatter here. It is dropped right afterwards,
 * because it would also keep the time zone when the device moves to another one.
 */
export function dateText(date: Date, locale: string, options: Intl.DateTimeFormatOptions): string {
    // format() throws on an invalid date; toLocaleString() returns this text.
    if (Number.isNaN(date.getTime())) return 'Invalid Date';
    const key = locale + JSON.stringify(options);
    let formatter = formatters.get(key);
    if (!formatter) {
        if (formatters.size === 0) queueMicrotask(() => formatters.clear());
        formatter = new Intl.DateTimeFormat(locale, options);
        formatters.set(key, formatter);
    }
    return formatter.format(date);
}

/** Medium date with a short time in the given locale; '-' when there is no value. */
export function formatMediumDateTime(value: string | null | undefined, locale: string): string {
    return value ? dateText(new Date(value), locale, { dateStyle: 'medium', timeStyle: 'short' }) : '-';
}
