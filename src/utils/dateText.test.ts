import { afterEach, describe, expect, it, vi } from 'vitest';
import { dateText, formatMediumDateTime } from './dateText';

const zone = process.env.TZ;
const summer = '2026-07-01T12:00:00Z';
const nextTurn = () => Promise.resolve();

afterEach(() => {
    vi.restoreAllMocks();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

describe('dateText', () => {
    it('gives the text of toLocaleString', () => {
        const options = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } as const;
        for (const locale of ['ko-KR', 'en-US']) {
            for (const value of [summer, '2026-12-25T23:59:59+09:00', 'no date']) {
                const date = new Date(value);
                expect(dateText(date, locale, options)).toBe(date.toLocaleString(locale, options));
            }
        }
    });

    it('builds one formatter for calls made in one go', async () => {
        await nextTurn();
        const Formatter = Intl.DateTimeFormat;
        const build = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
            return new Formatter(...args);
        });
        for (let day = 1; day < 28; day += 1) dateText(new Date(2026, 1, day), 'ko-KR', { day: 'numeric' });
        expect(build).toHaveBeenCalledTimes(1);
    });

    it('follows the device to a time zone with the same offset today and another one in summer', async () => {
        await nextTurn();
        process.env.TZ = 'America/New_York';
        expect(formatMediumDateTime(summer, 'en-US')).toMatch(/8:00/);
        await nextTurn();
        process.env.TZ = 'America/Bogota';
        expect(formatMediumDateTime(summer, 'en-US')).toMatch(/7:00/);
    });
});

describe('formatMediumDateTime', () => {
    it('shows a dash when there is no value', () => {
        expect(formatMediumDateTime(null, 'ko-KR')).toBe('-');
        expect(formatMediumDateTime('', 'ko-KR')).toBe('-');
    });
});
