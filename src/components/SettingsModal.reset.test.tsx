// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real client over a recorded fetch: what matters is whether the login it
// keeps in this browser survives, and whether requests still carry it.
const LOGIN_KEY = 'sb-project-auth-token';
const requests = vi.hoisted(() => [] as Array<{ method: string; url: string; authorization: string | null; body: unknown }>);

vi.mock('../services/supabaseClient', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    return {
        supabase: createClient('https://project.invalid', 'test-key', { auth: { autoRefreshToken: false } }),
    };
});
vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({ session: null, updatePassword: vi.fn(), deleteAccount: vi.fn() }),
}));
vi.mock('./MfaSettingsPanel', () => ({ MfaSettingsPanel: () => null }));
vi.mock('../features/reminders/ReminderSettingsPanel', () => ({ ReminderSettingsPanel: () => null }));
vi.mock('../utils/reloadPage', () => ({ reloadPage: vi.fn() }));

import i18n from '../locales/i18n';
import { supabase } from '../services/supabaseClient';
import { useWasteStore } from '../store/useWasteStore';
import type { CartItem } from '../types';
import { reloadPage } from '../utils/reloadPage';
import { SettingsModal } from './SettingsModal';

const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE_ELSE = '22222222-2222-4222-8222-222222222222';

/** What the notice names: the cart, the search history and the consents. */
const DELETED = [
    `buril-waste-batch-v2:${ME}:personal`,
    `buril-waste-batch-v2:${ME}:lab-a`,
    `buril-waste-batch-v2:${ME}:lab-b`,
    `buril-waste-previous-matrix-v2:${ME}:personal`,
    `buril-waste-previous-matrix-v2:${ME}:lab-a`,
    'buril-waste-store',
    'buril:search-analytics:session:v1',
    'buril:safety-acknowledgement',
    'buril-safety-acknowledged',
];
/** Everything else this browser keeps. */
const KEPT = [
    LOGIN_KEY,
    'lab-storage',
    'i18nextLng',
    'buril-theme',
    'buril-onboarding-store',
    `buril-reminders:v1:${ME}`,
    `buril-tools-notifications:${ME}`,
    'buril:inventory:last-location:lab-a',
    'buril-waste-container-last-v1:lab-a',
    'buril.labAdmin.snooze.lab-a',
    'buril-inventory-hazard-cache-v1',
    'buril:pubchem-ghs:v2:180',
    'buril:search-analytics:guest:v1',
    'buril:search-analytics:pending-failures:v1',
    `buril-waste-batch-v2:${SOMEONE_ELSE}:lab-a`,
    `buril-waste-previous-matrix-v2:${SOMEONE_ELSE}:lab-a`,
];

const item = (name: string): CartItem => ({
    chemical: {
        id: name,
        name,
        casNumber: '',
        molecularFormula: 'C3H6O',
        properties: { isOrganic: true, isHalogenated: false },
    },
    category: 'ORGANIC_NON_HALOGEN',
    binColor: '',
    label: '',
    reason: '',
    isSafe: true,
});
const store = () => useWasteStore.getState();
const stored = (keys: string[]) => keys.filter((key) => localStorage.getItem(key) !== null);
const values = (keys: string[]) => keys.map((key) => [key, localStorage.getItem(key)]);
const button = (text: string) => [...document.querySelectorAll('button')]
    .filter((element) => element.textContent?.includes(text))
    .at(-1)!;
const press = (text: string) => act(async () => {
    button(text).click();
    // Requests sent after reading the login settle here.
    await new Promise((resolve) => setTimeout(resolve, 20));
});

