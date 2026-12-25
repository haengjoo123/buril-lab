import { useEffect, useCallback, lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { requestAdaptiveBack } from './utils/adaptiveLayout';
import { MainLayout } from './components/MainLayout';
import { AccountBoundary } from './components/AccountBoundary';
import { ErrorBoundary, LazyPart } from './components/ErrorBoundary';
import { SearchTabView } from './components/SearchTabView';
import { VoiceAgentSheet } from './components/VoiceAgentSheet';
import { openVoiceAgentSheet } from './components/openVoiceAgentSheet';

const Scanner = lazy(() => import('./components/Scanner'));
import type { ScannerSelectionMeta } from './components/Scanner';

import { WasteV2DisabledCartView } from './components/WasteV2DisabledCartView';
import {
  isAgentModeEnabled,
  isDailyInspectionEnabled,
  isDeviceRemindersEnabled,
  isLabToolsEnabled,
  isQrLabelsEnabled,
  isWasteV2Enabled,
} from './config/featureFlags';
import { useAgentMode } from './features/agent/useAgentMode';
import { useWasteChemicalEnrichment } from './hooks/useWasteChemicalEnrichment';
import { SafetyDisclaimer, hasCurrentSafetyAcknowledgement } from './components/SafetyDisclaimer';
import { applyDocumentMeta, getDocumentMeta, getLegalDocumentKind } from './utils/seo';
import type { CabinetSearchResult } from './services/cabinetService';
import type { InventoryItem } from './services/inventoryService';
import { searchChemical } from './services/searchService';
import { analyzeChemical } from './utils/chemicalAnalyzer';
import { normalizeCasNumber } from './utils/casNumber';
import { isMassCapacity } from './utils/wasteBatch';
import { useWasteStore } from './store/useWasteStore';
import { useAuth } from './hooks/useAuth';
import { useAppUiState, type AppTab } from './hooks/useAppUiState';
import { useSearchFlow } from './hooks/useSearchFlow';
import { useLabAdminAttentionCount } from './hooks/useLabAdminAttentionCount';
import { useLabStore } from './store/useLabStore';
import { useReminderSync } from './features/reminders/useReminderSync';
import { qrTargetRoute, type QrTarget } from './features/qrLabels/qrPayload';
import { useQrSpaceSwitch } from './features/qrLabels/useQrSpaceSwitch';
import { useOnboardingStore, type OnboardingMissionKey } from './store/useOnboardingStore';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { SafetyCenterShell } from './features/safety-center/SafetyCenterShell';
import { isAuthRequiredPath, sanitizeReturnTo } from './utils/authRoutes';
import { lazyNamed, preloadWhenIdle } from './utils/lazyNamed';
import {
  getLegacyLabAppRedirect,
  isOpsPath,
  isLabAppPath,
  isSafetyCenterPath,
  labAppRoute,
} from './utils/appRoutes';
import { focusCabinetItem } from './services/cabinetFocusService';
import { useActionToast } from './components/admin/ActionToast';
import { analyticsService } from './services/analyticsService';
import { recordSearchAction } from './services/searchAnalyticsService';
import type { VoiceQueryContext, VoiceQueryResponse, VoiceUiAction } from './utils/voiceAgent';
import {
  requiresSolidSlurryWasteBatch,
  type WasteBatchDisposalReason,
} from './features/fridge/reagentDisposalFlow';

// Screens that are not part of the first paint of the lab app load on demand,
// so the entry bundle stays small. Loaders are kept as functions so a chunk can
// also be requested ahead of the render that needs it.
const loadGatewayLanding = () => import('./components/GatewayLanding');
const loadAuthView = () => import('./components/AuthView');
const loadResetPasswordView = () => import('./components/ResetPasswordView');
const loadPrivacyPolicyView = () => import('./components/PrivacyPolicyView');
const loadLegalDocumentView = () => import('./components/LegalDocumentView');
const loadCartView = () => import('./components/CartView');

const GatewayLanding = lazyNamed(loadGatewayLanding, 'GatewayLanding');
const AuthView = lazyNamed(loadAuthView, 'AuthView');
const ResetPasswordView = lazyNamed(loadResetPasswordView, 'ResetPasswordView');
const PrivacyPolicyView = lazyNamed(loadPrivacyPolicyView, 'PrivacyPolicyView');
const LegalDocumentView = lazyNamed(loadLegalDocumentView, 'LegalDocumentView');
const CartView = lazyNamed(loadCartView, 'CartView');
const OnboardingMissionPanel = lazyNamed(
  () => import('./components/onboarding/OnboardingMissionPanel'),
  'OnboardingMissionPanel',
);
const WasteLogView = lazyNamed(() => import('./components/WasteLogView'), 'WasteLogView');
const FridgeView = lazyNamed(() => import('./features/fridge/FridgeView'), 'FridgeView');
const CabinetListView = lazyNamed(() => import('./features/fridge/CabinetListView'), 'CabinetListView');
const InventoryListView = lazyNamed(() => import('./features/inventory/InventoryListView'), 'InventoryListView');
const LabAdminView = lazyNamed(() => import('./features/admin/LabAdminView'), 'LabAdminView');
const SafetyCenterWorkspace = lazyNamed(
  () => import('./features/safety-center/SafetyCenterWorkspace'),
  'SafetyCenterWorkspace',
);
const OpsConsoleView = lazyNamed(() => import('./features/ops/OpsConsoleView'), 'OpsConsoleView');
const ToolsWorkspace = lazy(() => import('./features/tools/ToolsWorkspace'));
const ToolsRuntime = lazy(() => import('./features/tools/ToolsRuntime'));

const isNativeApp = Capacitor.isNativePlatform();

/**
 * Start fetching the screen for the address the app opened on while the
 * session is still being restored, instead of after it.
 */
function preloadEntryRoute(pathname: string) {
  const load =
    pathname === '/' ? (isNativeApp ? null : loadGatewayLanding)
    : pathname === '/login' ? loadAuthView
    : pathname === '/reset-password' ? loadResetPasswordView
    : pathname === '/privacy' ? loadPrivacyPolicyView
    : getLegalDocumentKind(pathname) ? loadLegalDocumentView
    : null;
  // A failed warm-up is not an error: the render that needs the screen imports it again.
  void load?.().catch(() => {});
}

if (typeof window !== 'undefined') {
  preloadEntryRoute(window.location.pathname);
}

const onboardingPlatform = isNativeApp ? 'native' : 'web';

function TabContentFallback() {
  return (
    <div className="h-full min-h-[16rem] flex items-center justify-center">
      <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
    </div>
  );
}

function FullScreenLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950">
      <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
    </div>
  );
}

