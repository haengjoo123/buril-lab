import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { CabinetTrash } from './components/CabinetTrash';
import React, { lazy, Suspense, useState, useEffect, useLayoutEffect } from 'react';
import { ReagentEditPanel } from './ReagentEditPanel';
import { useFridgeStore } from '../../store/fridgeStore';
import { AlertCircle, Atom, Box, Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Factory, FlaskConical, Info, Layers, Minus, MoreVertical, PencilRuler, Plus, Ratio, SplitSquareVertical, Tag, ArrowLeft, Save, Loader2, ScanLine, CheckCircle2, ShieldAlert, Trash2, X, Undo2, Redo2, type LucideIcon } from 'lucide-react';
import { SegmentedControl } from '../../components/SegmentedControl';
import { useTranslation } from 'react-i18next';
import { CustomDialog } from '../../components/CustomDialog';
import { CameraCaptureModal, type CameraCaptureQueueItem } from './components/CameraCaptureModal';
import {
    canAutoPlaceReagentScan,
    isAutoScanType,
    scanReagentLabel,
    type ReagentScanResult,
} from '../../services/aiReagentScanService';
import { analyticsService } from '../../services/analyticsService';
import { cabinetService } from '../../services/cabinetService';
import type { InventoryItem } from '../../services/inventoryService';
import { StorageCompatBanner } from './components/StorageCompatBanner';
import { CabinetAutoLayoutPreviewModal } from './components/CabinetAutoLayoutPreviewModal';
import { CasSuggestionCard } from '../../components/CasSuggestionCard';
import { ReagentDateFields } from '../../components/ReagentDateFields';
import { supabase } from '../../services/supabaseClient';
import { OnboardingGuideCard } from '../../components/onboarding/OnboardingGuideCard';
import { useOnboardingStore } from '../../store/useOnboardingStore';
import { getSuggestedCasInputMethod, useCasSuggestion } from '../../hooks/useCasSuggestion';
import { useAdaptiveLayout } from '../../hooks/useAdaptiveLayout';
import { AdaptivePaneLayout } from '../../components/AdaptivePaneLayout';
import type { WasteBatchDisposalReason } from './reagentDisposalFlow';
import { resolveAutoPlacementStorageData } from '../../utils/storagePlacementGate';
import type { ManufacturerDateType } from '../../utils/manufacturerDate';

import ReagentModelPreview from './components/ReagentModelPreview';
import { REAGENT_MODELS, isReagentType } from '../../utils/reagentModels';
import { resizedPlacement } from '../../utils/cabinetPlacementValidation';
import { ShelfHeightControl } from './ShelfHeightControl';
import { CONTAINER_BASE_WIDTHS, DEFAULT_HEIGHT_WEIGHT, shelfWeight } from '../../utils/reagentPlacementMetrics';
import type { PendingPlacement, ReagentPlacement, ReagentTemplateType, ShelfData } from '../../types/fridge';
import { createCabinetLayoutSnapshot } from '../../utils/cabinetLayoutHistory';
import {
    buildCabinetCompatMarks,
    checkCabinetCompatibility,
    checkCabinetContainment,
    checkCabinetReviewConflicts,
} from '../../utils/storageCompatibilityChecker';
import { isCabinetLockRulesEnabled, isRegulationBatchEnabled } from '../../config/featureFlags';
import { useRegulatedLockRequired } from '../../hooks/useChemicalRegulationMap';

const FridgeScene = lazy(() =>
    import('./FridgeScene').then((module) => ({ default: module.FridgeScene }))
);
const SceneLoadingFallback = () => (
    <div className="absolute inset-0 flex items-center justify-center bg-slate-50/80 dark:bg-slate-950/80">
        <div className="rounded-xl border border-slate-200 bg-white/90 p-3 text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-blue-500" />
        </div>
    </div>
);


type ToastTone = 'success' | 'error' | 'info';

interface ToastState {
    id: number;
    message: string;
    tone: ToastTone;
    /** Top of the layout undo stack right after the action; undo only while it still is. */
    undoAnchor?: ShelfData[];
}