let host: HTMLDivElement;
let root: Root;
/** The server answers once this has settled. */
let serverReady: Promise<void>;

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.mocked(reloadPage).mockClear();
    serverReady = Promise.resolve();
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
            method: init?.method ?? 'GET',
            url: String(input),
            authorization: new Headers(init?.headers).get('Authorization'),
            body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        });
        await serverReady;
        return Response.json({});
    });
    await i18n.changeLanguage('ko');

    localStorage.clear();
    localStorage.setItem(LOGIN_KEY, JSON.stringify({
        access_token: 'my-token',
        refresh_token: 'my-refresh-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: ME },
    }));

    // One batch set aside and one being filled, in each of two labs.
    for (const labId of ['lab-b', 'lab-a']) {
        store().setScope(ME, labId);
        store().addToCart(item('Acetone'));
        store().parkCurrentBatch();
        store().addToCart(item('Toluene'));
        store().setMatrix('organic_non_halogenated');
        store().rememberCurrentMatrix();
    }
    useWasteStore.setState({ recentSearches: ['아세톤'] });
    for (const key of [...DELETED, ...KEPT]) {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, '{}');
    }
    requests.length = 0;

    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => root.render(<SettingsModal isAuthenticated onClose={() => {}} />));
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
});

describe('resetting the app data', () => {
    it('clears the cart, the search history and the consents, and nothing else', async () => {
        const kept = values(KEPT);
        await press(i18n.t('settings_reset_data'));
        expect(document.body.textContent).toContain(i18n.t('settings_reset_confirm_desc'));
        expect(stored(DELETED)).toEqual(DELETED);

        await press(i18n.t('btn_confirm'));
        expect(document.body.textContent).toContain(i18n.t('settings_reset_complete_desc'));
        expect(stored(DELETED)).toEqual([]);
        expect(values(KEPT)).toEqual(kept);
        expect(store()).toMatchObject({ cart: [], parkedBatches: [], previousMatrix: null, recentSearches: [] });
        expect(store().batch.components).toEqual([]);
        // Opening another lab does not bring its cart back.
        store().setScope(ME, 'lab-b');
        expect(store()).toMatchObject({ cart: [], parkedBatches: [], previousMatrix: null });
    });

    it('stays signed in, so the history on the server is deleted too', async () => {
        await press(i18n.t('settings_reset_data'));
        await press(i18n.t('btn_confirm'));
        expect(requests).toEqual([
            {
                method: 'DELETE',
                url: `https://project.invalid/rest/v1/user_search_history?user_id=eq.${ME}`,
                authorization: 'Bearer my-token',
                body: null,
            },
            {
                method: 'POST',
                url: expect.stringContaining('/api/analytics/user-delete'),
                authorization: 'Bearer my-token',
                body: { all: true },
            },
        ]);
        expect((await supabase.auth.getSession()).data.session?.user.id).toBe(ME);
    });

    it('reloads when the server has deleted the history', async () => {
        let answer = () => {};
        serverReady = new Promise((resolve) => { answer = resolve; });
        await press(i18n.t('settings_reset_data'));
        await press(i18n.t('btn_confirm'));
        await press(i18n.t('btn_confirm'));
        expect(requests).toHaveLength(1);
        expect(reloadPage).not.toHaveBeenCalled();

        answer();
        await vi.waitFor(() => expect(reloadPage).toHaveBeenCalledOnce());
        expect(requests).toHaveLength(2);
    });

    it('reloads after three seconds when the server does not answer', async () => {
        serverReady = new Promise(() => {});
        await press(i18n.t('settings_reset_data'));
        await press(i18n.t('btn_confirm'));
        vi.useFakeTimers();
        try {
            await act(async () => button(i18n.t('btn_confirm')).click());
            await vi.advanceTimersByTimeAsync(2900);
            expect(reloadPage).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(100);
            expect(reloadPage).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
        }
    });

    it('leaves everything in place when the question is declined', async () => {
        const before = { ...localStorage };
        await press(i18n.t('settings_reset_data'));
        await press(i18n.t('btn_cancel'));
        expect({ ...localStorage }).toEqual(before);
        expect(store().parkedBatches).toHaveLength(1);
        expect(requests).toEqual([]);
    });
});
