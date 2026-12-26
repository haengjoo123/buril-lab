import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { searchChemical } from '../services/searchService';
import { getSearchErrorMessageKey } from '../utils/searchErrorMessage';
import { fetchChemicalSuggestionResult, type ChemicalFormChoice } from '../services/chemicalSuggestionService';
import { cabinetService, type CabinetSearchResult } from '../services/cabinetService';
import { searchMediaProductsAdvanced, type MediaProduct, type SortOption } from '../services/mediaProductService';
import { analyzeChemical, needsAiClassification } from '../utils/chemicalAnalyzer';
import { classifyChemicalWithAI } from '../services/aiClassificationService';
import type { AnalysisResult } from '../types';
import { getLabAppScopedPath, labAppRoute } from '../utils/appRoutes';
import { hasCasNumberFormat, normalizeCasNumber } from '../utils/casNumber';
import {
  recordSearchAction,
  recordSearchEvent,
  type RecordSearchEventInput,
  type SearchAnalyticsChannel,
  type SearchAnalyticsOutcome,
} from '../services/searchAnalyticsService';

/** not_found is a normal outcome, not a failure; technical errors can be retried. */
export type SearchErrorKind = 'not_found' | 'invalid_query' | 'technical';

interface UseSearchFlowParams {
  pathname: string;
  searchParams: URLSearchParams;
  navigate: NavigateFunction;
  t: TFunction;
  addSearchHistory: (query: string) => void;
  labId?: string | null;
}

interface UseSearchFlowResult {
  query: string;
  setQuery: (value: string) => void;
  lastSearchQuery: string;
  result: AnalysisResult | null;
  mediaProducts: MediaProduct[];
  mediaBrands: string[];
  mediaCount: number;
  cabinetResults: CabinetSearchResult[];
  showAllProducts: boolean;
  setShowAllProducts: (value: boolean) => void;
  selectedBrand: string;
  sortBy: SortOption;
  isLoading: boolean;
  isAiAnalyzing: boolean;
  error: string | null;
  errorKind: SearchErrorKind | null;
  retrySearch: () => void;
  handleBrandChange: (brand: string) => void;
  handleSortChange: (sort: SortOption) => void;
  handleClearFilters: () => void;
  handleSearch: (e?: FormEvent) => void;
  handleReset: () => void;
  navigateWithFreshFilters: (rawQuery: string, channel?: SearchAnalyticsChannel) => void;
  suggestions: string[];
  /** Forms to pick from when the typed name fits several reagents. */
  formChoices: ChemicalFormChoice[];
  /** The trimmed query the form choices belong to. */
  formChoicesQuery: string;
  isSuggestionsLoading: boolean;
  clearSuggestions: () => void;
  currentSearchEventId: string | null;
}

