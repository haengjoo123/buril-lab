// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROW_HEIGHT = 30;
// A tenth of Chrome's limit, so that the tables stay small enough for jsdom.
const CANVAS_LIMIT = 6_553;
const browser = vi.hoisted(() => ({ canvasLimit: 0, steps: [] as string[], drawn: [] as HTMLElement[] }));

/** html2pdf as far as this module uses it: like a browser, it draws nothing on a canvas above the limit. */
vi.mock('html2pdf.js', () => ({
    default: () => {
        let source: HTMLElement;
        let overlay: HTMLElement | undefined;
        let pdf: { addPage: () => void } | null = null;
        const step = (name: string, run: () => void) => () => { run(); browser.steps.push(name); return worker; };
        const worker = {
            set: () => worker,
            from: (element: HTMLElement) => { source = element; return worker; },
            toContainer: step('container', () => {
                overlay = document.body.appendChild(document.createElement('div'));
                overlay.className = 'overlay';
                overlay.appendChild(source.cloneNode(true));
            }),
            toCanvas: step('canvas', () => {
                overlay!.remove();
                const height = source.getBoundingClientRect().height * 2;
                browser.drawn.push(height > browser.canvasLimit ? document.createElement('div') : source);
            }),
            toPdf: step('pdf', () => { pdf ??= { addPage: () => { browser.steps.push('new page'); } }; }),
            get: async (key: string) => ({ container: overlay?.firstChild, overlay, pdf, canvas: {} })[key],
            save: async () => { browser.steps.push('save'); },
        };
        return worker;
    },
}));

import { saveTablePdf } from './tablePdf';

const options = {
    margin: 10, filename: 'records.pdf', image: { type: 'jpeg' as const, quality: 0.98 }, html2canvas: { scale: 2 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' as const },
};
const numbers = (count: number) => Array.from({ length: count }, (_, index) => String(index));

function table(rowCount: number) {
    const element = document.createElement('div');
    element.className = 'document';
    element.innerHTML = `<h2>Title</h2><table class="records"><thead><tr><th>Number</th></tr></thead><tbody>${
        numbers(rowCount).map((text) => `<tr><td>${text}</td></tr>`).join('')}</tbody></table>`;
    return element;
}
const textOf = (element: HTMLElement, selector: string) => (
    [...element.querySelectorAll(selector)].map((item) => item.textContent));

beforeEach(() => {
    browser.canvasLimit = CANVAS_LIMIT;
    browser.steps = [];
    browser.drawn = [];
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return new DOMRect(0, 0, 1047, this.querySelectorAll('tr, h2').length * ROW_HEIGHT);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        const alpha = this.height > browser.canvasLimit ? 0 : 255;
        return { fillRect: () => undefined, getImageData: () => ({ data: [0, 0, 0, alpha] }) };
    } as unknown as HTMLCanvasElement['getContext']);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('saving a table as a PDF', () => {
    it('draws a table that fits on one canvas as it is', async () => {
        const source = table(100);
        const html = source.outerHTML;
        await saveTablePdf(source, options);
        expect(browser.drawn).toEqual([source]);
        expect(source.outerHTML).toBe(html);
        expect(browser.steps).toEqual(['container', 'canvas', 'pdf', 'save']);
    });

    it('draws every row of a longer table, in order and on new pages', async () => {
        await saveTablePdf(table(250), options);
        expect(browser.drawn.flatMap((part) => textOf(part, 'td'))).toEqual(numbers(250));
        expect(browser.drawn).toHaveLength(4);
        expect(browser.steps.filter((step) => step === 'new page')).toHaveLength(3);
        expect(browser.steps.at(-1)).toBe('save');
    });

    it('repeats the column headings but not the title, and keeps the styling hooks', async () => {
        await saveTablePdf(table(250), options);
        expect(browser.drawn.map((part) => textOf(part, 'th'))).toEqual(Array(4).fill(['Number']));
        expect(browser.drawn.map((part) => textOf(part, 'h2'))).toEqual([['Title'], [], [], []]);
        expect(browser.drawn.every((part) => part.matches('.document') && part.querySelector('table.records'))).toBe(true);
    });

    it('divides further where rows are taller than the average', async () => {
        browser.canvasLimit = 1000;
        const source = table(40);
        vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
            const heights = textOf(this, 'td').map((text) => Number(text) < 5 ? 400 : 10);
            return new DOMRect(0, 0, 1047, heights.reduce((sum, height) => sum + height, 0));
        });
        await saveTablePdf(source, options);
        expect(browser.drawn.flatMap((part) => textOf(part, 'td'))).toEqual(numbers(40));
    });

    it('saves nothing when a single row cannot be drawn, and leaves the page usable', async () => {
        browser.canvasLimit = 50;
        await expect(saveTablePdf(table(3), options)).rejects.toThrow('too tall');
        expect(browser.steps).not.toContain('save');
        expect(document.querySelector('.overlay')).toBeNull();
    });
});
