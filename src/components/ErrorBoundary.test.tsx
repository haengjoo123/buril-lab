// @vitest-environment jsdom
import { act, lazy, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/reloadPage', () => ({ reloadPage: vi.fn() }));

import i18n from '../locales/i18n';
import { reloadPage } from '../utils/reloadPage';
import { ErrorBoundary, LazyPart } from './ErrorBoundary';

const TITLE = '화면을 표시하지 못했습니다';
const CHECK_CONNECTION = '인터넷 연결을 확인하고 다시 시도해 주세요.';
const TRY_LATER = '잠시 후 다시 시도해 주세요.';
/** What a browser reports for a file that did not arrive. */
const MISSING_FILE = 'Failed to fetch dynamically imported module: https://app.invalid/assets/Screen-1a2b3c.js';

let broken: boolean;
let onLine: boolean;
let host: HTMLDivElement;
let root: Root;

function Screen({ name = 'screen' }: { name?: string }) {
    if (broken) throw new Error('Cannot read properties of undefined');
    return `[${name}]`;
}
/** A screen whose file never arrives. */
const missing = (message: string) => lazy(() => Promise.reject<{ default: () => null }>(new TypeError(message)));

const text = () => host.textContent ?? '';
const notice = () => host.querySelector('[role="alert"], [role="dialog"]');
const render = (ui: ReactNode) => act(async () => root.render(ui));
const press = (name: string) => act(async () => {
    [...host.querySelectorAll('button')].find((button) => button.textContent === name)!.click();
});

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // React reports every error a boundary catches; these are raised on purpose.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    onLine = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine);
    vi.mocked(reloadPage).mockClear();
    await i18n.changeLanguage('ko');
    broken = true;
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('a screen that fails while being drawn', () => {
    it('leaves the rest of the page alone and comes back on retry', async () => {
        await render(<><nav>menu</nav><ErrorBoundary placement="content"><Screen /></ErrorBoundary></>);
        expect(text()).toBe(`menu${TITLE}${TRY_LATER}다시 시도`);

        broken = false;
        await press('다시 시도');

        expect(text()).toBe('menu[screen]');
        expect(reloadPage).not.toHaveBeenCalled();
    });

    it('loads the app again when drawing it a second time did not help', async () => {
        await render(<ErrorBoundary placement="content"><Screen /></ErrorBoundary>);

        await press('다시 시도');
        expect(notice()).not.toBeNull();
        expect(reloadPage).not.toHaveBeenCalled();

        await press('다시 시도');
        expect(reloadPage).toHaveBeenCalledOnce();
    });

    it('gives another screen its own first try', async () => {
        const at = (path: string) => <ErrorBoundary placement="content" resetKey={path}><Screen name={path} /></ErrorBoundary>;
        await render(at('/logs'));
        await press('다시 시도');

        // This one fails as well: the notice stays, and starts over with it.
        await render(at('/inventory'));
        expect(notice()).not.toBeNull();
        await press('다시 시도');
        expect(reloadPage).not.toHaveBeenCalled();

        broken = false;
        await render(at('/cabinet'));
        expect(text()).toBe('[/cabinet]');
    });

    it('says so in English too', async () => {
        await i18n.changeLanguage('en');
        await render(<ErrorBoundary placement="content" suggestFeedback><Screen /></ErrorBoundary>);

        expect(text()).toBe('This screen could not be shown'
            + 'Please try again shortly.'
            + 'If it keeps happening, let us know under Settings > Suggest Improvements.'
            + 'Try again');
    });
});

describe('a screen whose file does not arrive', () => {
    it.each([
        ['Chrome', MISSING_FILE],
        ['Firefox', 'error loading dynamically imported module: https://app.invalid/assets/Screen-1a2b3c.js'],
        ['Safari', 'Importing a module script failed.'],
        ['Safari, for a page in place of the file', "'text/html' is not a valid JavaScript MIME type."],
        ['a missing style sheet', 'Unable to preload CSS for /assets/Screen-1a2b3c.css'],
    ])('asks to check the connection and loads the app again (%s)', async (_browser, message) => {
        const Missing = missing(message);
        // The connection is what to look at, not something to report.
        await render(<ErrorBoundary placement="content" suggestFeedback><Missing /></ErrorBoundary>);
        expect(text()).toBe(`${TITLE}${CHECK_CONNECTION}다시 시도`);

        await press('다시 시도');
        expect(reloadPage).toHaveBeenCalledOnce();
    });

    it('does not trade the app for an empty page while offline', async () => {
        const Missing = missing(MISSING_FILE);
        await render(<ErrorBoundary placement="content"><Missing /></ErrorBoundary>);

        onLine = false;
        await press('다시 시도');
        await press('다시 시도');
        expect(reloadPage).not.toHaveBeenCalled();
        expect(text()).toContain(CHECK_CONNECTION);

        onLine = true;
        await press('다시 시도');
        expect(reloadPage).toHaveBeenCalledOnce();
    });
});

describe('a part that is fetched when it is needed', () => {
    it('can be closed with the button or the Escape key when it is a window', async () => {
        const Missing = missing(MISSING_FILE);
        const onClose = vi.fn();
        await render(<LazyPart onClose={onClose}><Missing /></LazyPart>);
        expect(notice()?.getAttribute('role')).toBe('dialog');
        expect(document.activeElement).toBe(notice());

        await press('닫기');
        expect(onClose).toHaveBeenCalledTimes(1);

        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('is left out when it works in the background', async () => {
        const Missing = missing(MISSING_FILE);
        await render(<><LazyPart><Missing /></LazyPart><LazyPart><Screen /></LazyPart>app</>);

        expect(text()).toBe('app');
    });
});
