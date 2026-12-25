// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock('../../services/supabaseClient', async () => {
    const { createFakeSupabase } = await import('../../testing/fakePostgrest');
    const { client } = createFakeSupabase(server.tables);
    const channel = { on: () => channel, subscribe: () => channel };
    return { supabase: Object.assign(client, { channel: () => channel, removeChannel: () => undefined }) };
});
vi.mock('./useCabinetPreviews', () => ({ useCabinetPreviews: () => () => undefined }));

import i18n from '../../locales/i18n';
import { supabase } from '../../services/supabaseClient';
import { useLabStore } from '../../store/useLabStore';
import { fakeUuid } from '../../testing/fakePostgrest';
import { CabinetListView } from './CabinetListView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAB = '11111111-1111-4111-8111-111111111111';
const [BIG, SMALL, EMPTY, FOREIGN] = [1, 2, 3, 4].map(fakeUuid);
const related = (cabinetId: string, count: number) => Array.from({ length: count }, (_, index) => ({
    id: `${cabinetId}-${index}`, cabinet_id: cabinetId,
}));

let container: HTMLDivElement;
let root: Root;

/** The two numbers on each card, by cabinet name. */
function shownCounts() {
    return Object.fromEntries(['Big', 'Small', 'Empty'].map((name) => {
        const card = [...container.querySelectorAll('h3')].find((title) => title.textContent === name)!;
        let scope: HTMLElement = card;
        while (scope.querySelectorAll('[aria-label]').length < 2) scope = scope.parentElement!;
        return [name, [...scope.querySelectorAll('[aria-label]')]
            .map((item) => /\s(\d+)[개건]$/.exec(item.getAttribute('aria-label')!)?.[1])
            .filter(Boolean).map(Number)];
    }));
}

async function showList() {
    await act(async () => root.render(<CabinetListView onSelectCabinet={() => undefined} />));
    await vi.waitFor(async () => {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
        if (Object.values(shownCounts()).some((counts) => counts.length < 2)) throw new Error('Counts are still loading');
    }, { timeout: 5000 });
}

beforeEach(async () => {
    await i18n.changeLanguage('ko');
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    useLabStore.setState({ currentLabId: LAB, myLabs: [] });
    server.tables.cabinets = [[BIG, 'Big', LAB], [SMALL, 'Small', LAB], [EMPTY, 'Empty', LAB], [FOREIGN, 'Foreign', 'another-lab']]
        .map(([id, name, lab_id], index) => ({
            id, name, lab_id, user_id: 'user-1', width: 5, height: 9, depth: 2, layout_revision: 1,
            created_at: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
        }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('cabinet list counts', () => {
    it('shows exact numbers when a lab has more reagents and history than one response holds', async () => {
        server.tables.cabinet_items = [...related(BIG, 2500), ...related(SMALL, 7), ...related(FOREIGN, 5)];
        server.tables.cabinet_activity_logs = [...related(BIG, 3200), ...related(SMALL, 4)];
        await showList();
        expect(shownCounts()).toEqual({ Big: [2500, 3200], Small: [7, 4], Empty: [0, 0] });
    });

    it('shows the same numbers as before for a small lab', async () => {
        server.tables.cabinet_items = [...related(BIG, 12), ...related(SMALL, 1)];
        server.tables.cabinet_activity_logs = related(SMALL, 30);
        await showList();
        expect(shownCounts()).toEqual({ Big: [12, 0], Small: [1, 30], Empty: [0, 0] });
    });

    it('still shows the reagent numbers when the history cannot be counted', async () => {
        server.tables.cabinet_items = related(BIG, 12);
        server.tables.cabinet_activity_logs = related(BIG, 30);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const from = supabase.from.bind(supabase);
        vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
            const query = from(table);
            const select = query.select.bind(query);
            query.select = ((columns: string) => {
                if (`${table} ${columns}`.includes('cabinet_activity_logs')) throw new Error('timeout');
                return select(columns);
            }) as typeof query.select;
            return query;
        });
        await showList();
        expect(shownCounts()).toEqual({ Big: [12, 0], Small: [0, 0], Empty: [0, 0] });
    });
});
