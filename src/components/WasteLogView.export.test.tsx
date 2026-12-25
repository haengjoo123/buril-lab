// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
    tables: {} as Record<string, Record<string, unknown>[]>, limits: { maxRows: 1000 }, requests: [] as URL[],
}));
const saved = vi.hoisted(() => ({ sheet: vi.fn(), pdf: vi.fn() }));

vi.mock('../services/supabaseClient', async () => {
    const { createFakeSupabase } = await import('../testing/fakePostgrest');
    const { client, requests } = createFakeSupabase(server.tables, server.limits);
    server.requests = requests;
    return { supabase: client };
});
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' }, session: null }) }));
vi.mock('../utils/excelFiles', () => ({ downloadRowsAsXlsx: saved.sheet }));
// Keeps the elements html2pdf is asked to draw; tablePdf.test.ts covers how a long table is divided.
vi.mock('html2pdf.js', () => ({
    default: () => {
        const drawn: HTMLElement[] = [];
        const worker = {
            set: () => worker,
            from: (element: HTMLElement) => { drawn.push(element); return worker; },
            toContainer: () => worker,
            toCanvas: () => worker,
            toPdf: () => worker,
            get: async (key: string) => ({ container: drawn.at(-1), canvas: {} })[key],
            save: async () => { saved.pdf(drawn); },
        };
        return worker;
    },
}));

import i18n from '../locales/i18n';
import { fakeUuid } from '../testing/fakePostgrest';
import { useLabStore } from '../store/useLabStore';
import { WasteLogView } from './WasteLogView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAB = '11111111-1111-4111-8111-111111111111';
const CATEGORIES = ['ACID', 'ALKALI', 'ORGANIC_HALOGEN'];

/** Newest last, one minute apart; the handler names each record so that a missing one shows. */
function records(count: number, labId = LAB) {
    return Array.from({ length: count }, (_, index) => ({
        id: fakeUuid(index),
        lab_id: labId,
        user_id: 'user-1',
        chemicals: [{ name: 'Acetone' }],
        disposal_category: CATEGORIES[index % CATEGORIES.length],
        handler_name: `handler-${index}`,
        created_at: new Date(Date.now() - (count - index) * 60_000).toISOString(),
    }));
}
const handlersOf = (rows: { handler_name: string }[]) => rows.map((row) => row.handler_name);

let container: HTMLDivElement;
let root: Root;

function button(label: string, last = false): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].filter((item) => (
        item.textContent?.trim() === label || item.getAttribute('aria-label') === label
    ));
    const target = last ? found.at(-1) : found[0];
    if (!target) throw new Error(`No "${label}" button in: ${document.body.textContent}`);
    return target;
}

/** The button is absent while the list loads and says "내보내는 중..." during an export. */
async function untilReady() {
    await vi.waitFor(async () => {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
        button('내보내기');
    }, { timeout: 15_000 });
}

async function openLog() {
    await act(async () => root.render(<MemoryRouter><WasteLogView /></MemoryRouter>));
    await untilReady();
}

async function exportAll(format: 'Excel 내보내기' | 'PDF 내보내기') {
    await act(async () => button('내보내기').click());
    await act(async () => button(format).click());
    await act(async () => button('전체 기록').click());
    await act(async () => button('내보내기', true).click());
    await untilReady();
}

const exportedHandlers = () => saved.sheet.mock.calls[0][0].map((row: Record<string, string>) => row.Handler);
const drawnHandlers = () => (saved.pdf.mock.calls[0][0] as HTMLElement[])
    .flatMap((part) => [...part.querySelectorAll('tbody tr')].map((row) => row.children[5].textContent));

beforeEach(async () => {
    await i18n.changeLanguage('ko');
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        fillRect: () => undefined, getImageData: () => ({ data: [0, 0, 0, 255] }),
    } as unknown as ReturnType<HTMLCanvasElement['getContext']>);
    useLabStore.setState({ currentLabId: LAB, myLabs: [] });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    saved.sheet.mockReset();
    saved.pdf.mockReset();
    server.limits.maxRows = 1000;
});

describe('waste log export', () => {
    it('writes all 2,500 records to the spreadsheet, newest first', async () => {
        const rows = records(2500);
        server.tables.waste_logs = [...rows, ...records(3, 'another-lab')];
        await openLog();
        await exportAll('Excel 내보내기');
        expect(exportedHandlers()).toHaveLength(2500);
        expect(exportedHandlers()).toEqual(handlersOf(rows).reverse());
    }, 30_000);

    // Fewer records and a lower server limit: jsdom needs seconds for the inline styles of some hundred rows.
    it('draws every record in the PDF when a response holds only some of them', async () => {
        const rows = records(45);
        server.tables.waste_logs = rows;
        server.limits.maxRows = 20;
        await openLog();
        await exportAll('PDF 내보내기');
        expect(drawnHandlers()).toEqual(handlersOf(rows).reverse());
    }, 30_000);

    it('keeps the same file and one request when everything fits in one response', async () => {
        const rows = records(1000);
        server.tables.waste_logs = rows;
        await openLog();
        const before = server.requests.length;
        await exportAll('Excel 내보내기');
        expect(server.requests.length - before).toBe(1);
        expect(exportedHandlers()).toEqual(handlersOf(rows).reverse());
        expect(saved.sheet.mock.calls[0][0][0]).toEqual({
            'Disposed At': expect.stringMatching(/\d/), Category: 'ACID', Chemicals: 'Acetone',
            'Total Volume': '', 'Deleted Location': '', Handler: 'handler-999', Reason: '',
        });
        expect(saved.sheet.mock.calls[0].slice(1)).toEqual([
            'Waste Logs', `waste_logs_all_${new Date().toISOString().slice(0, 10)}.xlsx`,
        ]);
    }, 30_000);

    it('saves no file when a later page cannot be read', async () => {
        const rows = records(2500);
        server.tables.waste_logs = rows;
        await openLog();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        let reads = 0;
        Object.defineProperty(server.tables, 'waste_logs', { configurable: true, get() {
            if ((reads += 1) > 1) throw new Error('connection lost');
            return rows;
        } });
        await exportAll('Excel 내보내기');
        Object.defineProperty(server.tables, 'waste_logs', { value: [], writable: true });
        expect(reads).toBe(2);
        expect(saved.sheet).not.toHaveBeenCalled();
        expect(document.body.textContent).toContain('기록 저장에 실패했습니다.');
    }, 30_000);
});
