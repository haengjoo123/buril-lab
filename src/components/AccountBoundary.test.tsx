// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { AccountBoundary } from './AccountBoundary';
import { useLabStore, type LabMember } from '../store/useLabStore';
import { useWasteStore } from '../store/useWasteStore';
import { useFridgeStore } from '../store/fridgeStore';
import { useAgentStore } from '../store/useAgentStore';
import { useVoiceAgentStore } from '../store/useVoiceAgentStore';
import { searchHistoryService } from '../services/searchHistoryService';

vi.mock('../services/supabaseClient', () => ({ supabase: {} }));
vi.mock('../services/searchHistoryService', () => ({
    searchHistoryService: { getRecentSearches: vi.fn(), clearHistory: vi.fn() },
}));

const member: LabMember = {
    user_id: 'alice', lab_id: 'lab-a', role: 'admin', id: 'membership', joined_at: '2026-12-01',
};

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const renders: string[] = [];

function Screen() {
    const location = useLocation();
    // Read the external store on the first render, not just after effects.
    const [role] = useState(() => useLabStore.getState().myLabs[0]?.role ?? 'none');
    const value = [role, useWasteStore.getState().recentSearches, location.search].join('|');
    renders.push(value);
    return value;
}

async function show(userId: string | null, url = '/app?q=private') {
    await act(async () => root.render(
        <MemoryRouter initialEntries={[url]}>
            <AccountBoundary userId={userId}><Screen /></AccountBoundary>
        </MemoryRouter>,
    ));
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    root = createRoot(host);
    renders.length = 0;
    useLabStore.setState({ ...useLabStore.getInitialState(), currentLabId: 'lab-a', lastLabId: 'lab-a', myLabs: [member] });
    useWasteStore.setState(useWasteStore.getInitialState(), true);
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('only restores saved lab membership for its owner, before the first screen renders', async () => {
    await show('bob', '/app');
    expect(renders).toEqual(['none||']);
    expect(useLabStore.getState()).toMatchObject({ currentLabId: null, lastLabId: null, myLabs: [] });
    expect(JSON.parse(localStorage.getItem('lab-storage')!).state.myLabs).toEqual([]);
    expect(useWasteStore.getState().scopeKey).toBe('bob:personal');
});

it('drops the previous account in memory even if the browser refuses storage writes', async () => {
    await show('alice', '/app');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
    await show(null);
    expect(host.textContent).toBe('none||');
    expect(useWasteStore.getState().scopeKey).toBe('anonymous:personal');
});

it.each([null, 'bob'])('isolates the outgoing account when switching to %s, even with delayed requests', async (next) => {
    await show('alice');
    expect(host.textContent).toBe('admin||?q=private');
    useWasteStore.setState({ recentSearches: ['private'] });
    useFridgeStore.setState({ cabinetName: 'Lab A' });
    useAgentStore.getState().setText('Private request');
    useVoiceAgentStore.setState({ transcriptText: 'Private input' });
    let resolve!: (value: string[]) => void;
    vi.mocked(searchHistoryService.getRecentSearches).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const pending = useWasteStore.getState().loadSearchHistory();
    renders.length = 0;
    await show(next);
    expect(renders).toEqual(['none||']);
    expect(useFridgeStore.getState().cabinetName).toBe('');
    expect(useAgentStore.getState().text).toBe('');
    expect(useVoiceAgentStore.getState().transcriptText).toBe('');
    useLabStore.getState().setMyLabs([member]);
    useLabStore.getState().setCurrentLabId(member.lab_id);
    resolve(['old search']);
    await pending;
    expect(useLabStore.getState()).toMatchObject({ currentLabId: null, lastLabId: null, myLabs: [] });
    expect(useWasteStore.getState().recentSearches).toEqual([]);
    expect(searchHistoryService.clearHistory).not.toHaveBeenCalled();
});

it('keeps the current account history on token refresh or a switch to personal space', async () => {
    await show('alice');
    vi.mocked(searchHistoryService.getRecentSearches).mockResolvedValueOnce(['Acetone', 'acetone']);
    await useWasteStore.getState().loadSearchHistory();
    await show('alice');
    expect(useLabStore.getState().currentLabId).toBe('lab-a');
    useWasteStore.getState().setScope('alice', null);
    expect(useWasteStore.getState().recentSearches).toEqual(['Acetone']);
});