function AppContent({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const { t, i18n } = useTranslation();
  const { session, user, isLoading: isAuthLoading, signIn, signUp, requestPasswordReset, signOut: endSession } = auth;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const locationState = location.state as { cabinetId?: string; itemId?: string } | null;

  const activeCabinetId = searchParams.get('id') || locationState?.cabinetId || null;

  const cart = useWasteStore((state) => state.cart);
  const parkedBatchCount = useWasteStore((state) => state.parkedBatches.length);
  const wasteDraftCount = parkedBatchCount + (cart.length > 0 ? 1 : 0);
  const setWasteScope = useWasteStore((state) => state.setScope);
  const recentSearches = useWasteStore((state) => state.recentSearches);
  const addSearchHistory = useWasteStore((state) => state.addSearchHistory);
  const removeSearchHistory = useWasteStore((state) => state.removeSearchHistory);
  const clearSearchHistory = useWasteStore((state) => state.clearSearchHistory);
  const loadSearchHistory = useWasteStore((state) => state.loadSearchHistory);
  const [isSafetyAcknowledged, setIsSafetyAcknowledged] = useState(() => {
    try {
      return hasCurrentSafetyAcknowledgement(window.localStorage);
    } catch {
      return false;
    }
  });
  const [isAddingWasteComponent, setIsAddingWasteComponent] = useState(false);
  const [wasteComponentSearchRequestKey, setWasteComponentSearchRequestKey] = useState(0);
  const [scanSelection, setScanSelection] = useState<{
    searchTerm: string;
    meta: ScannerSelectionMeta;
  } | null>(null);
  const [onboardingCheckedUserId, setOnboardingCheckedUserId] = useState<string | null>(null);
  const currentLabId = useLabStore((state) => state.currentLabId);
  const myLabs = useLabStore((state) => state.myLabs);
  const currentRole = myLabs.find((membership) => membership.lab_id === currentLabId)?.role;
  const isAdmin = currentRole === 'admin';
  const labsLoaded = useLabStore((state) => state.labsLoaded);
  useQrSpaceSwitch(isQrLabelsEnabled);
  useReminderSync({
    enabled: isDeviceRemindersEnabled,
    userId: user?.id ?? null,
    labId: currentLabId,
    language: i18n.language,
    inspectionAvailable: isDailyInspectionEnabled,
  });
  // Whether we know if the admin tab exists: personal space never has it; a lab needs its role.
  const isLabRoleResolved = !currentLabId || Boolean(currentRole) || labsLoaded;
  const { showToast: showAppToast, toastElement: appToastElement } = useActionToast();
  const signOut = useCallback(async () => {
    try {
      await endSession();
    } catch {
      showAppToast(i18n.language.startsWith('ko')
        ? '로그아웃하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.'
        : 'Could not sign out. Check your connection and try again.', { tone: 'error', durationMs: 8000 });
    }
  }, [endSession, i18n.language, showAppToast]);
  // Lab the admin tab was last shown for (as admin), so leaving it can say why.
  const adminTabLabIdRef = useRef<string | null>(null);
  const isWelcomeOpen = useOnboardingStore((state) => state.isWelcomeOpen);
  const hasCompletedWelcome = useOnboardingStore((state) => state.hasCompletedWelcome);
  const hasSkippedOnboarding = useOnboardingStore((state) => state.hasSkippedOnboarding);
  const hasCompletedMissionOnboarding = useOnboardingStore((state) => state.hasCompletedMissionOnboarding);
  const syncVersion = useOnboardingStore((state) => state.syncVersion);
  const setActiveOnboardingUser = useOnboardingStore((state) => state.setActiveUser);
  const applyRemoteOnboardingProgress = useOnboardingStore((state) => state.applyRemoteOnboardingProgress);
  const openWelcome = useOnboardingStore((state) => state.openWelcome);
  const markMissionCompleted = useOnboardingStore((state) => state.markMissionCompleted);
  const activeOnboardingUserId = session?.user?.id ?? user?.id ?? null;
  const hasAuthSession = Boolean(session);
  const isOnboardingRemoteChecked = hasAuthSession
    && Boolean(activeOnboardingUserId)
    && onboardingCheckedUserId === activeOnboardingUserId;

  const {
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
  } = useSearchFlow({
    pathname: location.pathname,
    searchParams,
    navigate,
    t,
    addSearchHistory,
    labId: currentLabId,
  });

  useEffect(() => {
    if (!scanSelection || !lastSearchQuery) return;
    if (scanSelection.searchTerm.trim().toLowerCase() !== lastSearchQuery.trim().toLowerCase()) {
      setScanSelection(null);
    }
  }, [lastSearchQuery, scanSelection]);

  const isAuthenticated = !!session;
  const navigateToLogin = useCallback((returnTo: string = `${location.pathname}${location.search}`) => {
    navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }, [location.pathname, location.search, navigate]);

  const {
    activeTab,
    isScanning,
    setIsScanning,
    isCartOpen,
    setIsCartOpen,
    logRefreshKey,
    incrementLogRefreshKey,
    handleTabClick,
    searchInputFocusKey,
    requestSearchInputFocus,
  } = useAppUiState({
    pathname: location.pathname,
    activeCabinetId,
    currentLabId,
    lastSearchQuery,
    navigate,
    isAuthenticated,
  });
  // Agent mode shares the search bar. It steps aside while a waste component is being picked,
  // because that search feeds the open batch.
  const agentSearchProps = useAgentMode({
    enabled: isAgentModeEnabled && !isAddingWasteComponent,
    isSearchTab: activeTab === 'search',
    searchParams,
    navigate,
    isAuthenticated,
    navigateToLogin,
    language: i18n.language.startsWith('ko') ? 'ko' : 'en',
    isAdmin,
    currentLabId,
    onSearchChemical: (searchQuery) => {
      setScanSelection(null);
      navigateWithFreshFilters(searchQuery, 'manual');
    },
    onOpenWasteBatch: () => {
      setIsAddingWasteComponent(false);
      setIsCartOpen(true);
    },
  });
  // The sheet copies this into its store whenever it changes, so it must only
  // change when one of its values does, not on every render of the app.
  const voiceLanguage = i18n.language.startsWith('ko') ? 'ko' : 'en';
  const voiceScreen = activeTab === 'cabinet' ? 'cabinet' : 'search';
  const voiceContext = useMemo<VoiceQueryContext>(() => ({
    screen: voiceScreen,
    cabinetId: activeCabinetId || undefined,
    labId: currentLabId || undefined,
    language: voiceLanguage,
  }), [voiceScreen, activeCabinetId, currentLabId, voiceLanguage]);
  // Red "확인할 일" count on the admin tab: cached per lab, never reloaded on a mere tab switch,
  // and only loaded inside the lab app (not on the gateway, legal or center pages).
  const adminAttentionCount = useLabAdminAttentionCount({
    labId: currentLabId,
    isAdmin: isAdmin && isLabAppPath(location.pathname),
    activeTab,
  });

  const handleStartInventoryWasteBatch = useCallback(async (
    item: InventoryItem,
    options?: { reason?: WasteBatchDisposalReason },
  ) => {
    const wasteState = useWasteStore.getState();
    const requiresSolidMatrix = requiresSolidSlurryWasteBatch(options?.reason);
    const incidentContext = options?.reason === 'broken' || options?.reason === 'leak'
      ? options.reason
      : null;
    const initialScopeKey = wasteState.scopeKey;
    const initialWasEmpty = wasteState.batch.components.length === 0;
    if (
      (item.lab_id ?? null) !== (wasteState.batch.labId ?? null) ||
      (item.lab_id === null && item.user_id !== (wasteState.batch.userId ?? null))
    ) {
      throw new Error(t('cabinet_waste_scope_changed'));
    }
    if (incidentContext && !initialWasEmpty) {
      throw new Error(t('cabinet_incident_waste_batch_conflict'));
    }
    if (requiresSolidMatrix && !initialWasEmpty && wasteState.batch.matrix !== 'solid_slurry') {
      throw new Error(t('cabinet_solid_waste_batch_conflict'));
    }

    const verifiedInventoryCas = normalizeCasNumber(item.cas_number);
    const queryForLookup = verifiedInventoryCas || item.name;
    let chemical = null;
    try {
      chemical = await searchChemical(queryForLookup);
    } catch (lookupError) {
      console.warn('[Waste V2] Inventory chemical lookup failed; preserving an unverified component.', lookupError);
    }

    const analysis = analyzeChemical(chemical ?? {
      id: `inventory:${item.id}`,
      name: item.name,
      casNumber: verifiedInventoryCas ?? '',
      molecularFormula: '',
      properties: {
        isOrganic: false,
        isHalogenated: false,
      },
    });
    const identityWasVerifiedByCas = Boolean(
      verifiedInventoryCas &&
      chemical &&
      normalizeCasNumber(chemical.casNumber) === verifiedInventoryCas,
    );
    const isCabinetItem = item._source === 'cabinet_item';
    const latestWasteState = useWasteStore.getState();
    if (
      latestWasteState.scopeKey !== initialScopeKey ||
      (item.lab_id ?? null) !== (latestWasteState.batch.labId ?? null) ||
      (item.lab_id === null && item.user_id !== (latestWasteState.batch.userId ?? null))
    ) {
      throw new Error(t('cabinet_waste_scope_changed'));
    }
    const wasEmpty = latestWasteState.batch.components.length === 0;
    if (incidentContext && !wasEmpty) {
      throw new Error(t('cabinet_incident_waste_batch_conflict'));
    }
    if (requiresSolidMatrix && !wasEmpty && latestWasteState.batch.matrix !== 'solid_slurry') {
      throw new Error(t('cabinet_solid_waste_batch_conflict'));
    }

    latestWasteState.addToCart(analysis, {
      sourceType: isCabinetItem ? 'cabinet' : 'inventory',
      sourceRef: item.id,
      inventoryId: isCabinetItem ? undefined : item.id,
      cabinetId: isCabinetItem ? item.id : undefined,
      // Name-only lookups can resolve to similarly named materials. Only an
      // exact, checksum-valid CAS match is automatically confirmed.
      identityConfidence: identityWasVerifiedByCas ? 'verified' : 'review_required',
      ghsDataStatus: chemical?.hazardLookup?.status === 'classified' || chemical?.hazardLookup?.status === 'not_classified'
        ? 'verified'
        : chemical?.hazardLookup?.status === 'source_absent' || chemical?.hazardLookup?.status === 'identity_ambiguous'
          ? 'lookup_failed'
          : chemical ? 'not_checked' : 'lookup_failed',
      inventoryDisposalQuantity: isCabinetItem || item.quantity <= 1 ? 1 : undefined,
      // An inventory container is discarded as supplied; broken or contaminated
      // containers and mass-labelled products are handled as solids.
      materialForm: requiresSolidMatrix || isMassCapacity(item.capacity) ? 'solid' : 'neat',
      inventorySnapshot: {
        brand: item.brand,
        productNumber: item.product_number,
        location: item.cabinet_name || item.storage_location_name || null,
        nominalCapacity: item.capacity,
        quantity: item.quantity,
        remainingPercent: item.remaining_percent,
      },
    });
    if (wasEmpty && requiresSolidMatrix) {
      useWasteStore.getState().setMatrix('solid_slurry');
    }
    if (wasEmpty && options?.reason === 'leak') {
      // A spill can involve liquid, absorbent, packaging, or an unknown matrix.
      // Do not infer an ordinary solvent stream from the inventory product alone.
      useWasteStore.getState().setMatrix('unknown');
    }
    if (incidentContext) {
      useWasteStore.getState().setIncidentContext(incidentContext);
    }
    setIsCartOpen(true);
  }, [setIsCartOpen, t]);
  const wasOnboardingOpenRef = useRef(false);
  const onboardingBaselineRef = useRef({
    result,
    cartCount: cart.length,
  });
  const previousOnboardingTabRef = useRef(activeTab);

  const isLoginRoute = location.pathname === '/login';
  const isResetPasswordRoute = location.pathname === '/reset-password';
  const isPrivacyRoute = location.pathname === '/privacy';
  const legalDocumentKind = getLegalDocumentKind(location.pathname);
  const isFeedbackAdminRoute = location.pathname === '/feedback-admin';
  const isGatewayRoute = location.pathname === '/';
  const isLabRoute = isLabAppPath(location.pathname);
  const isCenterRoute = isSafetyCenterPath(location.pathname);
  const isOpsRoute = isOpsPath(location.pathname);

  // Warm the screen the next tap most likely opens, so it appears without a network wait.
  useEffect(() => {
    if (isAuthLoading || !isLabRoute) return undefined;
    const loaders = !isAuthenticated ? [loadAuthView] : isWasteV2Enabled ? [loadCartView] : [];
    return preloadWhenIdle(loaders);
  }, [isAuthLoading, isAuthenticated, isLabRoute]);
  const legacyLabAppRedirect = getLegacyLabAppRedirect(location.pathname);
  const legacyOpsRedirect = isFeedbackAdminRoute ? '/ops/feedback' : null;
  const nativeGatewayRedirect = isNativeApp && isGatewayRoute ? labAppRoute() : null;
  const rootSearchRedirect = isGatewayRoute && searchParams.has('q') ? labAppRoute() : null;
  const labAppRedirectTarget = legacyLabAppRedirect ?? nativeGatewayRedirect ?? rootSearchRedirect;

  useEffect(() => {
    setWasteScope(activeOnboardingUserId, currentLabId);
  }, [activeOnboardingUserId, currentLabId, setWasteScope]);

  useWasteChemicalEnrichment(activeOnboardingUserId, currentLabId);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

    let disposed = false;
    let removeListener: (() => Promise<void>) | undefined;
    void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (requestAdaptiveBack()) return;
      if (isScanning) {
        setIsScanning(false);
        return;
      }
      if (isCartOpen) {
        setIsCartOpen(false);
        return;
      }
      if (canGoBack) {
        navigate(-1);
        return;
      }
      if (window.confirm(t('native_exit_confirm' as never))) {
        void CapacitorApp.exitApp();
      }
    }).then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      removeListener = handle.remove;
    });

    return () => {
      disposed = true;
      void removeListener?.();
    };
  }, [isCartOpen, isScanning, navigate, setIsCartOpen, setIsScanning, t]);

  // Keyed on the user, not the session object: a token refresh replaces the
  // session but leaves the search history unchanged.
  const sessionUserId = session?.user?.id ?? null;
  useEffect(() => {
    if (sessionUserId) {
      loadSearchHistory();
    }
  }, [sessionUserId, loadSearchHistory]);

  // Lost admin rights (personal space, another lab, transfer) while on the admin route: leave it.
  useEffect(() => {
    if (!session || activeTab !== 'admin') {
      adminTabLabIdRef.current = null;
      return;
    }
    if (isAuthLoading || !isLabRoleResolved) return;
    if (isAdmin) {
      adminTabLabIdRef.current = currentLabId;
      return;
    }
    const shownForLabId = adminTabLabIdRef.current;
    adminTabLabIdRef.current = null;
    // Explain only when the open tab was taken away; a non-admin opening the URL just lands on search.
    if (shownForLabId) {
      showAppToast(
        t(shownForLabId === currentLabId ? 'admin_rights_lost_toast' : 'admin_tab_closed_other_space_toast'),
        { tone: 'info' },
      );
    }
    navigate(labAppRoute(), { replace: true });
  }, [isAuthLoading, session, activeTab, isLabRoleResolved, isAdmin, currentLabId, navigate, showAppToast, t]);

  useEffect(() => {
    if (!labAppRedirectTarget) return;
    navigate(`${labAppRedirectTarget}${location.search}`, { replace: true });
  }, [labAppRedirectTarget, location.search, navigate]);

  useEffect(() => {
    if (!legacyOpsRedirect) return;
    navigate(legacyOpsRedirect, { replace: true });
  }, [legacyOpsRedirect, navigate]);

  useEffect(() => {
    if (isAuthLoading || labAppRedirectTarget || legacyOpsRedirect) return;
    if (isGatewayRoute || isLoginRoute || isResetPasswordRoute || isPrivacyRoute || legalDocumentKind || isFeedbackAdminRoute || isCenterRoute || isOpsRoute || isLabRoute) return;
    navigate(labAppRoute(), { replace: true });
  }, [
    isAuthLoading,
    labAppRedirectTarget,
    legacyOpsRedirect,
    isGatewayRoute,
    isLoginRoute,
    isResetPasswordRoute,
    isPrivacyRoute,
    legalDocumentKind,
    isFeedbackAdminRoute,
    isCenterRoute,
    isOpsRoute,
    isLabRoute,
    navigate,
  ]);

  useEffect(() => {
    if (isAuthLoading || session) return;
    if (labAppRedirectTarget) return;
    if (isLoginRoute || isResetPasswordRoute) return;
    if (!isAuthRequiredPath(location.pathname)) return;
    const returnTo = `${location.pathname}${location.search}`;
    navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`, { replace: true });
  }, [isAuthLoading, session, labAppRedirectTarget, isLoginRoute, isResetPasswordRoute, location.pathname, location.search, navigate]);

  useEffect(() => {
    if (isAuthLoading || !session) return;
    if (!isLoginRoute) return;
    const raw = searchParams.get('returnTo');
    const destination = sanitizeReturnTo(raw) ?? labAppRoute();
    navigate(destination, { replace: true });
  }, [isAuthLoading, session, isLoginRoute, navigate, searchParams]);

  useEffect(() => {
    syncVersion();
  }, [syncVersion]);

  useEffect(() => {
    setActiveOnboardingUser(activeOnboardingUserId);
  }, [activeOnboardingUserId, setActiveOnboardingUser]);

  useEffect(() => {
    if (!hasAuthSession || !activeOnboardingUserId) {
      setOnboardingCheckedUserId(null);
      return;
    }

    let isCancelled = false;

    void analyticsService.getOnboardingProgress().then((progress) => {
      if (isCancelled) return;

      if (progress) {
        applyRemoteOnboardingProgress(activeOnboardingUserId, progress);
      }

      setOnboardingCheckedUserId(activeOnboardingUserId);
    });

    return () => {
      isCancelled = true;
    };
  }, [activeOnboardingUserId, applyRemoteOnboardingProgress, hasAuthSession]);

  useEffect(() => {
    document.documentElement.lang = i18n.language.startsWith('ko') ? 'ko' : 'en';
  }, [i18n.language]);

  useEffect(() => {
    const language = i18n.language.startsWith('ko') ? 'ko' : 'en';
    applyDocumentMeta(getDocumentMeta(location.pathname, language, t('app_title')));
  }, [i18n.language, location.pathname, t]);

  useEffect(() => {
    const handleSafetyAcknowledged = () => setIsSafetyAcknowledged(true);
    window.addEventListener('buril:safety-acknowledged', handleSafetyAcknowledged);

    return () => {
      window.removeEventListener('buril:safety-acknowledged', handleSafetyAcknowledged);
    };
  }, []);

  useEffect(() => {
    if (
      !session ||
      !isSafetyAcknowledged ||
      !isOnboardingRemoteChecked ||
      !isLabRoute ||
      isWelcomeOpen ||
      hasCompletedWelcome ||
      hasCompletedMissionOnboarding ||
      hasSkippedOnboarding
    ) {
      return;
    }

    openWelcome();
  }, [
    session,
    isSafetyAcknowledged,
    isOnboardingRemoteChecked,
    isLabRoute,
    isWelcomeOpen,
    hasCompletedWelcome,
    hasCompletedMissionOnboarding,
    hasSkippedOnboarding,
    openWelcome,
  ]);

  const completeOnboardingMission = useCallback((mission: OnboardingMissionKey, sourceScreen: string) => {
    const onboardingState = useOnboardingStore.getState();
    if (
      onboardingState.hasSkippedOnboarding ||
      onboardingState.hasCompletedMissionOnboarding ||
      onboardingState.completedMissions[mission]
    ) {
      return;
    }

    markMissionCompleted(mission);

    void analyticsService.trackOnboardingEvent({
      eventType: 'step_completed',
      stepKey: mission,
      sourceScreen,
      platform: onboardingPlatform,
      metadata: {
        active_tab: activeTab,
        cart_count: cart.length,
      },
    });

    if (mission === 'search') {
      void analyticsService.trackOnboardingEvent({
        eventType: 'first_value_reached',
        stepKey: mission,
        sourceScreen,
        platform: onboardingPlatform,
        metadata: {
          // Length only: the raw search text is not stored with onboarding events.
          query_length: (lastSearchQuery || query).trim().length,
        },
      });
    }
  }, [activeTab, cart.length, lastSearchQuery, markMissionCompleted, query]);

  useEffect(() => {
    if (isWelcomeOpen && !wasOnboardingOpenRef.current) {
      onboardingBaselineRef.current = {
        result,
        cartCount: cart.length,
      };
      previousOnboardingTabRef.current = activeTab;
    }

    if (!isWelcomeOpen) {
      previousOnboardingTabRef.current = activeTab;
    }

    wasOnboardingOpenRef.current = isWelcomeOpen;
  }, [activeTab, cart.length, isWelcomeOpen, result]);

  useEffect(() => {
    if (
      !isWelcomeOpen ||
      !result ||
      result === onboardingBaselineRef.current.result
    ) {
      return;
    }

    completeOnboardingMission('search', 'search');
  }, [completeOnboardingMission, isWelcomeOpen, result]);

  useEffect(() => {
    if (!isWelcomeOpen || cart.length <= onboardingBaselineRef.current.cartCount) return;
    completeOnboardingMission('disposal', 'search');
  }, [cart.length, completeOnboardingMission, isWelcomeOpen]);

  useEffect(() => {
    if (!isWelcomeOpen) {
      previousOnboardingTabRef.current = activeTab;
      return;
    }

    if (previousOnboardingTabRef.current === activeTab) return;
    previousOnboardingTabRef.current = activeTab;

    if (activeTab === 'cabinet') {
      completeOnboardingMission('cabinet', 'cabinet');
      return;
    }

    if (activeTab === 'inventory') {
      completeOnboardingMission('inventory', 'inventory');
    }
  }, [activeTab, completeOnboardingMission, isWelcomeOpen]);

  const handleOnboardingNavigateTab = useCallback((tab: AppTab) => {
    handleTabClick(tab);

    if (tab === 'cabinet') {
      completeOnboardingMission('cabinet', 'cabinet');
    } else if (tab === 'inventory') {
      completeOnboardingMission('inventory', 'inventory');
    }
  }, [completeOnboardingMission, handleTabClick]);

  useEffect(() => {
    if (location.pathname !== labAppRoute('/cabinet') || searchParams.get('id') || !locationState?.cabinetId) {
      return;
    }

    navigate(labAppRoute(`/cabinet?id=${locationState.cabinetId}`), {
      replace: true,
      state: locationState,
    });
  }, [location.pathname, locationState, navigate, searchParams]);

  const handleNavigateToCabinet = useCallback((cabinetId: string, itemId: string) => {
    if (!session) {
      const returnTo = labAppRoute(`/cabinet?id=${cabinetId}`);
      navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }

    navigate(labAppRoute(`/cabinet?id=${cabinetId}`), {
      state: { cabinetId, itemId },
    });

    void focusCabinetItem({ cabinetId, itemId });
  }, [navigate, session]);

  const handleCabinetSearchResultClick = useCallback(async (item: CabinetSearchResult) => {
    if (currentSearchEventId) {
      void recordSearchAction({
        eventId: currentSearchEventId,
        actionType: 'result_selected',
        targetType: 'cabinet',
        targetRef: item.itemId,
        matchedStandardName: item.itemName,
      });
    }
    if (!session) {
      const returnTo = labAppRoute(`/cabinet?id=${item.cabinetId}`);
      navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }

    navigate(labAppRoute(`/cabinet?id=${item.cabinetId}`));
    await focusCabinetItem({
      cabinetId: item.cabinetId,
      itemId: item.itemId,
      shelfId: item.shelfId,
    });
  }, [currentSearchEventId, navigate, session]);

  const handleVoiceUiAction = useCallback(async (action: VoiceUiAction, _result: VoiceQueryResponse) => {
    if (action.type === 'open_waste_batch_review') {
      setIsAddingWasteComponent(false);
      setIsCartOpen(true);
      return;
    }

    if (action.type === 'search_reagent') {
      const searchQuery = action.query?.trim() || _result.match?.name?.trim() || _result.resolvedText.trim();
      if (!searchQuery) {
        return;
      }

      navigateWithFreshFilters(searchQuery, 'voice');
      return;
    }

    if (_result.intent !== 'location') {
      return;
    }

    if (action.type !== 'focus_cabinet_item' || !action.cabinetId || !action.highlightItemId) {
      return;
    }

    if (!session) {
      navigateToLogin(labAppRoute(`/cabinet?id=${action.cabinetId}`));
      return;
    }

    navigate(labAppRoute(`/cabinet?id=${action.cabinetId}`), {
      state: {
        cabinetId: action.cabinetId,
        itemId: action.highlightItemId,
      },
    });

    await focusCabinetItem({
      cabinetId: action.cabinetId,
      itemId: action.highlightItemId,
      shelfId: action.shelfId,
    });
  }, [navigate, navigateToLogin, navigateWithFreshFilters, session, setIsCartOpen]);

  const handleQrCode = (target: QrTarget) => {
    setIsScanning(false);
    navigate(qrTargetRoute(target));
  };

  const handleScan = (scannedText: string, selectionMeta: ScannerSelectionMeta) => {
    setIsScanning(false);
    setScanSelection({ searchTerm: scannedText, meta: selectionMeta });
    navigateWithFreshFilters(scannedText, 'scan');
  };

  if (isAuthLoading) {
    return <FullScreenLoader />;
  }

  if (isPrivacyRoute) {
    return <PrivacyPolicyView onBack={() => navigate(-1)} />;
  }

  if (legalDocumentKind) {
    return <LegalDocumentView kind={legalDocumentKind} onBack={() => navigate(-1)} />;
  }

  if (isResetPasswordRoute) {
    return <ResetPasswordView />;
  }

  if (labAppRedirectTarget) {
    return <FullScreenLoader />;
  }

  if (isGatewayRoute) {
    return (
      <GatewayLanding
        isAuthenticated={!!session}
        userEmail={user?.email}
        onNavigateToApp={() => navigate(labAppRoute())}
        onNavigateToCenter={() => navigate('/center')}
        onLoginClick={() => navigate('/login')}
        onSignOut={session ? signOut : undefined}
      />
    );
  }

  const guestRedirectingToLogin =
    !session && !isLoginRoute && isAuthRequiredPath(location.pathname);

  if (guestRedirectingToLogin) {
    return <FullScreenLoader />;
  }

  if (!session && isLoginRoute) {
    const showAuthPrompt = Boolean(searchParams.get('returnTo'));
    return (
      <AuthView
        onSignIn={signIn}
        onSignUp={signUp}
        onRequestPasswordReset={requestPasswordReset}
        authPrompt={showAuthPrompt ? t('auth_required_for_feature') : undefined}
        onBackToSearch={() => navigate(labAppRoute(), { replace: true })}
      />
    );
  }

  if (!session && !isLabRoute) {
    return (
      <GatewayLanding
        isAuthenticated={false}
        onNavigateToApp={() => navigate(labAppRoute())}
        onNavigateToCenter={() => navigate('/center')}
        onLoginClick={() => navigate('/login')}
      />
    );
  }

  if (isOpsRoute) {
    return (
      <>
        {appToastElement}
        <SafetyDisclaimer />

        <Suspense fallback={<FullScreenLoader />}>
          <OpsConsoleView
            userEmail={user?.email}
            onSignOut={signOut}
            onExitToApp={() => navigate(labAppRoute())}
          />
        </Suspense>
      </>
    );
  }

  if (isFeedbackAdminRoute) {
    return <FullScreenLoader />;
  }

  if (isCenterRoute) {
    return (
      <>
        {appToastElement}
        <SafetyDisclaimer />

        <SafetyCenterShell
          userEmail={user?.email}
          onSignOut={signOut}
          onExitToLab={() => navigate(labAppRoute())}
        >
          <ErrorBoundary placement="content" resetKey={location.pathname}>
            <Suspense fallback={<TabContentFallback />}>
              <SafetyCenterWorkspace />
            </Suspense>
          </ErrorBoundary>
        </SafetyCenterShell>
      </>
    );
  }

  return (
    <>
      <SafetyDisclaimer />

      {appToastElement}
      {user?.id && (isLabToolsEnabled) && <LazyPart><ToolsRuntime ownerId={user.id}/></LazyPart>}

      {isWelcomeOpen && isOnboardingRemoteChecked && !isScanning && (
        <LazyPart>
          <OnboardingMissionPanel
            activeTab={activeTab}
            cartCount={cart.length}
            hasSearchResult={Boolean(result)}
            isNativeApp={isNativeApp}
            onRunSampleSearch={() => {
              setScanSelection(null);
              navigateWithFreshFilters('Acetone');
            }}
            onOpenScanner={() => setIsScanning(true)}
            onNavigateTab={handleOnboardingNavigateTab}
          />
        </LazyPart>
      )}

      {isScanning && (
        <LazyPart suggestFeedback onClose={() => setIsScanning(false)} fallback={
          <div className="adaptive-overlay fixed inset-0 z-50 bg-black flex items-center justify-center">
            <Loader2 className="w-10 h-10 text-white animate-spin" />
          </div>
        }>
          <Scanner
            onScan={handleScan}
            onCode={isQrLabelsEnabled ? handleQrCode : undefined}
            onClose={() => setIsScanning(false)}
            onManualInput={() => {
              setIsScanning(false);
              requestSearchInputFocus();
            }}
          />
        </LazyPart>
      )}

      {isCartOpen && isAuthenticated && (
        isWasteV2Enabled ? (
          <LazyPart suggestFeedback onClose={() => setIsCartOpen(false)}>
            <CartView
              onClose={() => setIsCartOpen(false)}
              onDisposed={incrementLogRefreshKey}
              onOpenLogs={(wasteLogId, openCorrection = false) => navigate(wasteLogId
                ? `${labAppRoute('/logs')}?record=${encodeURIComponent(wasteLogId)}${openCorrection ? '&correct=1' : ''}`
                : labAppRoute('/logs'))}
              onAddComponent={() => {
                setIsAddingWasteComponent(true);
                setWasteComponentSearchRequestKey((requestKey) => requestKey + 1);
                setIsCartOpen(false);
                handleTabClick('search');
              }}
              onContinueSearch={() => {
                // The recorded batch is already cleared: plain search, input focused.
                setIsAddingWasteComponent(false);
                setWasteComponentSearchRequestKey((requestKey) => requestKey + 1);
                setIsCartOpen(false);
                handleTabClick('search');
              }}
            />
          </LazyPart>
        ) : (
          <WasteV2DisabledCartView
            onClose={() => setIsCartOpen(false)}
            onOpenLogs={() => navigate(labAppRoute('/logs'))}
          />
        )
      )}

      <MainLayout
        hideLabSwitcher={activeTab === 'tools'}
        onLogoClick={handleReset}
        userEmail={user?.email}
        onSignOut={isAuthenticated ? signOut : undefined}
        onLoginClick={!isAuthenticated ? () => navigateToLogin() : undefined}
        activeTab={activeTab}
        isAdmin={isAdmin}
        onTabClick={handleTabClick}
        adminAttentionCount={adminAttentionCount}
        recentSearches={recentSearches}
        onRecentSearchClick={(term) => {
          setScanSelection(null);
          navigateWithFreshFilters(term, 'history');
        }}
        onRemoveRecentSearch={removeSearchHistory}
        cartCount={wasteDraftCount}
        onCartClick={() => {
          if (!isAuthenticated) {
            navigateToLogin(labAppRoute());
            return;
          }

          setIsCartOpen(true);
        }}
      >
        <Suspense fallback={<TabContentFallback />}>
          {activeTab === 'tools' && user?.id && isLabToolsEnabled ? (
            <ToolsWorkspace key={user.id} ownerId={user.id}/>
          ) : activeTab === 'cabinet' ? (
            <div className="h-full">
              {activeCabinetId ? (
                <FridgeView
                  key={`${activeCabinetId}:${logRefreshKey}`}
                  cabinetId={activeCabinetId}
                  onBack={() => navigate(labAppRoute('/cabinet'))}
                  onStartWasteBatch={isWasteV2Enabled ? handleStartInventoryWasteBatch : undefined}
                />
              ) : (
                <CabinetListView onSelectCabinet={(id) => navigate(labAppRoute(`/cabinet?id=${id}`))} />
              )}
            </div>
          ) : activeTab === 'logs' ? (
            <WasteLogView
              key={logRefreshKey}
              initialWasteLogId={searchParams.get('record')}
              openCorrection={searchParams.get('correct') === '1'}
            />
          ) : activeTab === 'inventory' ? (
            <InventoryListView
              key={logRefreshKey}
              userId={user?.id ?? null}
              onStartWasteBatch={isWasteV2Enabled ? handleStartInventoryWasteBatch : undefined}
            />
          ) : activeTab === 'admin' && isAdmin ? (
            <LabAdminView refreshKey={logRefreshKey} onStartWasteBatch={isWasteV2Enabled ? handleStartInventoryWasteBatch : undefined} />
          ) : activeTab === 'admin' && !isLabRoleResolved ? (
            <TabContentFallback />
          ) : (
            <SearchTabView
              cartCount={cart.length}
              cartItems={cart}
              onOpenCart={() => {
                if (!isAuthenticated) {
                  navigateToLogin(labAppRoute());
                  return;
                }

                setIsCartOpen(true);
              }}
              showRecentWasteLogs={isAuthenticated}
              onOpenLogs={() => {
                if (!isAuthenticated) {
                  navigateToLogin(labAppRoute('/logs'));
                  return;
                }

                navigate(labAppRoute('/logs'));
              }}
              query={query}
              lastSearchQuery={lastSearchQuery}
              isLoading={isLoading}
              isAiAnalyzing={isAiAnalyzing}
              error={error}
              errorKind={errorKind}
              onRetrySearch={retrySearch}
              result={result}
              scanSelectionMeta={scanSelection &&
                scanSelection.searchTerm.trim().toLowerCase() === lastSearchQuery.trim().toLowerCase()
                ? scanSelection.meta
                : undefined}
              sourceSearchEventId={currentSearchEventId ?? undefined}
              mediaProducts={mediaProducts}
              mediaBrands={mediaBrands}
              mediaCount={mediaCount}
              cabinetResults={cabinetResults}
              showAllProducts={showAllProducts}
              selectedBrand={selectedBrand}
              sortBy={sortBy}
              recentSearches={recentSearches}
              onQueryChange={(value) => {
                if (scanSelection && value.trim().toLowerCase() !== scanSelection.searchTerm.trim().toLowerCase()) {
                  setScanSelection(null);
                }
                setQuery(value);
              }}
              onSearchSubmit={(event) => {
                setScanSelection(null);
                handleSearch(event);
              }}
              onReset={() => {
                setScanSelection(null);
                handleReset();
              }}
              onResultAddConfirmed={() => {
                if (currentSearchEventId && result) {
                  void recordSearchAction({
                    eventId: currentSearchEventId,
                    actionType: 'result_selected',
                    targetType: 'chemical',
                    targetRef: result.chemical.id,
                    matchedCas: result.chemical.casNumber || null,
                    matchedStandardName: result.chemical.name,
                  });
                  void recordSearchAction({
                    eventId: currentSearchEventId,
                    actionType: 'added_to_batch',
                    targetType: 'batch',
                    targetRef: useWasteStore.getState().batch.id,
                    matchedCas: result.chemical.casNumber || null,
                    matchedStandardName: result.chemical.name,
                    metadata: { searchMode: isAddingWasteComponent ? 'add_component' : 'new_batch' },
                  });
                  if (scanSelection && (scanSelection.meta.userConfirmed || !scanSelection.meta.autoVerifiedIdentity)) {
                    void recordSearchAction({
                      eventId: currentSearchEventId,
                      actionType: 'scan_corrected',
                      targetType: 'chemical',
                      targetRef: result.chemical.id,
                      matchedCas: result.chemical.casNumber || null,
                      matchedStandardName: result.chemical.name,
                      metadata: {
                        selectedField: scanSelection.meta.selectedField,
                        corrected: true,
                      },
                    });
                  }
                }
                if (isAddingWasteComponent) {
                  setIsAddingWasteComponent(false);
                }
                if (isWelcomeOpen) {
                  completeOnboardingMission('disposal', 'search');
                }
                // Show the batch right away, as starting one from inventory does.
                // The onboarding tour keeps the search view in front instead.
                if (isAddingWasteComponent || !isWelcomeOpen) {
                  setIsCartOpen(true);
                }
              }}
              onSuggestionClick={(term) => {
                setScanSelection(null);
                navigateWithFreshFilters(term, 'autocomplete');
              }}
              onHistoryClick={(term) => {
                setScanSelection(null);
                navigateWithFreshFilters(term, 'history');
              }}
              onProductResultClick={(product) => {
                if (!currentSearchEventId) return;
                void recordSearchAction({
                  eventId: currentSearchEventId,
                  actionType: 'result_selected',
                  targetType: 'product',
                  targetRef: product.id,
                  matchedStandardName: product.product_name,
                });
              }}
              onOpenScanner={() => setIsScanning(true)}
              onClearSearchHistory={clearSearchHistory}
              onRemoveSearchHistory={removeSearchHistory}
              onCabinetResultClick={handleCabinetSearchResultClick}
              onBrandChange={handleBrandChange}
              onSortChange={handleSortChange}
              onClearFilters={handleClearFilters}
              onToggleShowAllProducts={() => setShowAllProducts(!showAllProducts)}
              onNavigateToCabinet={handleNavigateToCabinet}
              suggestions={suggestions}
              formChoices={formChoices}
              formChoicesQuery={formChoicesQuery}
              isSuggestionsLoading={isSuggestionsLoading}
              onClearSuggestions={clearSuggestions}
              wasteComponentSearchMode={isAddingWasteComponent}
              searchFocusRequestKey={wasteComponentSearchRequestKey}
              inputFocusRequestKey={searchInputFocusKey}
              onReturnToWasteBatch={() => {
                setIsAddingWasteComponent(false);
                setIsCartOpen(true);
              }}
              onRequireAuth={!isAuthenticated ? () => navigateToLogin() : undefined}
              agent={agentSearchProps}
              onOpenVoiceAgent={() => openVoiceAgentSheet({
                screen: 'search',
                language: i18n.language.startsWith('ko') ? 'ko' : 'en',
              })}
            />
          )}
        </Suspense>

      </MainLayout>

      <VoiceAgentSheet
        currentContext={voiceContext}
        onUiAction={handleVoiceUiAction}
      />
    </>
  );
}

/**
 * Route screens load on demand. One boundary above the whole app means a
 * navigation keeps the current screen until the next one is ready, and the
 * first load shows the same full-screen loader as session restore does.
 * A page that fails gives way to a notice, until another address is opened.
 */
function App() {
  const auth = useAuth();
  const { pathname } = useLocation();
  if (auth.isLoading) return <FullScreenLoader />;
  return (
    <ErrorBoundary placement="page" resetKey={pathname}>
      <Suspense fallback={<FullScreenLoader />}>
        <AccountBoundary userId={auth.user?.id ?? null}>
          <AppContent auth={auth} />
        </AccountBoundary>
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;