export function useSearchFlow({
  pathname,
  searchParams,
  navigate,
  t,
  addSearchHistory,
  labId,
}: UseSearchFlowParams): UseSearchFlowResult {
  const [query, setQuery] = useState('');
  const [lastSearchQuery, setLastSearchQuery] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [mediaProducts, setMediaProducts] = useState<MediaProduct[]>([]);
  const [mediaBrands, setMediaBrands] = useState<string[]>([]);
  const [mediaCount, setMediaCount] = useState(0);
  const [cabinetResults, setCabinetResults] = useState<CabinetSearchResult[]>([]);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const [isLoading, setIsLoading] = useState(false);
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<SearchErrorKind | null>(null);
  const [currentSearchEventId, setCurrentSearchEventId] = useState<string | null>(null);

  // Autocomplete states
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [formChoices, setFormChoices] = useState<ChemicalFormChoice[]>([]);
  const [formChoicesQuery, setFormChoicesQuery] = useState('');
  const [isSuggestionsLoading, setIsSuggestionsLoading] = useState(false);
  const searchSequenceRef = useRef(0);
  const referencePhRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSearchChannelRef = useRef<SearchAnalyticsChannel>('url');

  const urlQuery = useMemo(() => searchParams.get('q'), [searchParams]);
  const isSearchTab = useMemo(() => {
    const appPathname = getLabAppScopedPath(pathname);
    return !appPathname.startsWith('/logs')
      && !appPathname.startsWith('/cabinet')
      && !appPathname.startsWith('/inventory')
      && !appPathname.startsWith('/admin')
      && !appPathname.startsWith('/tools')
      && !pathname.startsWith('/center')
      && !pathname.startsWith('/ops')
      && !pathname.startsWith('/feedback-admin');
  }, [pathname]);

  const clearResults = useCallback(() => {
    setResult(null);
    setMediaProducts([]);
    setMediaBrands([]);
    setMediaCount(0);
    setCabinetResults([]);
  }, []);

  const performSearch = useCallback(async (
    searchQuery: string,
    brand: string = 'all',
    sort: SortOption = 'relevance',
    trackSubmittedSearch: boolean = true,
  ) => {
    if (!searchQuery.trim()) return;

    const searchSequence = ++searchSequenceRef.current;
    const searchChannel = pendingSearchChannelRef.current;
    const searchStartedAt = performance.now();
    // Records the outcome of a submitted search; null when untracked or overtaken by a newer search.
    const trackOutcome = async (
      outcome: SearchAnalyticsOutcome,
      details: Partial<RecordSearchEventInput> = {},
    ): Promise<string | null> => {
      if (!trackSubmittedSearch) return null;
      const eventId = await recordSearchEvent({
        rawQuery: searchQuery,
        searchChannel,
        outcome,
        labId,
        latencyMs: Math.round(performance.now() - searchStartedAt),
        ...details,
      });
      if (searchSequenceRef.current !== searchSequence) return null;
      setCurrentSearchEventId(eventId);
      return eventId;
    };
    if (trackSubmittedSearch) {
      pendingSearchChannelRef.current = 'url';
      setCurrentSearchEventId(null);
    }
    if (referencePhRetryRef.current) {
      clearTimeout(referencePhRetryRef.current);
      referencePhRetryRef.current = null;
    }

    if (hasCasNumberFormat(searchQuery) && !normalizeCasNumber(searchQuery)) {
      setIsLoading(false);
      setIsAiAnalyzing(false);
      clearResults();
      setLastSearchQuery(searchQuery);
      setError(t('search_invalid_cas_checksum', 'CAS 번호의 검증 숫자가 올바르지 않습니다. 번호를 확인해 주세요.'));
      setErrorKind('invalid_query');
      void trackOutcome('invalid_query');
      return;
    }

    setIsLoading(true);
    setIsAiAnalyzing(false);
    setError(null);
    setErrorKind(null);
    clearResults();
    setLastSearchQuery(searchQuery);

    try {
      // 화학물질/제품/시약장 검색은 병렬로 실행해 응답 지연을 줄인다.
      const [chemicalData, mediaSearchResult, cabinetSearchResult] = await Promise.all([
        searchChemical(searchQuery),
        searchMediaProductsAdvanced({
          query: searchQuery,
          limit: 50,
          brandFilter: brand,
          sortBy: sort,
        }),
        cabinetService.searchCabinetItems(searchQuery),
      ]);

      if (searchSequenceRef.current !== searchSequence) return;

      if (chemicalData) {
        let analysis = analyzeChemical(chemicalData);

        // 규칙 기반 분류 실패 시에만 AI 분류를 보조로 사용한다.
        if (needsAiClassification(analysis)) {
          setIsAiAnalyzing(true);
          try {
            const aiResult = await classifyChemicalWithAI(chemicalData);
            if (aiResult) {
              analysis = { ...analysis, ...aiResult };
            }
          } finally {
            setIsAiAnalyzing(false);
          }
        }

        if (searchSequenceRef.current !== searchSequence) return;

        setResult(analysis);

        const referencePhStatus = chemicalData.referencePhLookup?.status;
        if (referencePhStatus === 'pending' || referencePhStatus === 'transient_error') {
          const retryAfterMs = chemicalData.referencePhLookup?.retryAfterMs || 2_000;
          referencePhRetryRef.current = setTimeout(async () => {
            try {
              const refreshedChemical = await searchChemical(searchQuery);
              if (!refreshedChemical || searchSequenceRef.current !== searchSequence) return;
              const refreshedAnalysis = analyzeChemical(refreshedChemical);
              setResult((previous) => previous?.isAiEstimated && refreshedAnalysis.category === 'UNKNOWN'
                ? { ...previous, chemical: refreshedChemical }
                : refreshedAnalysis);
            } catch (retryError) {
              if (import.meta.env.DEV) console.warn('[Chemical search] Refresh failed:', retryError);
            } finally {
              referencePhRetryRef.current = null;
            }
          }, retryAfterMs);
        }
      }

      if (mediaSearchResult.products.length > 0) {
        setMediaProducts(mediaSearchResult.products);
        setMediaBrands(mediaSearchResult.brands);
        setMediaCount(mediaSearchResult.totalCount);
      }

      if (cabinetSearchResult.length > 0) {
        setCabinetResults(cabinetSearchResult);
      }

      if (!chemicalData && mediaSearchResult.products.length === 0 && cabinetSearchResult.length === 0) {
        setError(`'${searchQuery}'${t('search_not_found')}`);
        setErrorKind('not_found');
      } else if (trackSubmittedSearch) {
        // Changing a filter repeats the search but is not a new one.
        addSearchHistory(searchQuery);
      }

      const hasMatch = Boolean(chemicalData) || mediaSearchResult.products.length > 0 || cabinetSearchResult.length > 0;
      void trackOutcome(hasMatch ? 'matched' : 'no_result', {
        chemicalResultCount: chemicalData ? 1 : 0,
        productResultCount: mediaSearchResult.totalCount,
        cabinetResultCount: cabinetSearchResult.length,
        matchedCas: chemicalData?.casNumber || null,
        matchedPubchemCid: chemicalData && /^\d+$/.test(chemicalData.id) ? Number(chemicalData.id) : null,
        matchedKoshaId: chemicalData?.koshaId ?? null,
        matchedStandardName: chemicalData?.name || null,
      }).then((eventId) => {
        if (!eventId || !chemicalData) return;
        void recordSearchAction({
          eventId,
          actionType: 'result_opened',
          targetType: 'chemical',
          targetRef: chemicalData.id,
          matchedCas: chemicalData.casNumber || null,
          matchedStandardName: chemicalData.name,
        });
      });
    } catch (err) {
      if (searchSequenceRef.current !== searchSequence) return;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      setError(t(getSearchErrorMessageKey(err, isOnline)));
      setErrorKind('technical');
      if (import.meta.env.DEV) console.error(err);
      void trackOutcome('technical_error');
    } finally {
      if (searchSequenceRef.current === searchSequence) setIsLoading(false);
    }
  }, [t, addSearchHistory, labId, clearResults]);

  useEffect(() => () => {
    searchSequenceRef.current += 1;
    if (referencePhRetryRef.current) clearTimeout(referencePhRetryRef.current);
  }, []);

  useEffect(() => {
    if (!isSearchTab) return;

    if (urlQuery) {
      if (urlQuery !== lastSearchQuery && !isLoading) {
        setQuery(urlQuery);
        performSearch(urlQuery);
      }
      return;
    }

    if (!lastSearchQuery) return;

    // The browser's back button lands here too: drop a search that is still running.
    searchSequenceRef.current += 1;
    if (referencePhRetryRef.current) {
      clearTimeout(referencePhRetryRef.current);
      referencePhRetryRef.current = null;
    }
    setIsLoading(false);
    setQuery('');
    clearResults();
    setShowAllProducts(false);
    setSelectedBrand('all');
    setSortBy('relevance');
    setLastSearchQuery('');
    setError(null);
    setErrorKind(null);
    setIsAiAnalyzing(false);
    setCurrentSearchEventId(null);
  }, [urlQuery, lastSearchQuery, isLoading, performSearch, isSearchTab, clearResults]);

  // Debounced autocomplete effect
  useEffect(() => {
    if (!isSearchTab) return;

    const trimmedQuery = query.trim();
    const isLastSearch = trimmedQuery === lastSearchQuery.trim();
    // A query that found nothing still gets suggestions, so a typo has a next step.
    const isNotFoundQuery = isLastSearch && errorKind === 'not_found';

    // Don't search if query is too short, or if it matches the last executed search (meaning the user already searched it)
    if (trimmedQuery.length < 2 || (isLastSearch && !isNotFoundQuery)) {
      // Keep the same empty list: a new one would re-render the app on every keystroke.
      setSuggestions((current) => (current.length > 0 ? [] : current));
      setFormChoices((current) => (current.length > 0 ? [] : current));
      setIsSuggestionsLoading(false);
      return;
    }

    let isActive = true;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      setIsSuggestionsLoading(true);
      try {
        const next = await fetchChemicalSuggestionResult(trimmedQuery, 5, controller.signal);
        if (isActive) {
          setSuggestions(next.suggestions);
          setFormChoices(next.formChoices);
          setFormChoicesQuery(trimmedQuery);
        }
      } catch {
        if (isActive) {
          setSuggestions([]);
          setFormChoices([]);
        }
      } finally {
        if (isActive) {
          setIsSuggestionsLoading(false);
        }
      }
    }, isNotFoundQuery ? 0 : 300); // 300ms debounce while typing

    return () => {
      isActive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, lastSearchQuery, errorKind, isSearchTab]);

  const clearSuggestions = useCallback(() => {
    setSuggestions([]);
    setFormChoices([]);
  }, []);

  const handleBrandChange = useCallback((brand: string) => {
    setSelectedBrand(brand);
    setShowAllProducts(false);
    if (lastSearchQuery) {
      performSearch(lastSearchQuery, brand, sortBy, false);
    }
  }, [lastSearchQuery, performSearch, sortBy]);

  const handleSortChange = useCallback((sort: SortOption) => {
    setSortBy(sort);
    setShowAllProducts(false);
    if (lastSearchQuery) {
      performSearch(lastSearchQuery, selectedBrand, sort, false);
    }
  }, [lastSearchQuery, performSearch, selectedBrand]);

  const handleClearFilters = useCallback(() => {
    setSelectedBrand('all');
    setSortBy('relevance');
    if (lastSearchQuery) {
      performSearch(lastSearchQuery, 'all', 'relevance', false);
    }
  }, [lastSearchQuery, performSearch]);

  const navigateWithFreshFilters = useCallback((
    rawQuery: string,
    channel: SearchAnalyticsChannel = 'manual',
  ) => {
    const normalized = rawQuery.trim();
    setSelectedBrand('all');
    setSortBy('relevance');
    if (!normalized) {
      navigate(labAppRoute());
      return;
    }
    pendingSearchChannelRef.current = channel;
    // The URL effect skips an unchanged query, so a failed search would never rerun.
    if (isSearchTab && error && normalized === lastSearchQuery && urlQuery === normalized) {
      if (!isLoading) {
        setQuery(normalized);
        void performSearch(normalized);
      }
      return;
    }
    navigate(`${labAppRoute()}?q=${encodeURIComponent(normalized)}`);
  }, [error, isLoading, isSearchTab, lastSearchQuery, navigate, performSearch, urlQuery]);

  const retrySearch = useCallback(() => {
    if (!lastSearchQuery || isLoading) return;
    pendingSearchChannelRef.current = 'manual';
    setQuery(lastSearchQuery);
    void performSearch(lastSearchQuery, selectedBrand, sortBy);
  }, [isLoading, lastSearchQuery, performSearch, selectedBrand, sortBy]);

  const handleSearch = useCallback((e?: FormEvent) => {
    e?.preventDefault();
    navigateWithFreshFilters(query, 'manual');
  }, [navigateWithFreshFilters, query]);

  const handleReset = useCallback(() => {
    searchSequenceRef.current += 1;
    if (referencePhRetryRef.current) {
      clearTimeout(referencePhRetryRef.current);
      referencePhRetryRef.current = null;
    }
    // The search just dropped no longer unlocks the box, so this does. The router
    // changes the address in a transition; doing both in one keeps a search that
    // was waiting for the dropped one from starting in between.
    startTransition(() => setIsLoading(false));
    navigate(labAppRoute());
  }, [navigate]);

  return {
    query,
    setQuery,
    lastSearchQuery,
    result,
    mediaProducts,
    mediaBrands,
    mediaCount,
    cabinetResults,
    showAllProducts,
    setShowAllProducts,
    selectedBrand,
    sortBy,
    isLoading,
    isAiAnalyzing,
    error,
    errorKind,
    retrySearch,
    handleBrandChange,
    handleSortChange,
    handleClearFilters,
    handleSearch,
    handleReset,
    navigateWithFreshFilters,
    suggestions,
    formChoices,
    formChoicesQuery,
    isSuggestionsLoading,
    clearSuggestions,
    currentSearchEventId,
  };
}