const TOAST_STYLES: Record<ToastTone, { className: string; icon: LucideIcon }> = {
    success: { className: 'bg-emerald-600 text-white', icon: CheckCircle2 },
    error: { className: 'bg-red-600 text-white', icon: AlertCircle },
    info: { className: 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900', icon: Info },
};

const currentUndoAnchor = (): ShelfData[] | undefined => {
    const stack = useFridgeStore.getState().layoutUndoStack;
    return stack[stack.length - 1];
};

export interface FridgeViewProps {
    cabinetId: string;
    onBack?: () => void;
    onStartWasteBatch?: (
        item: InventoryItem,
        options?: { reason?: WasteBatchDisposalReason },
    ) => Promise<void>;
}

interface GenericContainerItem {
    name: string;
    type: ReagentTemplateType;
    color: string;
    width: number;
    chemicalData: {
        name: string;
    };
}

interface PendingScanReview {
    queueItemId: string;
    scan: ReagentScanResult;
}

const NumberInput = ({ value, min, max, onChange, className }: { value: number; min: number; max: number; onChange: (v: number) => void; className?: string }) => {
    const [localVal, setLocalVal] = React.useState(value.toString());
    React.useEffect(() => { setLocalVal(value.toString()); }, [value]);

    const apply = () => {
        let v = parseInt(localVal, 10);
        if (Number.isNaN(v)) {
            setLocalVal(value.toString());
        } else {
            v = Math.max(min, Math.min(max, v));
            setLocalVal(v.toString());
            onChange(v);
        }
    };

    return (
        <input
            type="number"
            min={min}
            max={max}
            step={1}
            value={localVal}
            onChange={e => setLocalVal(e.target.value)}
            onBlur={apply}
            onKeyDown={e => {
                if (e.key === 'Enter') {
                    e.currentTarget.blur();
                }
            }}
            className={className}
        />
    );
};

export const FridgeView: React.FC<FridgeViewProps> = ({ cabinetId, onBack, onStartWasteBatch }) => {
    const { t } = useTranslation();
    const showOnboardingGuide = useOnboardingStore((state) => state.hasCompletedWelcome && !state.hasSkippedOnboarding && !state.seenGuides.cabinetDetail);
    const markGuideSeen = useOnboardingStore((state) => state.markGuideSeen);
    const layout = useAdaptiveLayout();
    const [verticalPanelPos, setVerticalPanelPos] = useState(50);
    const [isEditPanelVisible, setIsEditPanelVisible] = useState(false);
    // A cabinet created a moment ago opens straight into placing reagents.
    const [isReagentTrayVisible, setIsReagentTrayVisible] = useState(() => {
        const intent = useFridgeStore.getState().cabinetOpenIntent;
        return intent?.cabinetId === cabinetId && intent.mode === 'PLACE';
    });
    const [lastSeenMode, setLastSeenMode] = useState(() => useFridgeStore.getState().mode);
    const [isTrayMenuOpen, setIsTrayMenuOpen] = useState(false);
    const trayMenuRef = React.useRef<HTMLDivElement>(null);
    const trayRef = React.useRef<HTMLDivElement>(null);
    const scrollTray = (direction: number) => {
        const tray = trayRef.current;
        if (tray) tray.scrollBy({ left: direction * Math.max(104, Math.floor(tray.clientWidth / 104) * 104), behavior: 'smooth' });
    };
    const primaryPaneRef = React.useRef<HTMLDivElement>(null);
    const bottomOverlayRef = React.useRef<HTMLDivElement>(null);
    const hasLoadedOnceRef = React.useRef(false);
    const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
    const [isClearSecondConfirmOpen, setIsClearSecondConfirmOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const savedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    // Naming / Size Configuration Modal State
    const [placementName, setPlacementName] = useState('');
    const [placementMemo, setPlacementMemo] = useState('');
    const [placementSize, setPlacementSize] = useState<number>(1.0); // 0.8 (S), 1.0 (M), 1.2 (L)
    const [placementCapacity, setPlacementCapacity] = useState('');
    const [placementExpiry, setPlacementExpiry] = useState('');
    const [placementManufacturerDateType, setPlacementManufacturerDateType] = useState<ManufacturerDateType>('unlabeled');
    const [placementReceivedDate, setPlacementReceivedDate] = useState('');
    const [placementOpenedDate, setPlacementOpenedDate] = useState('');
    const [placementBrand, setPlacementBrand] = useState('');
    const [placementProductNumber, setPlacementProductNumber] = useState('');
    const [placementCas, setPlacementCas] = useState('');
    const [placementRemainingPercent, setPlacementRemainingPercent] = useState<number>(100);
    const [isPlacementDetailsOpen, setIsPlacementDetailsOpen] = useState(false);
    const [detailsPlacement, setDetailsPlacement] = useState<PendingPlacement | null>(null);

    // Scan & Auto-Place State
    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const [scanQueueItems, setScanQueueItems] = useState<CameraCaptureQueueItem[]>([]);
    const scanPendingTasksRef = React.useRef<{ id: string; imageSrc: string }[]>([]);
    const scanActiveCountRef = React.useRef(0);
    const scanPlacementQueueRef = React.useRef<Promise<void>>(Promise.resolve());
    const pendingScanReviewsRef = React.useRef<PendingScanReview[]>([]);
    const activeScanReviewRef = React.useRef<PendingScanReview | null>(null);
    const [isScanning, setIsScanning] = useState(false);
    const [scanResult, setScanResult] = useState<ReagentScanResult | null>(null);
    const [scanDialogOpen, setScanDialogOpen] = useState(false);
    const [scanName, setScanName] = useState('');
    const [scanCas, setScanCas] = useState('');
    const [scanContainerType, setScanContainerType] = useState<ReagentTemplateType | null>(null);
    const [scanSize, setScanSize] = useState<number>(1.0);
    const [scanCapacity, setScanCapacity] = useState('');
    const [scanExpiry, setScanExpiry] = useState('');
    const [scanManufacturerDateType, setScanManufacturerDateType] = useState<ManufacturerDateType>('unlabeled');
    const [scanReceivedDate, setScanReceivedDate] = useState('');
    const [scanOpenedDate, setScanOpenedDate] = useState('');
    const [scanMemo, setScanMemo] = useState('');
    const [scanBrand, setScanBrand] = useState('');
    const [scanProductNumber, setScanProductNumber] = useState('');
    const [scanRemainingPercent, setScanRemainingPercent] = useState<number>(100);

    // Toast state: a new action always replaces the current toast.
    const [toast, setToast] = useState<ToastState | null>(null);
    const toastSequenceRef = React.useRef(0);
    const showToast = React.useCallback((message: string, tone: ToastTone = 'success', undoAnchor?: ShelfData[]) => {
        toastSequenceRef.current += 1;
        setToast({ id: toastSequenceRef.current, message, tone, undoAnchor });
    }, []);
    const [isCoarsePointer, setIsCoarsePointer] = useState(false);
    const [storageCompatBannerReopenToken, setStorageCompatBannerReopenToken] = useState(0);
    const [isCompatibilityPreviewVisible, setIsCompatibilityPreviewVisible] = useState(false);

    // 모바일: 시약 내려놓은 직후 발생하는 합성 클릭(ghost click)으로 백드롭이 눌리는 것 방지
    const placementModalOpenedAtRef = React.useRef<number>(0);
    /** 시약 정보 입력 모달: 이름 입력란 — 모달 열릴 때 자동 포커스해 ghost click 흡수 */
    const placementNameInputRef = React.useRef<HTMLInputElement>(null);

    const mode = useFridgeStore((state) => state.mode);
    const setMode = useFridgeStore((state) => state.setMode);
    const addShelf = useFridgeStore((state) => state.addShelf);
    const removeShelf = useFridgeStore((state) => state.removeShelf);
    const addVerticalPanel = useFridgeStore((state) => state.addVerticalPanel);
    const removeVerticalPanel = useFridgeStore((state) => state.removeVerticalPanel);
    const shelves = useFridgeStore((state) => state.shelves);
    const setDraggedTemplate = useFridgeStore((state) => state.setDraggedTemplate);
    const draggedTemplate = useFridgeStore((state) => state.draggedTemplate);
    const cabinetWidth = useFridgeStore((state) => state.cabinetWidth);
    const cabinetHeight = useFridgeStore((state) => state.cabinetHeight);
    const cabinetDepth = useFridgeStore((state) => state.cabinetDepth);
    const cabinetAspectRatio = useFridgeStore((state) => state.cabinetAspectRatio);
    const setCabinetDimensions = useFridgeStore((state) => state.setCabinetDimensions);
    const setCabinetDepth = useFridgeStore((state) => state.setCabinetDepth);
    const setCabinetAspectRatio = useFridgeStore((state) => state.setCabinetAspectRatio);
    const setFocusedShelfId = useFridgeStore((state) => state.setFocusedShelfId);
    const loadCabinet = useFridgeStore((state) => state.loadCabinet);
    const saveCabinet = useFridgeStore((state) => state.saveCabinet);
    const cabinetName = useFridgeStore((state) => state.cabinetName);
    const isLoadingCabinet = useFridgeStore((state) => state.isLoadingCabinet);
    const cabinetSaveError = useFridgeStore((state) => state.cabinetSaveError);
    const clearCabinet = useFridgeStore((state) => state.clearCabinet);
    const pendingPlacement = useFridgeStore((state) => state.pendingPlacement);
    const setPendingPlacement = useFridgeStore((state) => state.setPendingPlacement);
    const placeReagent = useFridgeStore((state) => state.placeReagent);
    const autoPlaceReagent = useFridgeStore((state) => state.autoPlaceReagent);
    const autoPlaceResult = useFridgeStore((state) => state.autoPlaceResult);
    const clearAutoPlaceResult = useFridgeStore((state) => state.clearAutoPlaceResult);
    const compatibilityPlanPreview = useFridgeStore((state) => state.compatibilityPlanPreview);
    const isBuildingCompatibilityPlan = useFridgeStore((state) => state.isBuildingCompatibilityPlan);
    const isApplyingCompatibilityPlan = useFridgeStore((state) => state.isApplyingCompatibilityPlan);
    const buildCompatibilityPlan = useFridgeStore((state) => state.buildCompatibilityPlan);
    const applyCompatibilityPlan = useFridgeStore((state) => state.applyCompatibilityPlan);
    const clearCompatibilityPlan = useFridgeStore((state) => state.clearCompatibilityPlan);
    const selectedReagentId = useFridgeStore((state) => state.selectedReagentId);
    const setSelectedReagentId = useFridgeStore((state) => state.setSelectedReagentId);
    const layoutUndoStack = useFridgeStore((state) => state.layoutUndoStack);
    const layoutRedoStack = useFridgeStore((state) => state.layoutRedoStack);
    const undoCabinetLayout = useFridgeStore((state) => state.undoCabinetLayout);
    const redoCabinetLayout = useFridgeStore((state) => state.redoCabinetLayout);

    // Entering place mode always brings up the reagent tray.
    if (mode !== lastSeenMode) {
        setLastSeenMode(mode);
        if (mode === 'PLACE') setIsReagentTrayVisible(true);
    }

    const [showModalContent, setShowModalContent] = useState(false);
    const placementCasSuggestion = useCasSuggestion({
        enabled: Boolean(pendingPlacement && showModalContent),
        inputName: placementName,
        casNumber: placementCas,
        sourceType: 'fridge_manual_placement',
        brand: placementBrand,
        productNumber: placementProductNumber,
        capacity: placementCapacity,
        onApplyCasNumber: setPlacementCas,
    });
    const scanCasSuggestion = useCasSuggestion({
        enabled: scanDialogOpen && !isScanning,
        inputName: scanName,
        casNumber: scanCas,
        sourceType: 'fridge_scan_placement',
        brand: scanBrand,
        productNumber: scanProductNumber,
        capacity: scanCapacity,
        onApplyCasNumber: setScanCas,
    });
    const storageCompatWarningMap = React.useMemo(() => checkCabinetCompatibility(shelves), [shelves]);
    const storageCompatReviewMap = React.useMemo(() => checkCabinetReviewConflicts(shelves), [shelves]);
    // Only a cabinet recorded as having no lock is checked, so unset cabinets cost nothing.
    const cabinetLocked = useFridgeStore(s => s.cabinetLocked);
    const checkLock = isCabinetLockRulesEnabled && cabinetLocked === false;
    const cabinetCasNumbers = React.useMemo(() => shelves.flatMap(shelf => shelf.items.map(item => item.casNo)), [shelves]);
    const isRegulatedLockRequired = useRegulatedLockRequired(cabinetCasNumbers, checkLock && isRegulationBatchEnabled);
    const storageContainmentMap = React.useMemo(
        () => checkCabinetContainment(shelves, checkLock ? false : null, item => isRegulatedLockRequired(item.casNo)),
        [checkLock, isRegulatedLockRequired, shelves]
    );
    const storageCompatMarks = React.useMemo(
        () => buildCabinetCompatMarks(storageCompatWarningMap, storageCompatReviewMap, storageContainmentMap),
        [storageCompatWarningMap, storageCompatReviewMap, storageContainmentMap]
    );
    const storageCompatIssueCount = React.useMemo(() => {
        let count = 0;
        storageCompatWarningMap.forEach((warnings) => {
            count += warnings.length;
        });
        storageCompatReviewMap.forEach((conflicts) => {
            count += conflicts.length;
        });
        storageContainmentMap.forEach((findings) => {
            count += findings.length;
        });
        return count;
    }, [storageCompatWarningMap, storageCompatReviewMap, storageContainmentMap]);

    // The detail fields start closed for a new reagent and open when one already has a value.
    if (pendingPlacement !== detailsPlacement) {
        setDetailsPlacement(pendingPlacement);
        if (pendingPlacement) setPlacementSize(pendingPlacement.initialScale ?? 1);
        setIsPlacementDetailsOpen(Boolean(
            placementBrand || placementProductNumber || placementExpiry || placementReceivedDate
            || placementOpenedDate || placementMemo.trim() || placementManufacturerDateType !== 'unlabeled'
        ));
    }

    // 시약 정보 입력 모달 렌더링 지연 (모바일 고스트 클릭 방지용)
    React.useEffect(() => {
        if (!pendingPlacement) {
            setShowModalContent(false);
            return;
        }
        placementModalOpenedAtRef.current = Date.now();
        const t = setTimeout(() => setShowModalContent(true), 300);
        return () => clearTimeout(t);
    }, [pendingPlacement]);

    React.useEffect(() => {
        if (!cabinetId) return;

        let reloadTimeout: ReturnType<typeof setTimeout>;
        let isDisposed = false;
        let isReloading = false;
        let hasPendingReload = false;
        let needsReload = false;
        let pendingCabinetRevision: number | null = null;

        const runReload = async () => {
            if (isDisposed) return;
            if (isReloading) {
                hasPendingReload = true;
                return;
            }

            isReloading = true;
            // Opening a cabinet starts in VIEW (or its open intent); realtime reloads keep
            // the mode. A ref, so StrictMode's repeated effect does not reset it twice.
            const resetMode = !hasLoadedOnceRef.current;
            hasLoadedOnceRef.current = true;
            try {
                await loadCabinet(cabinetId, { resetMode });
            } finally {
                isReloading = false;
                if (hasPendingReload && !isDisposed) {
                    hasPendingReload = false;
                    void runReload();
                }
            }
        };

        void runReload();

        const handleChange = (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
            if (payload.table === 'cabinet_items' && payload.eventType === 'UPDATE') {
                const row = payload.new;
                const item = useFridgeStore.getState().shelves.flatMap(s => s.items).find(i => i.id === row.id);
                // Enrichment only updates GHS columns. Reloading for it would
                // cancel the remaining lookups and clear the user's shelf focus.
                if (item && item.shelfId === row.shelf_id && item.position === Number(row.position)
                    && item.width === Number(row.width) && (item.depthPosition ?? 50) === Number(row.depth_position)
                    && item.template === row.template && item.name === row.name
                    && (item.casNo ?? null) === row.cas_no && (item.linkedInventoryItemId ?? null) === row.inventory_item_id
                    && (item.brand ?? null) === row.brand && (item.capacity ?? null) === row.capacity
                    && (item.productNumber ?? null) === row.product_number && (item.notes ?? null) === row.notes
                    && (item.expiryDate ?? null) === row.expiry_date && (item.receivedDate ?? null) === row.received_date
                    && (item.openedDate ?? null) === row.opened_date && (item.manufacturerDateType ?? 'unlabeled') === row.manufacturer_date_type
                    && (item.remaining_percent ?? null) === row.remaining_percent) return;
            }
            // Our own saves rewrite every shelf row unchanged; those echoes need no reload
            // (a reload would drop the highlight, focus and undo the save just produced).
            if (payload.table === 'cabinet_shelves' && payload.eventType === 'UPDATE') {
                const row = payload.new;
                const shelf = useFridgeStore.getState().shelves.find(s => s.id === row.id);
                if (shelf && shelf.level === Number(row.level)
                    && shelfWeight(shelf) === Number(row.height_weight ?? DEFAULT_HEIGHT_WEIGHT)
                    && JSON.stringify(shelf.dividers ?? []) === JSON.stringify(row.dividers ?? [])) return;
            }
            const currentMode = useFridgeStore.getState().mode;
            // 편집 모드나 배치 모드 중일 때는 사용자 작업을 방해하지 않기 위해 자동 새로고침을 건너뜁니다.
            if (currentMode === 'EDIT' || currentMode === 'PLACE') return;

            if (payload.table === 'cabinets' && payload.eventType === 'UPDATE') {
                const row = payload.new;
                const state = useFridgeStore.getState();
                const sameVisibleCabinet = row.name === state.cabinetName && Number(row.width) === state.cabinetWidth
                    && Number(row.height) === state.cabinetHeight && Number(row.depth) === state.cabinetDepth;
                // Decide after the debounce, once our own save has recorded its revision.
                if (sameVisibleCabinet && row.layout_revision != null) pendingCabinetRevision = Number(row.layout_revision);
                else needsReload = true;
            } else {
                needsReload = true;
            }

            clearTimeout(reloadTimeout);
            // 여러 변경 이벤트가 동시에 발생할 수 있으므로 디바운스 처리
            reloadTimeout = setTimeout(() => {
                const isOwnSaveEcho = pendingCabinetRevision !== null
                    && pendingCabinetRevision === cabinetService.getLoadedRevision(cabinetId);
                const shouldReload = needsReload || (pendingCabinetRevision !== null && !isOwnSaveEcho);
                needsReload = false;
                pendingCabinetRevision = null;
                if (shouldReload) void runReload();
            }, 500);
        };

        const channel = supabase.channel(`cabinet_realtime_${cabinetId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'cabinet_items', filter: `cabinet_id=eq.${cabinetId}` }, handleChange)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'cabinet_shelves', filter: `cabinet_id=eq.${cabinetId}` }, handleChange)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'cabinets', filter: `id=eq.${cabinetId}` }, handleChange)
            .subscribe();

        return () => {
            isDisposed = true;
            supabase.removeChannel(channel);
            clearTimeout(reloadTimeout);
        };
    }, [cabinetId, loadCabinet]);

    // Placement result toast (manual, scan and auto-place): "Toluene → 1층" with undo.
    useEffect(() => {
        if (autoPlaceResult) {
            showToast(
                `${autoPlaceResult.reagentName} → ${t('inventory_shelf_level', { level: autoPlaceResult.shelfLevel })}`,
                'success',
                currentUndoAnchor()
            );
            const timer = setTimeout(() => {
                clearAutoPlaceResult();
            }, 4000);
            return () => clearTimeout(timer);
        }
    }, [autoPlaceResult, clearAutoPlaceResult, showToast, t]);

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => {
            setToast((current) => current?.id === toast.id ? null : current);
        }, toast.undoAnchor ? 6000 : 4000);
        return () => clearTimeout(timer);
    }, [toast]);

    useEffect(() => {
        if (!isTrayMenuOpen) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && trayMenuRef.current?.contains(event.target)) return;
            setIsTrayMenuOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsTrayMenuOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isTrayMenuOpen]);

    useEffect(() => {
        if (!cabinetSaveError) {
            setSaveStatus((current) => current === 'error' ? 'idle' : current);
            return;
        }
        setSaveStatus('error');
        showToast(t('cabinet_save_failed_retry'), 'error');
    }, [cabinetSaveError, showToast, t]);

    useEffect(() => {
        if (compatibilityPlanPreview) {
            setIsCompatibilityPreviewVisible(true);
            return;
        }
        setIsCompatibilityPreviewVisible(false);
    }, [compatibilityPlanPreview]);

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mediaQuery = window.matchMedia('(pointer: coarse)');
        const syncPointerType = () => {
            const hasTouchSupport = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
            const isMobileViewport = window.innerWidth <= 768;
            setIsCoarsePointer(mediaQuery.matches || (hasTouchSupport && isMobileViewport));
        };
        syncPointerType();

        if (typeof mediaQuery.addEventListener === 'function') {
            mediaQuery.addEventListener('change', syncPointerType);
            window.addEventListener('resize', syncPointerType);
            return () => {
                mediaQuery.removeEventListener('change', syncPointerType);
                window.removeEventListener('resize', syncPointerType);
            };
        }

        mediaQuery.addListener(syncPointerType);
        window.addEventListener('resize', syncPointerType);
        return () => {
            mediaQuery.removeListener(syncPointerType);
            window.removeEventListener('resize', syncPointerType);
        };
    }, []);

    // 자동저장 헬퍼 — 모든 상태 변경 후 호출
    const autoSave = React.useCallback(async (): Promise<boolean> => {
        if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
        setSaveStatus('saving');
        try {
            await useFridgeStore.getState().saveCabinet();
            setSaveStatus('saved');
            savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
            return true;
        } catch (err) {
            console.error('Auto-save failed:', err);
            setSaveStatus('error');
            return false;
        }
    }, []);

    // 수동 저장 (헤더 버튼)
    const handleSave = async () => {
        setIsSaving(true);
        try {
            await saveCabinet();
            setSaveStatus('saved');
            if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
            savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
        } catch (err) {
            console.error('Manual cabinet save failed:', err);
            setSaveStatus('error');
        } finally {
            setIsSaving(false);
        }
    };

    const isLayoutHistoryBusy = isSaving || isLoadingCabinet || saveStatus === 'saving';
    const canUndoLayout = layoutUndoStack.length > 0 && !isLayoutHistoryBusy;
    const canRedoLayout = layoutRedoStack.length > 0 && !isLayoutHistoryBusy;
    // Layout edits only happen in EDIT/PLACE; in VIEW keep undo/redo only while there is something to act on.
    const showLayoutHistory = mode !== 'VIEW' || layoutUndoStack.length > 0 || layoutRedoStack.length > 0;

    const handleUndoLayout = async () => {
        if (!canUndoLayout) return;
        const changed = undoCabinetLayout();
        if (changed) await autoSave();
        else showToast(t('cabinet_shelf_height_blocked'), 'error');
    };

    const handleRedoLayout = async () => {
        if (!canRedoLayout) return;
        const changed = redoCabinetLayout();
        if (changed) await autoSave();
        else showToast(t('cabinet_shelf_height_blocked'), 'error');
    };

    /** Undo the action a toast reports, only while it is still the latest layout change. */
    const handleToastUndo = async () => {
        const anchor = toast?.undoAnchor;
        setToast(null);
        const state = useFridgeStore.getState();
        if (!anchor || state.isLoadingCabinet || currentUndoAnchor() !== anchor) return;
        // Saves are queued in order, so undoing while the previous save is in flight is safe.
        if (undoCabinetLayout()) await autoSave();
    };

    const handleClearCabinet = async () => {
        // 전체비우기 전에 현재 아이템 목록 수집
        const state = useFridgeStore.getState();
        const currentCabinetId = state.cabinetId;
        const allItems = state.shelves.flatMap(s => s.items);
        const rollbackState = {
            shelves: createCabinetLayoutSnapshot(state.shelves),
            layoutUndoStack: state.layoutUndoStack.map(createCabinetLayoutSnapshot),
            layoutRedoStack: state.layoutRedoStack.map(createCabinetLayoutSnapshot),
            selectedReagentId: state.selectedReagentId,
            highlightedItemId: state.highlightedItemId,
            draggedItem: state.draggedItem,
            pendingPlacement: state.pendingPlacement,
            focusedShelfId: state.focusedShelfId,
            compatibilityPlanPreview: state.compatibilityPlanPreview,
        };

        clearCabinet();
        setIsClearConfirmOpen(false);
        setIsClearSecondConfirmOpen(false);

        // Persist the destructive cabinet change before clearing linked inventory.
        if (currentCabinetId) {
            try {
                await saveCabinet();
            } catch (err) {
                useFridgeStore.setState(rollbackState);
                console.error('Failed to clear cabinet state:', err);
                return;
            }

            try {
                // 연결된 재고 항목 삭제 및 폐기 로그 기록 (allItems가 없어도 DB에서 cabinet_id로 삭제함)
                showToast(t('msc_fridge_trash_moved'), 'info');

                if (allItems.length > 0) {
                    const names = allItems.map(i => i.name).join(', ');
                    await cabinetService.logActivity(
                        currentCabinetId,
                        'clear_all',
                        names.length > 200 ? names.slice(0, 197) + '...' : names
                    );
                }
            } catch (err) {
                console.error('Failed to clear linked cabinet inventory or log activity:', err);
            }
        }
    };

    const handleRemoveLastShelf = () => {
        if (shelves.length <= 1) return;
        const lastShelf = shelves[shelves.length - 1];
        const hadItems = lastShelf.items.length > 0;
        removeShelf(lastShelf.id);
        // The shelf disappearing is the feedback; only a shelf with reagents is worth a trash notice.
        void autoSave().then(saved => {
            if (saved && hadItems) showToast(t('msc_fridge_trash_moved_shelf'), 'info');
        });
    };

    const handleClearConfirmStep1 = () => {
        setIsClearConfirmOpen(false);
        setIsClearSecondConfirmOpen(true);
    };

    const handleOpenStorageCompatBanner = () => {
        if (storageCompatIssueCount === 0) return;
        setStorageCompatBannerReopenToken((current) => current + 1);
    };

    const handleBuildCompatibilityPreview = async () => {
        if (compatibilityPlanPreview) {
            setIsCompatibilityPreviewVisible(true);
            return;
        }

        const preview = await buildCompatibilityPlan();
        if (preview) {
            setIsCompatibilityPreviewVisible(true);
            return;
        }

        if (!preview) {
            showToast(t('cabinet_auto_place_failed'), 'error');
        }
    };

    const handleApplyCompatibilityPreview = async () => {
        const movedItemIds = compatibilityPlanPreview?.movedItemIds ?? [];
        const applied = await applyCompatibilityPlan();
        if (!applied) {
            setSaveStatus('error');
            showToast(t('cabinet_auto_place_save_failed'), 'error');
            return;
        }

        // Show the result: whole cabinet in view, moved bottles highlighted, one-tap undo.
        setIsReagentTrayVisible(false);
        setFocusedShelfId(null);
        useFridgeStore.getState().revealItems(movedItemIds, { clearAfterMs: 5000 });
        showToast(t('cabinet_auto_place_success'), 'success', currentUndoAnchor());
        setSaveStatus('saved');
        if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
        savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
    };

    const handleHideCompatibilityPreview = () => {
        setIsCompatibilityPreviewVisible(false);
    };

    const handleCancelCompatibilityPreview = () => {
        handleHideCompatibilityPreview();
        clearCompatibilityPlan();
    };

    /** Bring the affected shelf into view and highlight the bottles involved. */
    const handleFocusCompatibilityIssue = (itemIds: string[]) => {
        const targetItem = shelves.flatMap((shelf) => shelf.items).find((item) => itemIds.includes(item.id));
        if (!targetItem) return;

        handleHideCompatibilityPreview();
        // Shelf focus works in VIEW and PLACE; edit mode switches to VIEW to show it.
        if (mode === 'EDIT') setMode('VIEW');
        setIsReagentTrayVisible(false);
        useFridgeStore.getState().revealItems(itemIds, { shelfId: targetItem.shelfId });
    };

    const handleReagentClick = (item: GenericContainerItem) => {
        // 이미 선택된 시약을 다시 클릭하면 선택 취소
        if (draggedTemplate?.name === item.name) {
            setDraggedTemplate(null);
            setIsReagentTrayVisible(true);
            return;
        }
        setDraggedTemplate({
            type: item.type,
            color: item.color,
            width: item.width,
            height: 1,
            depth: 1,
            name: item.name,
            chemicalData: item.chemicalData
        });
        // 병 선택 후 트레이를 접어 시약장 전체가 보이도록 함 (데스크톱·터치 공통)
        setIsReagentTrayVisible(false);
    };

    const handleClearSelectedReagent = () => {
        setDraggedTemplate(null);
        setIsReagentTrayVisible(true);
    };

    const handleConfirmPlacement = async () => {
        // Read the store, not the render closure, so a double Enter cannot place twice.
        const pendingPlacement = useFridgeStore.getState().pendingPlacement;
        if (!pendingPlacement) return;

        const finalName = placementName.trim() || t('msc_fridge_unnamed');
        const memo = placementMemo;
        const placementCasInputMethod = getSuggestedCasInputMethod(
            placementCasSuggestion.isSuggestedCasApplied,
            placementCas.trim() ? 'manual' : 'unknown',
            placementCasSuggestion.appliedSuggestion?.confidence,
        );
        const existingItemIds = new Set(useFridgeStore.getState().shelves.flatMap((shelf) => shelf.items.map((item) => item.id)));
        const placed = placeReagent(pendingPlacement.shelfId, {
            id: '',
            reagentId: 'custom-' + Date.now(),
            name: finalName,
            ...resizedPlacement(pendingPlacement.position, pendingPlacement.width, placementSize),
            depthPosition: pendingPlacement.depthPosition,
            template: pendingPlacement.template,
            isAcidic: false,
            isBasic: false,
            hCodes: [],
            notes: memo,
            capacity: placementCapacity || undefined,
            expiryDate: placementExpiry || undefined,
            manufacturerDateType: placementManufacturerDateType,
            receivedDate: placementReceivedDate || undefined,
            openedDate: placementOpenedDate || undefined,
            brand: placementBrand || undefined,
            productNumber: placementProductNumber || undefined,
            casNo: placementCas || undefined,
            remaining_percent: placementRemainingPercent,
        });
        if (!placed) { showToast(t('msc_fridge_no_space_overlap'), 'error'); return; }
        const newlyPlacedItemId = useFridgeStore.getState().shelves
            .flatMap((shelf) => shelf.items)
            .find((item) => !existingItemIds.has(item.id))?.id || null;

        // Reset states. The tray stays collapsed so the highlighted bottle is in view.
        setPendingPlacement(null);
        setPlacementName('');
        setPlacementMemo('');
        setPlacementSize(1.0);
        setPlacementCapacity('');
        setPlacementExpiry('');
        setPlacementManufacturerDateType('unlabeled');
        setPlacementReceivedDate('');
        setPlacementOpenedDate('');
        setPlacementBrand('');
        setPlacementProductNumber('');
        setPlacementCas('');
        setPlacementRemainingPercent(100);
        setIsReagentTrayVisible(false);

        // 자동저장 + 활동 로그 (병렬)
        const currentCabinetId = useFridgeStore.getState().cabinetId;
        const saved = await autoSave();
        if (!saved) return;
        if (newlyPlacedItemId) {
            await analyticsService.trackCommerceIntentEvent({
                eventType: 'cabinet_item_placed',
                sourceScreen: 'fridge_view',
                storageType: 'cabinet',
                sourceItemType: 'cabinet_item',
                sourceItemId: newlyPlacedItemId,
                brandName: placementBrand || undefined,
                productNumber: placementProductNumber || undefined,
                quantity: 1,
                capacityText: placementCapacity || undefined,
                casNumber: placementCas || undefined,
                casInputMethod: placementCasInputMethod,
                metadata: {
                    placement_mode: 'manual',
                    shelf_id: pendingPlacement.shelfId,
                },
            });
        }
        if (currentCabinetId) {
            cabinetService.logActivity(currentCabinetId, 'add', finalName, undefined, memo || undefined)
                .catch(err => console.error('Failed to log add activity:', err));
            if (newlyPlacedItemId) {
                await analyticsService.trackStorageWarningIgnoredForItem({
                    cabinetId: currentCabinetId,
                    shelves: useFridgeStore.getState().shelves,
                    relatedItemId: newlyPlacedItemId,
                    sourceScreen: 'fridge_view',
                    triggerSource: 'manual_place',
                });
            }
        }
    };

    const handleCancelPlacement = () => {
        setPendingPlacement(null);
        setPlacementName('');
        setPlacementMemo('');
        setPlacementSize(1.0);
        setPlacementCapacity('');
        setPlacementExpiry('');
        setPlacementManufacturerDateType('unlabeled');
        setPlacementReceivedDate('');
        setPlacementOpenedDate('');
        setPlacementBrand('');
        setPlacementProductNumber('');
        setPlacementCas('');
        setPlacementRemainingPercent(100);
        setIsReagentTrayVisible(true);
    };

    const handlePlacementKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        // Enter in a single-line field confirms; never while an IME (Korean) is composing.
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        const target = event.target;
        if (!(target instanceof HTMLInputElement) || ['button', 'checkbox', 'radio', 'submit'].includes(target.type)) return;
        event.preventDefault();
        if (placementName.trim()) void handleConfirmPlacement();
    };

    // ====== Scan Queue Flow ======
    const updateScanQueueItem = React.useCallback((id: string, updates: Partial<CameraCaptureQueueItem>) => {
        setScanQueueItems((prev) => prev.map((item) => (
            item.id === id ? { ...item, ...updates } : item
        )));
    }, []);

    const resetScanReviewForm = React.useCallback(() => {
        setScanName('');
        setScanCas('');
        setScanContainerType(null);
        setScanSize(1.0);
        setScanCapacity('');
        setScanExpiry('');
        setScanManufacturerDateType('unlabeled');
        setScanReceivedDate('');
        setScanOpenedDate('');
        setScanMemo('');
        setScanBrand('');
        setScanProductNumber('');
        setScanRemainingPercent(100);
    }, []);

    const openScanReview = React.useCallback((review: PendingScanReview) => {
        const { scan } = review;
        const containerType = scan.suggestedContainerType;
        setScanResult(scan);
        setScanName(scan.name || '');
        setScanCas(scan.casNumber || '');
        setScanContainerType(
            isAutoScanType(containerType)
                ? containerType
                : null
        );
        setScanSize(1.0);
        setScanCapacity(scan.capacity || '');
        setScanExpiry(scan.expiryDate || '');
        setScanManufacturerDateType(scan.manufacturerDateType || 'unlabeled');
        setScanReceivedDate('');
        setScanOpenedDate('');
        setScanMemo('');
        setScanBrand(scan.brand || '');
        setScanProductNumber(scan.productNumber || '');
        setScanRemainingPercent(100);
        setIsScanning(false);
        setIsCameraOpen(false);
        setScanDialogOpen(true);
    }, []);

    const openNextScanReview = React.useCallback(() => {
        if (activeScanReviewRef.current) return;
        const next = pendingScanReviewsRef.current.shift();
        if (!next) {
            setScanDialogOpen(false);
            return;
        }

        activeScanReviewRef.current = next;
        openScanReview(next);
    }, [openScanReview]);

    const enqueueScanReview = React.useCallback((scan: ReagentScanResult, queueItemId: string) => {
        pendingScanReviewsRef.current.push({ scan, queueItemId });
        updateScanQueueItem(queueItemId, {
            status: 'processing',
            label: t('scan_review_required', '확인 필요'),
        });
        setIsCameraOpen(false);
        openNextScanReview();
    }, [openNextScanReview, t, updateScanQueueItem]);

    const completeActiveScanReview = React.useCallback(() => {
        activeScanReviewRef.current = null;
        setScanResult(null);
        setIsScanning(false);
        resetScanReviewForm();
        setScanDialogOpen(false);
        openNextScanReview();
    }, [openNextScanReview, resetScanReviewForm]);

    const autoPlaceScannedReagent = React.useCallback(async (
        scan: ReagentScanResult,
        queueItemId: string,
        options?: {
            size?: number;
            notes?: string;
            remainingPercent?: number;
            manufacturerDateType?: ManufacturerDateType;
            receivedDate?: string;
            openedDate?: string;
            confirmedType?: ReagentTemplateType;
            placementMode?: 'scan_auto_place' | 'scan_review_confirmed';
        }
    ) => {
        const manual = options?.placementMode === 'scan_review_confirmed';
        const containerType = manual ? options.confirmedType : scan.suggestedContainerType;
        if (!isReagentType(containerType) || (!manual && !isAutoScanType(containerType))) {
            throw new Error(t('scan_review_required', '용기 종류를 확인해 주세요.'));
        }

        const finalName = scan.name.trim();
        if (!finalName) {
            throw new Error(t('scan_review_required', '시약 이름을 확인해 주세요.'));
        }

        const itemData: Omit<ReagentPlacement, 'shelfId' | 'position' | 'depthPosition'> = {
            id: '',
            reagentId: 'scan-' + Date.now(),
            name: finalName,
            width: CONTAINER_BASE_WIDTHS[containerType] * (options?.size || 1),
            template: containerType,
            isAcidic: false,
            isBasic: false,
            hCodes: [],
            notes: options?.notes || undefined,
            casNo: scan.casNumber || undefined,
            expiryDate: scan.expiryDate || undefined,
            manufacturerDateType: options?.manufacturerDateType || scan.manufacturerDateType || 'unlabeled',
            receivedDate: options?.receivedDate,
            openedDate: options?.openedDate,
            capacity: scan.capacity || undefined,
            brand: scan.brand || undefined,
            productNumber: scan.productNumber || undefined,
            remaining_percent: options?.remainingPercent ?? 100,
        };

        let resolvedItemData = itemData;
        if (options?.placementMode !== 'scan_review_confirmed') {
            const storageResolution = await resolveAutoPlacementStorageData(itemData);
            if (!storageResolution.allowed) {
                enqueueScanReview({
                    ...scan,
                    reviewRequired: true,
                    reviewReasons: [
                        ...(scan.reviewReasons || []),
                        `storage_${storageResolution.reason || 'review_required'}`,
                    ],
                }, queueItemId);
                return;
            }
            resolvedItemData = storageResolution.item;
        }

        const result = autoPlaceReagent(resolvedItemData);

        if (!result) {
            throw new Error(t('reagent_no_space'));
        } else {
            // 자동저장 + 스캔 등록 로그 (병렬)
            const saved = await autoSave();
            if (!saved) {
                throw new Error(t('cabinet_save_failed_retry'));
            }
            // The placement toast ("name → level" with undo) already reports this result.
            updateScanQueueItem(queueItemId, { status: 'success', label: finalName });
            void analyticsService.trackCommerceIntentEvent({
                eventType: 'cabinet_item_scanned',
                sourceScreen: 'fridge_view',
                storageType: 'cabinet',
                sourceItemType: 'cabinet_item',
                sourceItemId: result.itemId,
                brandName: scan.brand || undefined,
                productNumber: scan.productNumber || undefined,
                quantity: 1,
                capacityText: scan.capacity || undefined,
                casNumber: scan.casNumber || undefined,
                casInputMethod: scan.casNumber ? 'scan' : 'unknown',
                metadata: {
                    placement_mode: options?.placementMode || 'scan_auto_place',
                },
            });
            const currentCabinetId = useFridgeStore.getState().cabinetId;
            if (currentCabinetId) {
                const memo = [
                    scan.casNumber && `CAS: ${scan.casNumber}`,
                    scan.capacity && `Capacity: ${scan.capacity}`,
                    options?.notes,
                ].filter(Boolean).join(', ');
                cabinetService.logActivity(currentCabinetId, 'add', finalName, undefined, memo || undefined)
                    .catch(err => console.error('Failed to log scan-add activity:', err));
                void analyticsService.trackStorageWarningIgnoredForItem({
                    cabinetId: currentCabinetId,
                    shelves: useFridgeStore.getState().shelves,
                    relatedItemId: result.itemId,
                    sourceScreen: 'fridge_view',
                    triggerSource: 'scan_auto_place',
                });
            }
        }

    }, [autoPlaceReagent, autoSave, enqueueScanReview, t, updateScanQueueItem]);

    const processScanTask = React.useCallback(async (task: { id: string; imageSrc: string }) => {
        try {
            const scan = await scanReagentLabel(task.imageSrc);
            if (!scan.success) {
                throw new Error(scan.error || t('inventory_scan_error_default'));
            }

            if (!canAutoPlaceReagentScan(scan)) {
                enqueueScanReview(scan, task.id);
                return;
            }

            const placementJob = scanPlacementQueueRef.current.then(() => autoPlaceScannedReagent(scan, task.id));
            scanPlacementQueueRef.current = placementJob.catch(() => undefined);
            await placementJob;
        } catch (error) {
            console.error('Queued cabinet scan failed:', error);
            const message = error instanceof Error ? error.message : t('inventory_scan_error_default');
            updateScanQueueItem(task.id, { status: 'error', label: t('scan_failed') });
            showToast(message, 'error');
        }
    }, [autoPlaceScannedReagent, enqueueScanReview, showToast, t, updateScanQueueItem]);

    const runNextScanTasks = React.useCallback(() => {
        const MAX_PARALLEL_SCANS = 3;
        while (scanActiveCountRef.current < MAX_PARALLEL_SCANS && scanPendingTasksRef.current.length > 0) {
            const task = scanPendingTasksRef.current.shift();
            if (!task) return;
            scanActiveCountRef.current += 1;
            void processScanTask(task).finally(() => {
                scanActiveCountRef.current -= 1;
                runNextScanTasks();
            });
        }
    }, [processScanTask]);

    const handleScanCapture = React.useCallback((imageSrc: string) => {
        const id = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setScanQueueItems((prev) => [...prev, { id, imageSrc, status: 'processing' }]);
        scanPendingTasksRef.current.push({ id, imageSrc });
        runNextScanTasks();
    }, [runNextScanTasks]);

    const handleScanCancel = React.useCallback(() => {
        const activeReview = activeScanReviewRef.current;
        if (activeReview) {
            updateScanQueueItem(activeReview.queueItemId, {
                status: 'error',
                label: t('scan_review_cancelled', '확인 취소'),
            });
        }
        activeScanReviewRef.current = null;
        setScanDialogOpen(false);
        setScanResult(null);
        setIsScanning(false);
        resetScanReviewForm();
        openNextScanReview();
    }, [openNextScanReview, resetScanReviewForm, t, updateScanQueueItem]);

    const handleScanAutoPlace = React.useCallback(async () => {
        const activeReview = activeScanReviewRef.current;
        if (!activeReview || !scanResult || !scanName.trim() || !scanContainerType) return;
        if (scanExpiry && scanManufacturerDateType === 'unlabeled') {
            showToast(t('scan_manufacturer_date_type_required'), 'error');
            return;
        }

        const confirmedScan: ReagentScanResult = {
            ...scanResult,
            name: scanName.trim(),
            casNumber: scanCas.trim() || undefined,
            capacity: scanCapacity.trim() || undefined,
            expiryDate: scanExpiry || undefined,
            manufacturerDateType: scanManufacturerDateType,
            brand: scanBrand.trim() || undefined,
            productNumber: scanProductNumber.trim() || undefined,
            reviewRequired: false,
            reviewReasons: [],
            success: true,
        };

        setIsScanning(true);
        try {
            const placementJob = scanPlacementQueueRef.current.then(() => autoPlaceScannedReagent(
                confirmedScan,
                activeReview.queueItemId,
                {
                    size: scanSize,
                    notes: scanMemo.trim() || undefined,
                    remainingPercent: scanRemainingPercent,
                    manufacturerDateType: scanManufacturerDateType,
                    receivedDate: scanReceivedDate || undefined,
                    openedDate: scanOpenedDate || undefined,
                    placementMode: 'scan_review_confirmed',
                    confirmedType: scanContainerType,
                }
            ));
            scanPlacementQueueRef.current = placementJob.catch(() => undefined);
            await placementJob;
            completeActiveScanReview();
        } catch (error) {
            console.error('Reviewed cabinet scan placement failed:', error);
            const message = error instanceof Error ? error.message : t('inventory_scan_error_default');
            updateScanQueueItem(activeReview.queueItemId, {
                status: 'error',
                label: t('scan_failed'),
            });
            showToast(message, 'error');
            setIsScanning(false);
        }
    }, [
        autoPlaceScannedReagent,
        completeActiveScanReview,
        showToast,
        scanBrand,
        scanCapacity,
        scanCas,
        scanContainerType,
        scanExpiry,
        scanManufacturerDateType,
        scanReceivedDate,
        scanOpenedDate,
        scanMemo,
        scanName,
        scanProductNumber,
        scanRemainingPercent,
        scanResult,
        scanSize,
        t,
        updateScanQueueItem,
    ]);

    const genericContainers: GenericContainerItem[] = REAGENT_MODELS.map(({ type, labelKey, color, width }) => {
        const name = t(labelKey);
        return { name, type, color, width, chemicalData: { name } };
    });

    // The edit panel and reagent tray sit near the bottom of the viewport. Their height is
    // published as a CSS variable so the camera dock can stack above them on wide screens.
    useLayoutEffect(() => {
        const pane = primaryPaneRef.current;
        const overlay = bottomOverlayRef.current;
        if (!pane || !overlay) return;
        const publish = () => pane.style.setProperty('--cabinet-bottom-overlay', `${overlay.offsetHeight}px`);
        publish();
        const observer = new ResizeObserver(publish);
        observer.observe(overlay);
        return () => {
            observer.disconnect();
            pane.style.removeProperty('--cabinet-bottom-overlay');
        };
    }, [mode]);

    return (
        <div className="w-full h-full relative flex flex-col bg-gray-50 overflow-clip dark:bg-slate-950">
            {/* Header Toolbar */}
            <div style={{ width: layout.columns ? layout.regions[0]?.width : undefined }} className="flex justify-between items-center px-4 py-1.5 sm:py-3 bg-white shadow-sm z-30 relative shrink-0 dark:border-b dark:border-slate-800 dark:bg-slate-950">
                <div className="flex min-w-0 items-center gap-3">
                    {onBack && (
                        <button
                            type="button"
                            onClick={onBack}
                            aria-label={t('cabinet_back_to_list')}
                            title={t('cabinet_back_to_list')}
                            className="p-2 -ml-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-full transition-colors dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                        >
                            <ArrowLeft className="w-5 h-5" />
                        </button>
                    )}
                    <h2 className="min-w-0 truncate text-lg font-semibold text-slate-800 dark:text-slate-100">
                        {isLoadingCabinet ? (
                            <span className="flex items-center gap-2">
                                <Loader2 className="w-4 h-4 animate-spin" /> {t('cabinet_loading')}
                            </span>
                        ) : cabinetName || t('cabinet_manage')}
                    </h2>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    {/* View mode cannot change the layout, so undo/redo show there only when there is history to act on. */}
                    {showLayoutHistory && (
                        <>
                            <button
                                type="button"
                                onClick={() => void handleUndoLayout()}
                                disabled={!canUndoLayout}
                                title={t('cabinet_undo_layout')}
                                aria-label={t('cabinet_undo_layout')}
                                className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                                <Undo2 className="h-4 w-4" />
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleRedoLayout()}
                                disabled={!canRedoLayout}
                                title={t('cabinet_redo_layout')}
                                aria-label={t('cabinet_redo_layout')}
                                className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                                <Redo2 className="h-4 w-4" />
                            </button>
                        </>
                    )}

                    {saveStatus === 'saving' ? (
                        <span className="flex items-center gap-1.5 text-sm text-slate-400">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span className="hidden sm:inline">{t('cabinet_saving')}</span>
                        </span>
                    ) : saveStatus === 'saved' ? (
                        <span className="flex items-center gap-1.5 text-sm text-emerald-600 font-medium animate-in fade-in duration-200">
                            <CheckCircle2 className="w-4 h-4" />
                            <span className="hidden sm:inline">{t('cabinet_saved')}</span>
                        </span>
                    ) : saveStatus === 'error' ? (
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={isSaving || isLoadingCabinet}
                            title={t('cabinet_save_retry')}
                            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                            <ShieldAlert className="h-4 w-4" />
                            <span className="hidden sm:inline">{t('cabinet_save_retry')}</span>
                        </button>
                    ) : mode !== 'VIEW' ? (
                        // 변경은 자동 저장되므로, 수동 저장은 편집·배치 모드에서만 둔다. 오류 시 재시도 버튼은 모드와 무관하게 위에서 보인다.
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={isSaving || isLoadingCabinet}
                            title={t('cabinet_save_manual')}
                            aria-label={t('cabinet_save_manual')}
                            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-40 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                        >
                            <Save className="w-4 h-4" />
                        </button>
                    ) : null}
                    {(showLayoutHistory || saveStatus !== 'idle' || mode !== 'VIEW') && (
                        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
                    )}
                    <CabinetTrash />
                </div>
            </div>

            {/* Main 3D Viewport */}
            <AdaptivePaneLayout layout={layout} activePane={selectedReagentId ? 'detail' : 'primary'} onBack={() => setSelectedReagentId(null)} className="fridge-panes relative flex min-h-0 w-full flex-1 flex-col bg-slate-100 dark:bg-slate-950">
                <div ref={primaryPaneRef} data-pane="primary" className="relative min-h-0 flex-1 overflow-hidden">
                {isLoadingCabinet && (
                    <div className="absolute inset-0 flex items-center justify-center bg-white/50 z-20 dark:bg-slate-950/50">
                        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
                    </div>
                )}
                <Suspense fallback={<SceneLoadingFallback />}>
                    <FridgeScene compatMarks={storageCompatMarks}>
                        <SegmentedControl
                            semantics="radio"
                            appearance="floating"
                            size="sm"
                            onboardingTarget="cabinet-mode-switcher"
                            ariaLabel={t('cabinet_mode_label')}
                            value={mode}
                            onChange={setMode}
                            options={[
                                { value: 'VIEW', label: t('cabinet_mode_view'), icon: <Layers size={14} /> },
                                { value: 'EDIT', label: t('cabinet_mode_edit'), icon: <PencilRuler size={14} /> },
                                { value: 'PLACE', label: t('cabinet_mode_place'), icon: <Plus size={14} />, tone: 'success' },
                            ]}
                        />
                    </FridgeScene>
                </Suspense>

                {showOnboardingGuide && (
                    <div className="pointer-events-none absolute inset-x-0 top-32 z-20 flex justify-center px-4">
                        <div className="pointer-events-auto w-full max-w-md">
                            <OnboardingGuideCard
                                icon={<Box className="h-5 w-5" />}
                                title={t('onboarding_cabinet_detail_title')}
                                description={t('onboarding_cabinet_detail_desc')}
                                points={[
                                    t('onboarding_cabinet_detail_point_1'),
                                    t('onboarding_cabinet_detail_point_2'),
                                    t('onboarding_cabinet_detail_point_3'),
                                ]}
                                onDismiss={() => markGuideSeen('cabinetDetail')}
                            />
                        </div>
                    </div>
                )}

                {compatibilityPlanPreview && !isCompatibilityPreviewVisible && (
                    <div className="pointer-events-none absolute inset-x-0 top-32 z-20 flex justify-center px-4">
                        <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white/95 shadow-lg backdrop-blur">
                            <div className="flex items-center gap-3 px-4 py-3">
                                <button
                                    type="button"
                                    onClick={() => setIsCompatibilityPreviewVisible(true)}
                                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                                >
                                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
                                        compatibilityPlanPreview.canApply
                                            ? 'bg-emerald-100 text-emerald-700'
                                            : 'bg-amber-100 text-amber-700'
                                    }`}>
                                        <CheckCircle2 className="h-5 w-5" />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-semibold text-slate-800">
                                            {t('cabinet_auto_place_collapsed_title')}
                                        </p>
                                        {(() => {
                                            // Only counts that need attention; zeros are noise.
                                            const counts = [
                                                { key: 'cabinet_auto_place_moved', value: compatibilityPlanPreview.movedItemCount },
                                                { key: 'cabinet_auto_place_after', value: compatibilityPlanPreview.afterWarningCount },
                                                { key: 'cabinet_auto_place_review_items', value: compatibilityPlanPreview.reviewItems.length },
                                                { key: 'cabinet_auto_place_unplaced_items', value: compatibilityPlanPreview.unplacedItems.length },
                                            ].filter(count => count.value > 0);
                                            if (counts.length === 0) return null;
                                            return (
                                                <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-slate-500">
                                                    {counts.map(count => (
                                                        <span key={count.key}>{t(count.key)}: {count.value}</span>
                                                    ))}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </button>
                                <button
                                    type="button"
                                    onClick={handleCancelCompatibilityPreview}
                                    className="rounded-xl border border-slate-200 p-2 text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-700"
                                    aria-label={t('cabinet_auto_place_close')}
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {mode === 'PLACE' && draggedTemplate && !pendingPlacement && (
                    <div className="pointer-events-none absolute inset-x-0 top-32 z-20 flex justify-center px-4">
                        <div className="pointer-events-auto flex w-full max-w-sm items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
                            <div className="min-w-0">
                                <p className="text-xs font-medium text-emerald-700">
                                    {isCoarsePointer ? t('cabinet_place_instruction_touch') : t('cabinet_place_instruction_desktop')}
                                </p>
                                <p className="truncate text-sm font-semibold text-slate-800">
                                    {t('cabinet_place_selected_reagent', { name: draggedTemplate.name ?? t('cabinet_reagent_tray_title') })}
                                </p>
                            </div>
                            <button
                                onClick={handleClearSelectedReagent}
                                className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
                            >
                                {t('cabinet_place_clear_selection')}
                            </button>
                        </div>
                    </div>
                )}

                {/* Storage Compatibility Warning Banner */}
                <StorageCompatBanner
                    reopenToken={storageCompatBannerReopenToken}
                    warningMap={storageCompatWarningMap}
                    reviewMap={storageCompatReviewMap}
                    containmentMap={storageContainmentMap}
                    onFocusIssue={handleFocusCompatibilityIssue}
                    onAutoArrange={() => void handleBuildCompatibilityPreview()}
                    isAutoArrangeBusy={isBuildingCompatibilityPlan || isApplyingCompatibilityPlan}
                />
                <CabinetAutoLayoutPreviewModal
                    preview={isCompatibilityPreviewVisible ? compatibilityPlanPreview : null}
                    isApplying={isApplyingCompatibilityPlan}
                    onApply={handleApplyCompatibilityPreview}
                    onCancel={handleCancelCompatibilityPreview}
                    onFocusIssue={(itemId) => handleFocusCompatibilityIssue([itemId])}
                />

                {/* Edit Mode Overlay */}

                {mode === 'EDIT' && (
                    <div ref={bottomOverlayRef} className="absolute inset-x-0 bottom-24 flex flex-col items-center gap-2 pointer-events-none z-20 wide:bottom-3">
                        {isEditPanelVisible ? (
                            <div className="relative bg-white/95 backdrop-blur pointer-events-auto px-3 pb-3 pt-2 rounded-xl shadow-lg border border-slate-200 flex flex-col gap-3 max-w-md w-[calc(100%-1rem)] max-h-[min(50dvh,max(8rem,100dvh-20rem))] overflow-y-auto dark:bg-slate-900/95 dark:border-slate-700">
                                {/* 접기 버튼 - 우측 상단 */}
                                <button
                                    onClick={() => setIsEditPanelVisible(false)}
                                    className="absolute top-2 right-2 p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                                    title={t('cabinet_edit_panel_hide')}
                                >
                                    <ChevronDown size={18} />
                                </button>
                                <div className="flex flex-col gap-3 mt-6">
                                    {shelves.length > 1 && (!cabinetId || shelves.some(s => s.heightWeight != null)) && (
                                        <ShelfHeightControl
                                            disabled={isLayoutHistoryBusy || isApplyingCompatibilityPlan}
                                            onResult={changed => {
                                                if (changed) void autoSave();
                                                else showToast(t('cabinet_shelf_height_blocked'), 'error');
                                            }}
                                        />
                                    )}
                                    {/* 버튼 행 - 같은 폭의 4칸. 영어처럼 긴 이름은 칸 안에서 두 줄로 접힌다. */}
                                    <div className="grid w-full grid-cols-4 items-start gap-x-1 px-1">
                                        <button
                                            onClick={() => { const before = useFridgeStore.getState().shelves.length; addShelf(); if (useFridgeStore.getState().shelves.length === before) showToast(t('msc_fridge_shelf_no_height'), 'error'); else void autoSave(); }}
                                            className="flex min-w-0 flex-col items-center gap-1.5 text-gray-600 hover:text-blue-600 transition-colors group"
                                        >
                                            <div className="w-10 h-10 shrink-0 bg-gray-100 rounded-full flex items-center justify-center border group-hover:border-blue-500 group-hover:bg-blue-50 transition-all">
                                                <Plus size={20} />
                                            </div>
                                            <span className="text-center text-3xs leading-tight font-medium [word-break:keep-all] sm:text-xs">{t('cabinet_add_shelf')}</span>
                                        </button>
                                        <button
                                            onClick={handleRemoveLastShelf}
                                            disabled={shelves.length <= 1}
                                            className="flex min-w-0 flex-col items-center gap-1.5 text-gray-600 hover:text-red-600 transition-colors group disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-gray-600"
                                        >
                                            <div className="w-10 h-10 shrink-0 bg-gray-100 rounded-full flex items-center justify-center border group-hover:border-red-500 group-hover:bg-red-50 transition-all group-disabled:hover:border-gray-300 group-disabled:hover:bg-gray-100">
                                                <Minus size={20} />
                                            </div>
                                            <span className="text-center text-3xs leading-tight font-medium [word-break:keep-all] sm:text-xs">{t('cabinet_remove_shelf')}</span>
                                        </button>
                                        <button
                                            onClick={() => { if (verticalPanelPos >= 1 && verticalPanelPos <= 99) { addVerticalPanel(verticalPanelPos); autoSave(); } }}
                                            disabled={shelves.length === 0}
                                            className="flex min-w-0 flex-col items-center gap-1.5 text-gray-600 hover:text-indigo-600 transition-colors group disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-gray-600"
                                        >
                                            <div className="w-10 h-10 shrink-0 bg-gray-100 rounded-full flex items-center justify-center border group-hover:border-indigo-500 group-hover:bg-indigo-50 transition-all group-disabled:hover:border-gray-300 group-disabled:hover:bg-gray-100">
                                                <SplitSquareVertical size={20} className="rotate-90" />
                                            </div>
                                            <span className="text-center text-3xs leading-tight font-medium [word-break:keep-all] sm:text-xs">{t('cabinet_add_vertical_panel')}</span>
                                        </button>
                                        <button
                                            onClick={() => { removeVerticalPanel(); autoSave(); }}
                                            disabled={shelves.every(s => s.dividers.length === 0)}
                                            className="flex min-w-0 flex-col items-center gap-1.5 text-gray-600 hover:text-orange-600 transition-colors group disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-gray-600"
                                        >
                                            <div className="w-10 h-10 shrink-0 bg-gray-100 rounded-full flex items-center justify-center border group-hover:border-orange-500 group-hover:bg-orange-50 transition-all group-disabled:hover:border-gray-300 group-disabled:hover:bg-gray-100">
                                                <SplitSquareVertical size={20} className="rotate-90" />
                                            </div>
                                            <span className="text-center text-3xs leading-tight font-medium [word-break:keep-all] sm:text-xs">{t('cabinet_remove_vertical_panel')}</span>
                                        </button>
                                    </div>

                                    <div className="flex items-center justify-center gap-2 pt-2 border-t border-gray-100 w-full flex-wrap">
                                        <button
                                            onClick={() => void handleBuildCompatibilityPreview()}
                                            disabled={shelves.every(s => s.items.length === 0) || isBuildingCompatibilityPlan || isApplyingCompatibilityPlan}
                                            className="px-2.5 py-1 text-xs font-medium text-gray-600 bg-gray-50 border border-gray-200 rounded-lg hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200 transition-colors flex items-center gap-1"
                                        >
                                            {isBuildingCompatibilityPlan ? <Loader2 size={12} className="animate-spin" /> : <Layers size={12} />}
                                            {isBuildingCompatibilityPlan ? t('cabinet_auto_place_loading') : t('cabinet_auto_place_button')}
                                        </button>
                                        <div className="flex items-center gap-1.5 px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg">
                                            <span className="text-3xs sm:text-xs text-gray-500 font-medium whitespace-nowrap">{t('cabinet_vertical_panel')}</span>
                                            <div className="flex items-center gap-0.5 bg-white border border-gray-200 px-1.5 py-0.5 rounded">
                                                <NumberInput
                                                    min={1}
                                                    max={99}
                                                    value={verticalPanelPos}
                                                    onChange={(v) => setVerticalPanelPos(v)}
                                                    className="w-8 text-xs text-center border-none focus:ring-0 p-0"
                                                />
                                                <span className="text-3xs text-gray-400">%</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* 가로/세로/폭 크기 입력 - 한 줄 */}
                                <div className="flex flex-col gap-2 pt-2 border-t border-gray-200">
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="whitespace-nowrap text-xs font-medium text-gray-600">{t('cabinet_width')}</span>
                                            <NumberInput
                                                min={4}
                                                max={20}
                                                value={cabinetWidth}
                                                onChange={(v) => setCabinetDimensions(v, undefined)}
                                                className="w-14 px-1.5 py-1 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-300 focus:border-blue-400"
                                            />
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="whitespace-nowrap text-xs font-medium text-gray-600">{t('cabinet_height')}</span>
                                            <NumberInput
                                                min={2}
                                                max={15}
                                                value={cabinetHeight}
                                                onChange={(v) => setCabinetDimensions(undefined, v)}
                                                className="w-14 px-1.5 py-1 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-300 focus:border-blue-400"
                                            />
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <span className="whitespace-nowrap text-xs font-medium text-gray-600">{t('cabinet_depth')}</span>
                                            <NumberInput
                                                min={1}
                                                max={4}
                                                value={cabinetDepth}
                                                onChange={(v) => setCabinetDepth(v)}
                                                className="w-14 px-1.5 py-1 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-300 focus:border-blue-400"
                                            />
                                        </div>
                                    </div>
                                    <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={cabinetAspectRatio != null}
                                            onChange={(e) => {
                                                const checked = e.target.checked;
                                                setCabinetAspectRatio(checked ? cabinetWidth / cabinetHeight : null);
                                            }}
                                            className="rounded border-gray-300 text-blue-600 focus:ring-blue-400"
                                        />
                                        <Ratio size={14} className="text-gray-400" />
                                        {t('cabinet_ratio_lock')}
                                    </label>
                                </div>
                            </div>
                        ) : (
                            <button
                                onClick={() => setIsEditPanelVisible(true)}
                                className="bg-white/90 backdrop-blur pointer-events-auto px-4 py-2 rounded-xl shadow-lg border flex items-center gap-2 text-sm font-medium text-gray-600 hover:text-blue-600 hover:bg-blue-50/50 transition-colors"
                                title={t('cabinet_edit_panel_show')}
                            >
                                <ChevronUp size={18} />
                                {t('cabinet_edit_panel_show')}
                            </button>
                        )}
                    </div>
                )}

                {/* On wide screens the camera dock stacks above this tray instead. */}
                {mode === 'PLACE' && (
                    <div ref={bottomOverlayRef} className="absolute inset-x-0 bottom-24 flex flex-col items-center gap-2 pointer-events-none z-20 wide:bottom-3">
                        {isReagentTrayVisible ? (
                            <div className="relative bg-white/90 backdrop-blur pointer-events-auto p-4 rounded-xl shadow-lg border flex flex-col gap-2 max-w-full w-full mx-4 z-20">
                                <button
                                    type="button"
                                    onClick={() => setIsReagentTrayVisible(false)}
                                    className="absolute top-1.5 right-1.5 p-2 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                                    title={t('cabinet_reagent_tray_hide')}
                                    aria-label={t('cabinet_reagent_tray_hide')}
                                >
                                    <ChevronDown size={18} />
                                </button>
                                <div className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center gap-2 px-1 pr-8 w-full">
                                    <h3 className="text-sm font-semibold text-gray-700 whitespace-nowrap shrink-0">{t('cabinet_reagent_tray_title')}</h3>
                                    <div className="flex flex-1 flex-wrap items-center gap-2 w-full">
                                        <button
                                            type="button"
                                            onClick={() => void handleBuildCompatibilityPreview()}
                                            disabled={shelves.every(s => s.items.length === 0) || isBuildingCompatibilityPlan || isApplyingCompatibilityPlan}
                                            className="h-10 px-3 text-xs font-semibold text-gray-700 bg-gray-50 border border-gray-200 rounded-lg hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200 transition-colors flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            {isBuildingCompatibilityPlan ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
                                            {isBuildingCompatibilityPlan ? t('cabinet_auto_place_loading') : t('cabinet_auto_place_button')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleOpenStorageCompatBanner}
                                            disabled={storageCompatIssueCount === 0}
                                            className="h-10 px-3 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 hover:text-amber-800 hover:border-amber-300 transition-colors flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-amber-50 disabled:hover:text-amber-700 disabled:hover:border-amber-200"
                                        >
                                            <ShieldAlert size={14} />
                                            {t('btn_check_storage_compat')}
                                        </button>
                                        <div ref={trayMenuRef} className="relative ml-auto shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setIsTrayMenuOpen(current => !current)}
                                                aria-label={t('cabinet_card_actions')}
                                                aria-haspopup="menu"
                                                aria-expanded={isTrayMenuOpen}
                                                className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
                                            >
                                                <MoreVertical size={18} />
                                            </button>
                                            {isTrayMenuOpen && (
                                                <div
                                                    role="menu"
                                                    className="absolute bottom-full right-0 z-40 mb-2 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800"
                                                >
                                                    <button
                                                        type="button"
                                                        role="menuitem"
                                                        onClick={() => {
                                                            setIsTrayMenuOpen(false);
                                                            setIsClearConfirmOpen(true);
                                                        }}
                                                        disabled={shelves.every(s => s.items.length === 0)}
                                                        className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950/30"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                        {t('cabinet_clear_all')}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                                <div className="flex items-center justify-between gap-2 px-1">
                                    <p className="text-xs text-gray-500">{t('cabinet_place_instruction_select')}</p>
                                    <div className="flex shrink-0 gap-1">
                                        <button type="button" aria-label={t('cabinet_previous_models')} onClick={() => scrollTray(-1)}
                                            className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100">
                                            <ChevronLeft size={16} />
                                        </button>
                                        <button type="button" aria-label={t('cabinet_next_models')} onClick={() => scrollTray(1)}
                                            className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100">
                                            <ChevronRight size={16} />
                                        </button>
                                    </div>
                                </div>
                                <div ref={trayRef} className="flex snap-x snap-proximity gap-2 overflow-x-auto px-1 pb-2 pt-1 scrollbar-thin scrollbar-thumb-gray-200">
                                    <button
                                        type="button"
                                        onClick={() => setIsCameraOpen(true)}
                                        className="w-24 h-[104px] snap-start flex flex-col items-center justify-between px-2 py-1.5 bg-gradient-to-b from-emerald-50 to-emerald-100 border-2 border-dashed border-emerald-400 rounded-lg hover:shadow-md hover:border-emerald-500 cursor-pointer transition-all shrink-0 group"
                                    >
                                        <div className="w-10 h-16 rounded-md flex items-center justify-center group-hover:scale-105 transition-transform origin-bottom">
                                            <ScanLine className="w-8 h-8 text-emerald-600" />
                                        </div>
                                        <div className="w-full text-center">
                                            <span className="inline-flex items-center justify-center gap-1 text-xs font-bold leading-tight text-emerald-700">
                                                <Camera className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} aria-hidden="true" />
                                                {t('scan_reagent')}
                                            </span>
                                        </div>
                                    </button>
                                    {genericContainers.map(item => (
                                        <button
                                            key={item.type}
                                            type="button"
                                            aria-pressed={draggedTemplate?.type === item.type}
                                            onClick={() => handleReagentClick(item)}
                                            className={`group flex h-[104px] w-24 shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-lg border bg-white px-1 py-1.5 transition-colors hover:border-blue-300 focus-visible:ring-2 focus-visible:ring-blue-500 ${draggedTemplate?.type === item.type ? 'border-blue-500 ring-2 ring-blue-500' : 'border-slate-200'}`}
                                        >
                                            <ReagentModelPreview type={item.type} width={60} height={60} />
                                            <span className="flex h-7 items-center text-center text-xs font-semibold leading-tight text-gray-800">
                                                {item.name}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <button
                                onClick={() => setIsReagentTrayVisible(true)}
                                className="bg-white/90 backdrop-blur pointer-events-auto px-4 py-2 rounded-xl shadow-lg border flex items-center gap-2 text-sm font-medium text-gray-600 hover:text-blue-600 hover:bg-blue-50/50 transition-colors z-20"
                                title={t('cabinet_reagent_tray_show')}
                            >
                                <ChevronUp size={18} />
                                {t('cabinet_reagent_tray_show')}
                            </button>
                        )}
                    </div>
                )}
                </div>

                <aside data-pane="detail" className="min-h-0 border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 wide:flex wide:flex-col">
                    {selectedReagentId ? (
                        <ReagentEditPanel variant="desktop-aside" onStartWasteBatch={onStartWasteBatch} />
                    ) : (
                        <div className="flex h-full flex-col">
                            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{t('cabinet_edit_title')}</h3>
                                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t('cabinet_place_instruction_select')}</p>
                            </div>
                            <div className="flex flex-1 items-center justify-center p-8 text-center">
                                <div>
                                    <Box className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
                                    <p className="mt-3 text-sm font-semibold text-slate-600 dark:text-slate-300">{t('cabinet_reagent_tray_title')}</p>
                                    <p className="mt-1 text-xs leading-5 text-slate-400 dark:text-slate-500">{t('cabinet_place_instruction_desktop')}</p>
                                </div>
                            </div>
                        </div>
                    )}
                </aside>
            </AdaptivePaneLayout>

            <CustomDialog
                isOpen={isClearConfirmOpen}
                onClose={() => setIsClearConfirmOpen(false)}
                title={t('cabinet_clear_all')}
                description={t('cabinet_clear_all_confirm')}
                type="confirm"
                isDestructive={true}
                onConfirm={handleClearConfirmStep1}
                confirmText={t('cabinet_delete')}
                cancelText={t('btn_cancel')}
            />

            <CustomDialog
                isOpen={isClearSecondConfirmOpen}
                onClose={() => setIsClearSecondConfirmOpen(false)}
                title={t('cabinet_clear_all')}
                description={t('cabinet_clear_all_confirm_second')}
                type="confirm"
                isDestructive={true}
                onConfirm={handleClearCabinet}
                confirmText={t('cabinet_delete')}
                cancelText={t('btn_cancel')}
            />

            {/* Original manual placement dialog */}
            {(pendingPlacement && showModalContent) && (
                <div className="adaptive-overlay fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div
                        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
                        onClick={(e) => {
                            // 모바일: 손 뗀 직후 발생하는 합성 클릭은 무시 (의도치 않은 백드롭 클릭 방지)
                            if (Date.now() - placementModalOpenedAtRef.current < 400) {
                                e.preventDefault();
                                e.stopPropagation();
                                return;
                            }
                            handleCancelPlacement();
                        }}
                    />
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="placement-dialog-title"
                        onKeyDown={handlePlacementKeyDown}
                        className="relative bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden flex flex-col animate-in zoom-in-95 slide-in-from-bottom-4 duration-300 max-h-[90vh]"
                    >
                      <div className="min-h-0 flex-1 overflow-y-auto p-6 pb-4 gap-4 flex flex-col">
                        <h3 id="placement-dialog-title" className="text-xl font-bold text-slate-800">{t('reagent_info_title')}</h3>

                        <div className="flex flex-col gap-1">
                            <label htmlFor="placement-reagent-name" className="text-xs font-semibold text-gray-600">{t('reagent_name_label')}</label>
                            <input
                                id="placement-reagent-name"
                                ref={placementNameInputRef}
                                autoFocus
                                type="text"
                                enterKeyHint="done"
                                value={placementName}
                                onChange={e => {
                                    placementCasSuggestion.markNameInputChanged();
                                    setPlacementName(e.target.value);
                                }}
                                onBlur={placementCasSuggestion.triggerLookupFromBlur}
                                placeholder={t('reagent_name_placeholder')}
                                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                            />
                        </div>

                        {/* CAS 번호 */}
                        <div className="flex flex-col gap-1">
                            <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                <Atom aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                {t('reagent_cas_label')}
                            </label>
                            <input
                                type="text"
                                value={placementCas}
                                onChange={e => setPlacementCas(e.target.value)}
                                onFocus={placementCasSuggestion.triggerLookupFromCasFocus}
                                placeholder={t('inventory_cas_placeholder')}
                                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                            />
                            {placementCasSuggestion.shouldRenderCard && (
                                <CasSuggestionCard
                                    state={
                                        placementCasSuggestion.state === 'checking'
                                            ? 'checking'
                                            : placementCasSuggestion.state === 'suggestion'
                                                ? 'suggestion'
                                                : placementCasSuggestion.state === 'applied'
                                                    ? 'applied'
                                                    : 'unavailable'
                                    }
                                    suggestion={placementCasSuggestion.appliedSuggestion || placementCasSuggestion.suggestion}
                                    inputName={placementName}
                                    onApply={placementCasSuggestion.applySuggestion}
                                    onUndo={placementCasSuggestion.undoAppliedSuggestion}
                                    onDismiss={() => {
                                        void analyticsService.trackCasSuggestionDismissed({
                                            sourceScreen: 'fridge_view',
                                            storageType: 'cabinet',
                                            sourceItemType: 'cabinet_item',
                                            chemicalName: placementName,
                                            casNumber: placementCasSuggestion.suggestion?.casNumber,
                                            metadata: {
                                                trigger: 'manual_place',
                                                confidence: placementCasSuggestion.suggestion?.confidence,
                                                sources: placementCasSuggestion.suggestion?.sources,
                                            },
                                        });
                                        placementCasSuggestion.dismissSuggestion();
                                    }}
                                />
                            )}
                        </div>

                        {/* 크기 */}
                        <div className="flex flex-col gap-1">
                            <label className="text-xs font-semibold text-gray-600">{t('reagent_size_label')}</label>
                            <div className="flex gap-2">
                                {[
                                    { label: t('reagent_size_small'), value: 0.8 },
                                    { label: t('reagent_size_medium'), value: 1.0 },
                                    { label: t('reagent_size_large'), value: 1.2 }
                                ].map(opt => (
                                    <button
                                        key={opt.value}
                                        onClick={() => setPlacementSize(opt.value)}
                                        className={`flex-1 py-1.5 rounded-lg text-sm font-medium border transition-colors ${placementSize === opt.value
                                            ? 'bg-blue-100 border-blue-500 text-blue-700'
                                            : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                                            }`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* 용량 */}
                        <div className="grid grid-cols-1 gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                    <FlaskConical aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                    {t('reagent_capacity_label')}
                                </label>
                                <input
                                    type="text"
                                    value={placementCapacity}
                                    onChange={e => setPlacementCapacity(e.target.value)}
                                    placeholder={t('inventory_capacity_placeholder')}
                                    className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                                />
                            </div>
                        </div>

                        {/* Remaining Amount Input */}
                        <div className="flex flex-col gap-2 mt-1 px-1">
                            <label className="text-sm font-semibold text-slate-700">
                                {t('inventory_remaining_amount', '잔량')}
                            </label>
                            <div className="grid grid-cols-4 gap-2">
                                {[
                                    { stage: 1, value: 5, color: 'bg-red-50 text-red-600 border-red-200', active: 'bg-red-600 text-white border-red-600' },
                                    { stage: 2, value: 30, color: 'bg-orange-50 text-orange-600 border-orange-200', active: 'bg-orange-500 text-white border-orange-500' },
                                    { stage: 3, value: 60, color: 'bg-blue-50 text-blue-600 border-blue-200', active: 'bg-blue-600 text-white border-blue-600' },
                                    { stage: 4, value: 100, color: 'bg-emerald-50 text-emerald-600 border-emerald-200', active: 'bg-emerald-600 text-white border-emerald-600' }
                                ].map((item) => {
                                    const val = placementRemainingPercent;
                                    const isSelected = (
                                        item.stage === 1 ? val <= 10 :
                                        item.stage === 2 ? (val > 10 && val <= 30) :
                                        item.stage === 3 ? (val > 30 && val <= 70) :
                                        val > 70
                                    );

                                    return (
                                        <button
                                            key={item.stage}
                                            type="button"
                                            onClick={() => setPlacementRemainingPercent(item.value)}
                                            className={`flex flex-col items-center justify-center py-2.5 px-0.5 rounded-xl border-2 transition-all duration-200 ${
                                                isSelected ? item.active : `${item.color} opacity-60`
                                            }`}
                                        >
                                            <span className="text-3xs font-bold uppercase mb-0.5">
                                                {t(`inventory_remaining_stage_${item.stage}`)}
                                            </span>
                                            <span className="text-2xs font-bold leading-tight text-center">
                                                {t(`inventory_remaining_stage_${item.stage}_label`)}
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>
                            <p className="text-2xs text-slate-500 ml-1 h-4">
                                {placementRemainingPercent <= 10 && t('inventory_remaining_stage_1_desc')}
                                {placementRemainingPercent > 10 && placementRemainingPercent <= 30 && t('inventory_remaining_stage_2_desc')}
                                {placementRemainingPercent > 30 && placementRemainingPercent <= 70 && t('inventory_remaining_stage_3_desc')}
                                {placementRemainingPercent > 70 && t('inventory_remaining_stage_4_desc')}
                            </p>
                        </div>

                        {/* 상세 정보: 브랜드·제품번호·날짜·메모 (자주 쓰지 않는 항목) */}
                        <div className="flex flex-col gap-3">
                            <button
                                type="button"
                                onClick={() => setIsPlacementDetailsOpen(current => !current)}
                                aria-expanded={isPlacementDetailsOpen}
                                aria-controls="placement-detail-fields"
                                className="flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50"
                            >
                                {t('cabinet_detail_fields')}
                                <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${isPlacementDetailsOpen ? 'rotate-180' : ''}`} />
                            </button>

                            {isPlacementDetailsOpen && (
                                <div id="placement-detail-fields" className="flex flex-col gap-4">
                                    {/* 브랜드 + 제품번호 */}
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="flex flex-col gap-1">
                                            <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                                <Factory aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                                {t('inventory_brand')}
                                            </label>
                                            <input
                                                type="text"
                                                value={placementBrand}
                                                onChange={e => setPlacementBrand(e.target.value)}
                                                placeholder={t('inventory_brand_placeholder')}
                                                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                                <Tag aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                                {t('inventory_product_number')}
                                            </label>
                                            <input
                                                type="text"
                                                value={placementProductNumber}
                                                onChange={e => setPlacementProductNumber(e.target.value)}
                                                placeholder={t('inventory_pn_placeholder')}
                                                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                                            />
                                        </div>
                                    </div>

                                    <ReagentDateFields
                                        value={{
                                            manufacturer_date_type: placementManufacturerDateType,
                                            expiry_date: placementExpiry,
                                            received_date: placementReceivedDate,
                                            opened_date: placementOpenedDate,
                                        }}
                                        onChange={(next) => {
                                            setPlacementManufacturerDateType(next.manufacturer_date_type);
                                            setPlacementExpiry(next.expiry_date);
                                            setPlacementReceivedDate(next.received_date);
                                            setPlacementOpenedDate(next.opened_date);
                                        }}
                                        labelClassName="text-xs font-semibold text-gray-600"
                                        inputClassName="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                                        columnsClassName="grid grid-cols-1 gap-3 sm:grid-cols-3"
                                    />

                                    {/* 메모 */}
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs font-semibold text-gray-600">{t('reagent_memo_label')}</label>
                                        <textarea
                                            value={placementMemo}
                                            onChange={e => setPlacementMemo(e.target.value)}
                                            placeholder={t('reagent_memo_placeholder')}
                                            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none resize-none h-16"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                      </div>

                        {/* 확인 버튼은 긴 폼에서도 항상 보이도록 하단에 고정 */}
                        <div className="flex shrink-0 items-center gap-3 border-t border-slate-100 bg-white px-6 py-3">
                            <button
                                type="button"
                                onClick={handleCancelPlacement}
                                className="h-12 flex-1 rounded-xl text-slate-600 font-medium bg-slate-100 hover:bg-slate-200 transition-colors"
                            >
                                {t('btn_cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleConfirmPlacement()}
                                disabled={!placementName.trim()}
                                className="h-12 flex-1 rounded-xl text-white font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors"
                            >
                                {t('btn_confirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Camera Capture Modal */}
            <CameraCaptureModal
                isOpen={isCameraOpen}
                onClose={() => setIsCameraOpen(false)}
                mode="continuous"
                queueItems={scanQueueItems}
                onQueueCapture={handleScanCapture}
            />

            {/* Scan Result Dialog */}
            {scanDialogOpen && (
                <div className="adaptive-overlay fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div
                        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
                        onClick={() => {
                            if (!isScanning) handleScanCancel();
                        }}
                    />
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="scan-review-dialog-title"
                        className="relative bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden p-6 gap-3 flex flex-col animate-in zoom-in-95 slide-in-from-bottom-4 duration-300 max-h-[90vh] overflow-y-auto"
                    >
                        <h3 id="scan-review-dialog-title" className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <ScanLine className="w-5 h-5 text-emerald-600" />
                            {isScanning ? t('scan_analyzing') : t('scan_result_title')}
                        </h3>

                        {isScanning ? (
                            <div className="flex flex-col items-center gap-4 py-8">
                                <div className="relative">
                                    <Loader2 className="w-12 h-12 text-emerald-500 animate-spin" />
                                    <ScanLine className="w-5 h-5 text-emerald-700 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                                </div>
                                <p className="text-sm text-gray-500 animate-pulse">{t('scan_analyzing')}</p>
                            </div>
                        ) : scanResult && !scanResult.success ? (
                            <div className="flex flex-col items-center gap-4 py-6">
                                <p className="text-sm text-red-600">{t('scan_failed')}: {scanResult.error}</p>
                                <button
                                    onClick={handleScanCancel}
                                    className="px-4 py-2 bg-slate-100 rounded-lg text-sm font-medium hover:bg-slate-200 transition-colors"
                                >
                                    {t('btn_cancel')}
                                </button>
                            </div>
                        ) : (
                            <>
                                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
                                    <p className="font-semibold">
                                        {t('scan_review_required', '스캔 결과를 확인해 주세요')}
                                    </p>
                                    <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                                        {t(
                                            'scan_review_required_description',
                                            '인식 신뢰도가 낮거나 형식을 확인할 항목이 있어 자동 배치하지 않았습니다. 아래 값을 확인한 뒤 배치해 주세요.'
                                        )}
                                    </p>
                                </div>

                                {/* Name */}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-semibold text-gray-600">{t('reagent_name_label')}</label>
                                    <input
                                        autoFocus
                                        type="text"
                                        value={scanName}
                                        onChange={e => {
                                            scanCasSuggestion.markNameInputChanged();
                                            setScanName(e.target.value);
                                        }}
                                        onBlur={scanCasSuggestion.triggerLookupFromBlur}
                                        placeholder={t('reagent_name_placeholder')}
                                        className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none"
                                    />
                                </div>

                                {/* CAS */}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-semibold text-gray-600">{t('reagent_cas_label')}</label>
                                    <input
                                        type="text"
                                        value={scanCas}
                                        onChange={e => setScanCas(e.target.value)}
                                        onFocus={scanCasSuggestion.triggerLookupFromCasFocus}
                                        placeholder={t('inventory_cas_placeholder')}
                                        className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none"
                                    />
                                    {scanCasSuggestion.shouldRenderCard && (
                                        <CasSuggestionCard
                                            state={
                                                scanCasSuggestion.state === 'checking'
                                                    ? 'checking'
                                                    : scanCasSuggestion.state === 'suggestion'
                                                        ? 'suggestion'
                                                        : scanCasSuggestion.state === 'applied'
                                                            ? 'applied'
                                                            : 'unavailable'
                                            }
                                            suggestion={scanCasSuggestion.appliedSuggestion || scanCasSuggestion.suggestion}
                                            inputName={scanName}
                                            onApply={scanCasSuggestion.applySuggestion}
                                            onUndo={scanCasSuggestion.undoAppliedSuggestion}
                                            onDismiss={() => {
                                                void analyticsService.trackCasSuggestionDismissed({
                                                    sourceScreen: 'fridge_view',
                                                    storageType: 'cabinet',
                                                    sourceItemType: 'cabinet_item',
                                                    chemicalName: scanName,
                                                    casNumber: scanCasSuggestion.suggestion?.casNumber,
                                                    metadata: {
                                                        trigger: 'scan_place',
                                                        confidence: scanCasSuggestion.suggestion?.confidence,
                                                        sources: scanCasSuggestion.suggestion?.sources,
                                                    },
                                                });
                                                scanCasSuggestion.dismissSuggestion();
                                            }}
                                        />
                                    )}
                                </div>

                                {/* Brand + Product Number */}
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                                <Factory aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                                {t('inventory_brand')}
                                            </label>
                                        <input
                                            type="text"
                                            value={scanBrand}
                                            onChange={e => setScanBrand(e.target.value)}
                                            placeholder={t('inventory_brand_placeholder')}
                                            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none"
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                                                <Tag aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2.25} />
                                                {t('inventory_product_number')}
                                            </label>
                                        <input
                                            type="text"
                                            value={scanProductNumber}
                                            onChange={e => setScanProductNumber(e.target.value)}
                                            placeholder={t('inventory_pn_placeholder')}
                                            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none font-mono"
                                        />
                                    </div>
                                </div>

                                {/* Container Type */}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-semibold text-gray-600">{t('reagent_container_type_label')}</label>
                                    {!scanContainerType && (
                                        <p className="text-xs font-medium text-amber-700">
                                            {t('scan_container_review_required', '사진에서 용기 종류를 확정하지 못했습니다. 실제 용기를 선택해 주세요.')}
                                        </p>
                                    )}
                                    <div className="grid grid-cols-5 gap-1.5">
                                        {genericContainers.map(opt => {
                                            return (
                                                <button
                                                    key={opt.type}
                                                    type="button"
                                                    aria-pressed={scanContainerType === opt.type}
                                                    onClick={() => setScanContainerType(opt.type)}
                                                    className={`flex flex-col items-center gap-1 px-0.5 py-2 rounded-lg border text-2xs font-medium transition-all ${scanContainerType === opt.type
                                                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-200'
                                                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                                                        }`}
                                                >
                                                    <ReagentModelPreview type={opt.type} width={36} height={44} />
                                                    <span className="text-center leading-tight">{opt.name}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Size */}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-semibold text-gray-600">{t('reagent_size_label')}</label>
                                    <div className="flex gap-2">
                                        {[
                                            { label: t('reagent_size_small'), value: 0.8 },
                                            { label: t('reagent_size_medium'), value: 1.0 },
                                            { label: t('reagent_size_large'), value: 1.2 }
                                        ].map(opt => (
                                            <button
                                                key={opt.value}
                                                onClick={() => setScanSize(opt.value)}
                                                className={`flex-1 py-1.5 rounded-lg text-sm font-medium border transition-colors ${scanSize === opt.value
                                                    ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                                                    : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                                                    }`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Capacity */}
                                <div className="grid grid-cols-1 gap-3">
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs font-semibold text-gray-600">{t('reagent_capacity_label')}</label>
                                        <input
                                            type="text"
                                            value={scanCapacity}
                                            onChange={e => setScanCapacity(e.target.value)}
                                            placeholder={t('inventory_capacity_placeholder')}
                                            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none"
                                        />
                                    </div>
                                </div>
                                {scanExpiry && scanManufacturerDateType === 'unlabeled' && (
                                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                        {t('scan_manufacturer_date_type_required')}
                                    </p>
                                )}
                                <ReagentDateFields
                                    value={{
                                        manufacturer_date_type: scanManufacturerDateType,
                                        expiry_date: scanExpiry,
                                        received_date: scanReceivedDate,
                                        opened_date: scanOpenedDate,
                                    }}
                                    onChange={(next) => {
                                        setScanManufacturerDateType(next.manufacturer_date_type);
                                        setScanExpiry(next.expiry_date);
                                        setScanReceivedDate(next.received_date);
                                        setScanOpenedDate(next.opened_date);
                                    }}
                                    labelClassName="text-xs font-semibold text-gray-600"
                                    inputClassName="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none"
                                    columnsClassName="grid grid-cols-1 gap-3 sm:grid-cols-3"
                                />

                                {/* Remaining Amount Input */}
                                <div className="flex flex-col gap-2 mt-1 px-1">
                                    <label className="text-sm font-semibold text-slate-700">
                                        {t('inventory_remaining_amount', '잔량')}
                                    </label>
                                    <div className="grid grid-cols-4 gap-2">
                                        {[
                                            { stage: 1, value: 5, color: 'bg-red-50 text-red-600 border-red-200', active: 'bg-red-600 text-white border-red-600' },
                                            { stage: 2, value: 30, color: 'bg-orange-50 text-orange-600 border-orange-200', active: 'bg-orange-500 text-white border-orange-500' },
                                            { stage: 3, value: 60, color: 'bg-blue-50 text-blue-600 border-blue-200', active: 'bg-blue-600 text-white border-blue-600' },
                                            { stage: 4, value: 100, color: 'bg-emerald-50 text-emerald-600 border-emerald-200', active: 'bg-emerald-600 text-white border-emerald-600' }
                                        ].map((item) => {
                                            const val = scanRemainingPercent;
                                            const isSelected = (
                                                item.stage === 1 ? val <= 10 :
                                                item.stage === 2 ? (val > 10 && val <= 30) :
                                                item.stage === 3 ? (val > 30 && val <= 70) :
                                                val > 70
                                            );

                                            return (
                                                <button
                                                    key={item.stage}
                                                    type="button"
                                                    onClick={() => setScanRemainingPercent(item.value)}
                                                    className={`flex flex-col items-center justify-center py-2.5 px-0.5 rounded-xl border-2 transition-all duration-200 ${
                                                        isSelected ? item.active : `${item.color} opacity-60`
                                                    }`}
                                                >
                                                    <span className="text-3xs font-bold uppercase mb-0.5">
                                                        {t(`inventory_remaining_stage_${item.stage}`)}
                                                    </span>
                                                    <span className="text-2xs font-bold leading-tight text-center">
                                                        {t(`inventory_remaining_stage_${item.stage}_label`)}
                                                    </span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                    <p className="text-2xs text-slate-500 ml-1 h-4">
                                        {scanRemainingPercent <= 10 && t('inventory_remaining_stage_1_desc')}
                                        {scanRemainingPercent > 10 && scanRemainingPercent <= 30 && t('inventory_remaining_stage_2_desc')}
                                        {scanRemainingPercent > 30 && scanRemainingPercent <= 70 && t('inventory_remaining_stage_3_desc')}
                                        {scanRemainingPercent > 70 && t('inventory_remaining_stage_4_desc')}
                                    </p>
                                </div>

                                {/* Memo */}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-semibold text-gray-600">{t('reagent_memo_label')}</label>
                                    <textarea
                                        value={scanMemo}
                                        onChange={e => setScanMemo(e.target.value)}
                                        placeholder={t('reagent_memo_placeholder')}
                                        className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 outline-none resize-none h-16"
                                    />
                                </div>

                                {/* Buttons */}
                                <div className="flex items-center gap-3 mt-2">
                                    <button
                                        onClick={handleScanCancel}
                                        className="flex-1 py-2.5 rounded-xl text-slate-600 font-medium bg-slate-100 hover:bg-slate-200 transition-colors"
                                    >
                                        {t('btn_cancel')}
                                    </button>
                                    <button
                                        onClick={handleScanAutoPlace}
                                        disabled={!scanName.trim() || !scanContainerType || isScanning}
                                        className="flex-1 py-2.5 rounded-xl text-white font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                                    >
                                        <CheckCircle2 className="w-4 h-4" />
                                        {t('reagent_auto_place')}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Toast Notification: one at a time, the newest action wins */}
            {toast && (() => {
                const { className: toneClassName, icon: ToastIcon } = TOAST_STYLES[toast.tone];
                return (
                    <div
                        key={toast.id}
                        role={toast.tone === 'error' ? 'alert' : 'status'}
                        className="fixed top-20 left-1/2 -translate-x-1/2 z-[200] animate-in slide-in-from-top-4 fade-in duration-300 w-max max-w-[90vw]"
                    >
                        <div className={`${toneClassName} pl-5 ${toast.undoAnchor ? 'pr-2' : 'pr-5'} py-2.5 min-h-11 rounded-full shadow-lg flex items-center gap-2 text-sm font-medium break-words`}>
                            <ToastIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span className="min-w-0">{toast.message}</span>
                            {toast.undoAnchor && (
                                <button
                                    type="button"
                                    onClick={() => void handleToastUndo()}
                                    className="ml-1 flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/20 px-3 text-xs font-semibold transition-colors hover:bg-white/30"
                                >
                                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    {t('cabinet_undo_layout')}
                                </button>
                            )}
                        </div>
                    </div>
                );
            })()}
        </div>
    );
};
