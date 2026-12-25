import { beforeEach, describe, expect, it, vi } from 'vitest';

const catalog = [
    { id: '1', brand: 'Sigma-Aldrich', product_name: '1,4-Dioxane, anhydrous', product_numbers: null },
    { id: '2', brand: 'Daejung', product_name: 'Copper(II) sulfate pentahydrate', product_numbers: null },
    { id: '3', brand: 'Whatman', product_name: 'Filter paper 5" circle', product_numbers: null },
    { id: '4', brand: 'Merck (Millipore)', product_name: 'Ethanol absolute', product_numbers: null },
    { id: '5', brand: 'Samchun', product_name: 'Acetone', product_numbers: null },
];
const rejected = vi.hoisted(() => [] as string[]);

/**
 * The conditions inside `or=(…)`, read by PostgREST's rules: a value ends at a
 * comma or a closing parenthesis unless it is in double quotes, where a
 * backslash escapes the next character. Null when the filter cannot be read.
 */
function readOrFilter(filter: string): Array<{ column: string; pattern: string }> | null {
    const condition = /([a-z_]+)\.ilike\.(?:"((?:[^"\\]|\\.)*)"(?=[,)])|([^,)]*))([,)])/y;
    const conditions: Array<{ column: string; pattern: string }> = [];
    condition.lastIndex = 1; // after the opening parenthesis
    for (;;) {
        const match = condition.exec(filter);
        if (!match) return null;
        conditions.push({ column: match[1], pattern: match[2]?.replace(/\\(.)/g, '$1') ?? match[3] });
        if (match[4] === ')') return conditions;
    }
}

const matchesLike = (value: string, pattern: string) => new RegExp(
    `^${pattern
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/%/g, '.*')
        .replace(/_/g, '.')}$`,
    'i',
).test(value);

/** Answers product requests the way the hosted API does. */
function answer(url: URL): Response {
    if (url.searchParams.has('product_numbers')) return Response.json([]);
    const filter = url.searchParams.get('or') ?? '';
    const conditions = readOrFilter(filter);
    if (!conditions) {
        rejected.push(filter);
        return Response.json({ code: 'PGRST100', message: 'failed to parse logic tree' }, { status: 400 });
    }
    const rows = catalog.filter((row) => conditions.some(({ column, pattern }) =>
        matchesLike(String(row[column as 'brand' | 'product_name']), pattern)));
    return Response.json(rows, { headers: { 'content-range': `0-${rows.length}/${rows.length}` } });
}

vi.mock('./supabaseClient', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    return {
        supabase: createClient('https://catalog.invalid', 'test-key', {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { fetch: async (request) => answer(new URL(String(request))) },
        }),
    };
});

import { searchMediaProductsAdvanced } from './mediaProductService';

const search = async (query: string) => {
    const { products, brands, totalCount } = await searchMediaProductsAdvanced({ query });
    return { names: products.map((product) => product.product_name), brands, totalCount };
};

describe('product search by name', () => {
    beforeEach(() => {
        rejected.length = 0;
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it.each([
        ['1,4-dioxane', '1,4-Dioxane, anhydrous', 'Sigma-Aldrich'],
        ['Copper(II) sulfate', 'Copper(II) sulfate pentahydrate', 'Daejung'],
        ['paper 5"', 'Filter paper 5" circle', 'Whatman'],
        ['merck (millipore)', 'Ethanol absolute', 'Merck (Millipore)'],
        ['acetone', 'Acetone', 'Samchun'],
    ])('finds %s', async (query, name, brand) => {
        expect(await search(query)).toEqual({ names: [name], brands: [brand], totalCount: 1 });
        expect(rejected).toEqual([]);
    });

    it.each(['acetone\\', '\\"', '",', '))', 'a.b:c', 'or(id.gt.0)', 'none%,brand.ilike.%Samchun'])(
        'takes %s as text to look for, never as part of the filter',
        async (query) => {
            expect((await search(query)).names).toEqual([]);
            expect(rejected).toEqual([]);
        },
    );
});
