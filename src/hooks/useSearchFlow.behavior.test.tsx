// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSearchFlow } from './useSearchFlow';
import { searchChemical } from '../services/searchService';
import type { Chemical } from '../types';

vi.mock('../services/supabaseClient', () => ({ supabase: {} }));
vi.mock('../services/searchService', () => ({ searchChemical: vi.fn() }));
vi.mock('../services/mediaProductService', () => ({
  searchMediaProductsAdvanced: vi.fn(async () => ({ products: [], brands: [], totalCount: 0 })),
}));
vi.mock('../services/cabinetService', () => ({
  cabinetService: { searchCabinetItems: vi.fn(async () => []) },
}));
vi.mock('../services/chemicalSuggestionService', () => ({
  fetchChemicalSuggestionResult: vi.fn(async () => ({ suggestions: [], formChoices: [] })),
}));
vi.mock('../services/aiClassificationService', () => ({ classifyChemicalWithAI: vi.fn(async () => null) }));
vi.mock('../services/searchAnalyticsService', () => ({
  recordSearchEvent: vi.fn(async () => null),
  recordSearchAction: vi.fn(async () => true),
}));

const t = ((key: string) => key) as unknown as TFunction;
const addSearchHistory = vi.fn();
const chemical = (name: string): Chemical => ({
  id: name,
  name,
  casNumber: '',
  molecularFormula: 'C3H6O',
  properties: { isOrganic: true, isHalogenated: false },
});

/** The parts of the search screen that matter here, wired the way the app wires them. */
function SearchScreen() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const go = useNavigate();
  const flow = useSearchFlow({
    pathname: location.pathname,
    searchParams,
    navigate: useNavigate(),
    t,
    addSearchHistory,
    labId: null,
  });
  return (
    <form onSubmit={flow.handleSearch}>
      <button type="button" data-testid="logo" onClick={flow.handleReset} />
      <button type="button" data-testid="recent" onClick={() => flow.navigateWithFreshFilters('Benzene', 'history')} />
      <button type="button" data-testid="sort" onClick={() => flow.handleSortChange('name' as never)} />
      <button type="button" data-testid="start" onClick={() => go('/app')} />
      <button type="button" data-testid="tools" onClick={() => go('/app/tools/calendar')} />
      <input value={flow.query} onChange={(event) => flow.setQuery(event.target.value)} disabled={flow.isLoading} />
      <output>{flow.result?.chemical.name}</output>
      <code>{location.pathname + location.search}</code>
    </form>
  );
}

let host: HTMLDivElement;
let root: Root;
/** Answers for each searched name, given when the test decides. */
let answers: Record<string, (value: Chemical | null) => void>;

const input = () => host.querySelector('input')!;
const address = () => host.querySelector('code')!.textContent;
const shownResult = () => host.querySelector('output')!.textContent;
const press = (testId: string) => act(async () => {
  host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
});
const answer = (name: string) => act(async () => answers[name](chemical(name)));

async function openSearch(name: string) {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[`/app?q=${name}`]}><SearchScreen /></MemoryRouter>,
  ));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  answers = {};
  vi.mocked(searchChemical).mockReset().mockImplementation((name) => new Promise((resolve) => {
    answers[name] = resolve;
  }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('pressing the logo while a search is running', () => {
  it('unlocks the search box, and the next search works', async () => {
    await openSearch('Acetone');
    expect(input().disabled).toBe(true);

    await press('logo');
    expect(address()).toBe('/app');
    expect(input().disabled).toBe(false);
    expect(input().value).toBe('');

    await press('recent');
    expect(input().disabled).toBe(true);
    await answer('Benzene');
    expect(input().disabled).toBe(false);
    expect(shownResult()).toBe('Benzene');
  });

  it('keeps the late answer of the abandoned search off the start screen', async () => {
    await openSearch('Acetone');
    await press('logo');
    await answer('Acetone');
    expect(shownResult()).toBe('');
    expect(input().disabled).toBe(false);
  });

  it('drops a search that was still waiting for the running one', async () => {
    await openSearch('Acetone');
    await press('recent');
    expect(address()).toBe('/app?q=Benzene');

    await press('logo');
    expect(address()).toBe('/app');
    expect(input().disabled).toBe(false);
    expect(vi.mocked(searchChemical).mock.calls.map(([name]) => name)).toEqual(['Acetone']);
  });
});

describe('moving around after a search', () => {
  it('drops a running search when the browser goes back to the start screen', async () => {
    await openSearch('Acetone');
    await press('start');
    expect(input().disabled).toBe(false);
    await answer('Acetone');
    expect(shownResult()).toBe('');
  });

  it('keeps the result while the lab tools are open', async () => {
    await openSearch('Acetone');
    await answer('Acetone');
    await press('tools');
    expect(shownResult()).toBe('Acetone');
  });

  it('adds a search to the history once, not again for a new sort order', async () => {
    addSearchHistory.mockClear();
    await openSearch('Acetone');
    await answer('Acetone');
    await press('sort');
    await answer('Acetone');
    expect(shownResult()).toBe('Acetone');
    expect(addSearchHistory).toHaveBeenCalledTimes(1);
  });
});
