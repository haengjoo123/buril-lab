import { createClient } from '@supabase/supabase-js';

export type FakeRow = Record<string, unknown>;

/** `max_rows` in supabase/config.toml: no response holds more rows, whatever limit is asked for. */
export const MAX_ROWS = 1000;

/** Timestamps compare as instants, to the microsecond PostgreSQL keeps. */
function comparable(value: unknown): number | string {
    const text = String(value);
    if (!/^\d{4}-\d\d-\d\dT/.test(text)) return text;
    const microseconds = /\.\d{3}(\d{1,3})/.exec(text)?.[1] ?? '';
    return Date.parse(text) * 1000 + Number(microseconds.padEnd(3, '0'));
}

function matches(row: FakeRow, column: string, condition: string): boolean {
    const [, operator, operand] = /^(\w+)\.(.*)$/s.exec(condition) ?? [];
    const value = row[column] ?? null;
    if (operator === 'is' && operand === 'null') return value === null;
    if (value === null) return false;
    const [left, right] = [comparable(value), comparable(operand)];
    switch (operator) {
        case 'in': return operand.slice(1, -1).split(',').includes(String(value));
        case 'eq': return left === right;
        case 'gt': return left > right;
        case 'gte': return left >= right;
        case 'lt': return left < right;
        case 'lte': return left <= right;
        default: throw new Error(`fakePostgrest does not support ${column}=${condition}`);
    }
}

/** `or=(created_at.gt.X,id.gt.Y)`; nested groups are not supported. */
function matchesAny(row: FakeRow, group: string): boolean {
    return group.slice(1, -1).split(',').some((term) => {
        const dot = term.indexOf('.');
        return matches(row, term.slice(0, dot), term.slice(dot + 1));
    });
}

/** Sorts as `order=created_at.desc.nullslast,id` asks. */
function sortRows(rows: FakeRow[], order: string): FakeRow[] {
    const keys = order.split(',').filter(Boolean).map((key) => {
        const [column, direction, nulls] = key.split('.');
        const descending = direction === 'desc';
        return { column, descending, nullsFirst: nulls ? nulls === 'nullsfirst' : descending };
    });
    // Each value is prepared once instead of in every comparison: tests sort up to 50,000 rows.
    const prepared = rows.map((row) => ({
        row, values: keys.map(({ column }) => (row[column] ?? null) === null ? null : comparable(row[column])),
    }));
    prepared.sort((a, b) => {
        for (const [index, { descending, nullsFirst }] of keys.entries()) {
            const [left, right] = [a.values[index], b.values[index]];
            if (left === right) continue;
            if (left === null || right === null) return (left === null) === nullsFirst ? -1 : 1;
            return (left < right) === descending ? 1 : -1;
        }
        return 0;
    });
    return prepared.map(({ row }) => row);
}

/**
 * The real supabase-js client on top of in-memory tables, for tests about large data. It applies what a
 * mocked query builder hides: filters, ordering, paging, exact counts and the server's row limit.
 * PostgreSQL promises no order between rows with equal sort values, so here it differs per request.
 */
export function createFakeSupabase(tables: Record<string, FakeRow[]>, limits = { maxRows: MAX_ROWS }) {
    const requests: URL[] = [];

    const respond = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = new URL(String(input));
        const table = url.pathname.split('/').at(-1)!;
        requests.push(url);
        if (url.pathname.includes('/rpc/')) return Response.json([]);
        if (init?.method === 'POST') {
            (tables[table] ??= []).push(JSON.parse(String(init.body)));
            return new Response(null, { status: 201 });
        }

        const { searchParams } = url;
        const filters = [...searchParams].filter(([key]) => !['select', 'order', 'offset', 'limit'].includes(key));
        const matching = (tables[table] ?? []).filter((row) => filters.every(([key, value]) => (
            key === 'or' ? matchesAny(row, value) : matches(row, key, value))));
        if (requests.length % 2 === 0) matching.reverse();
        const found = sortRows(matching, searchParams.get('order') ?? '');

        const offset = Number(searchParams.get('offset') ?? 0);
        const limit = Math.min(Number(searchParams.get('limit') ?? Infinity), limits.maxRows);
        const counted = new Headers(init?.headers).get('Prefer')?.includes('count=exact');
        if (counted && offset > found.length) {
            return Response.json({ code: 'PGRST103', message: 'Requested range not satisfiable' }, { status: 416 });
        }
        // `select=id,rows:cabinet_items(count)` counts the related rows in the database.
        const counts = [...(searchParams.get('select') ?? '').matchAll(/(?:(\w+):)?(\w+)\(count\)/g)];
        const page = found.slice(offset, offset + limit).map((row) => ({
            ...row,
            ...Object.fromEntries(counts.map(([, alias, child]) => [alias ?? child, [{
                count: (tables[child] ?? []).filter((related) => related[`${table.slice(0, -1)}_id`] === row.id).length,
            }]])),
        }));
        return Response.json(page, {
            headers: { 'Content-Range': `${offset}-${offset + page.length - 1}/${counted ? found.length : '*'}` },
        });
    };

    const client = createClient('https://supabase.test', 'public-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: respond },
    });
    return { client, requests };
}

/** A UUID whose order says nothing about when the row was written, as `gen_random_uuid()` gives. */
export function fakeUuid(index: number): string {
    const scattered = Math.imul(index + 1, 0x9e3779b1) >>> 0;
    return `${scattered.toString(16).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
}
