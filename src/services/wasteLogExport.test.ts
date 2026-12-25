import { beforeEach, describe, expect, it, vi } from 'vitest';

type Rows = Record<string, unknown>[];
const server = vi.hoisted(() => ({
    tables: {} as Record<string, Rows>, limits: { maxRows: 1000 }, requests: [] as URL[],
}));

vi.mock('./supabaseClient', async () => {
    const { createFakeSupabase } = await import('../testing/fakePostgrest');
    const { client, requests } = createFakeSupabase(server.tables, server.limits);
    server.requests = requests;
    return { supabase: client };
});
const labState = vi.hoisted(() => ({ currentLabId: 'lab-1' }));
vi.mock('../store/useLabStore', () => ({ useLabStore: { getState: () => labState } }));

import { fakeUuid } from '../testing/fakePostgrest';
import { fetchAllWasteLogs } from './wasteLogService';

const CATEGORIES = ['ACID', 'ALKALI', 'ORGANIC_HALOGEN'];
const record = (index: number) => ({
    id: fakeUuid(index), lab_id: 'lab-1', chemicals: [], disposal_category: CATEGORIES[index % 3],
    handler_name: index % 4 ? `handler-${index % 4}` : null,
    created_at: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
});
const records = (count: number) => Array.from({ length: count }, (_, index) => record(index));

/** Answers each read of the table in turn; the last answer repeats. */
function answerReads(...answers: Rows[]) {
    let reads = 0;
    Object.defineProperty(server.tables, 'waste_logs', {
        configurable: true, get: () => answers[Math.min(reads++, answers.length - 1)],
    });
}

beforeEach(() => {
    labState.currentLabId = 'lab-1';
    server.limits.maxRows = 1000;
    server.requests.length = 0;
});

describe('reading every waste log for an export', () => {
    it.each([
        ['disposal_category', 'asc'], ['disposal_category', 'desc'], ['handler_name', 'asc'], ['handler_name', 'desc'],
    ] as const)('returns each of 2,500 records once when many share the same %s (%s)', async (sortBy, sortOrder) => {
        const rows = records(2500);
        answerReads(rows);
        const logs = await fetchAllWasteLogs({ sortBy, sortOrder });
        expect(logs).toHaveLength(2500);
        expect(new Set(logs.map((log) => log.id)).size).toBe(2500);
        const values = logs.map((log) => log[sortBy]).filter((value, index, all) => value !== all[index - 1]);
        expect(values).toEqual({
            disposal_category: sortOrder === 'asc' ? CATEGORIES : [...CATEGORIES].reverse(),
            handler_name: [...(sortOrder === 'asc' ? [1, 2, 3] : [3, 2, 1]).map((n) => `handler-${n}`), null],
        }[sortBy]);
        expect(server.requests).toHaveLength(3);
    });

    it('reads on when the server allows fewer rows per response than asked for', async () => {
        server.limits.maxRows = 400;
        answerReads(records(1000));
        expect(await fetchAllWasteLogs()).toHaveLength(1000);
        expect(server.requests.map((url) => url.searchParams.get('offset'))).toEqual(['0', '400', '800']);
    });

    it('stops after one request when everything fits, also when nothing matches', async () => {
        answerReads(records(1000), []);
        expect(await fetchAllWasteLogs()).toHaveLength(1000);
        expect(await fetchAllWasteLogs()).toEqual([]);
        expect(server.requests).toHaveLength(2);
    });

    it('starts over when a record is added while the pages are read', async () => {
        const before = records(2500);
        const after = records(2501);
        answerReads(before, after);
        const logs = await fetchAllWasteLogs();
        expect(logs.map((log) => log.id)).toEqual(after.map((row) => row.id).reverse());
    });

    it.each([
        ['records disappear, as after signing out', [records(2500), []]],
        ['one record is removed', [records(2500), records(2499)]],
        ['records keep being added', Array.from({ length: 12 }, (_, index) => records(2500 + index))],
    ])('fails instead of returning an incomplete list when %s', async (_case, answers) => {
        answerReads(...answers);
        await expect(fetchAllWasteLogs()).rejects.toThrow('changed during the export');
    });

    it('stays with the lab it started with when another one is selected meanwhile', async () => {
        const mine = records(2500);
        const others = records(5000).slice(2500).map((row) => ({ ...row, lab_id: 'lab-2' }));
        Object.defineProperty(server.tables, 'waste_logs', {
            configurable: true, get: () => { labState.currentLabId = 'lab-2'; return [...mine, ...others]; },
        });
        const logs = await fetchAllWasteLogs();
        expect(logs.map((log) => log.id)).toEqual(mine.map((row) => row.id).reverse());
    });
});
