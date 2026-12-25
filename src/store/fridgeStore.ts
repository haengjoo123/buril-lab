import { hasPlacementCollision, isCabinetLayoutValid } from '../utils/cabinetPlacementValidation';
import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import type {
    CompatibilityPlanPreview,
    FridgeState,
    ReagentPlacement,
    ShelfData,
} from '../types/fridge';
import { cabinetService } from '../services/cabinetService';
import { lookupGHSByCAS, lookupGHSByIdentity } from '../services/pubchemService';
import { useLabStore } from './useLabStore';
import { buildCabinetAutoLayoutPlan } from '../utils/cabinetAutoLayoutPlanner';
import { findNearbyReagentSlot } from '../utils/findNearbyReagentSlot';
import {
    DEFAULT_HEIGHT_WEIGHT,
    shelfWeight,
} from '../utils/reagentPlacementMetrics';
import { getShelfSectionByIndex } from '../utils/shelfSections';
import i18n from '../locales/i18n';
import {
    createCabinetLayoutSnapshot,
    createCabinetLayoutHistoryChange,
    redoCabinetLayoutHistory,
    undoCabinetLayoutHistory,
} from '../utils/cabinetLayoutHistory';

export interface AutoPlaceResult {
    itemId: string;
    shelfLevel: number;
    reagentName: string;
}

interface AutoPlaceOptions {
    shelfId?: string;
    sectionIndex?: number;
}

export type CabinetMode = FridgeState['mode'];

interface CabinetOpenIntent {
    cabinetId: string;
    mode: CabinetMode;
}

interface LoadCabinetOptions {
    /**
     * Start the cabinet in VIEW (or its pending open intent). Defaults to true
     * when switching cabinets and false for a reload of the open cabinet.
     */
    resetMode?: boolean;
}

interface RevealItemsOptions {
    /** Focus the camera on this shelf (VIEW/PLACE). */
    shelfId?: string | null;
    clearAfterMs?: number;
}

interface FridgeStore extends FridgeState {
    checkCollision: (shelfId: string, position: number, width: number, depthPosition?: number, templateType?: string, ignoreItemId?: string) => boolean;
    cabinetId: string | null;
    cabinetName: string;
    /** Lock recorded for the open cabinet: null when unset or before the migration. */
    cabinetLocked: boolean | null;
    isLoadingCabinet: boolean;
    loadedCabinetId: string | null;
    cabinetSaveError: string | null;
    /** One-shot mode to open a cabinet in, e.g. PLACE right after creating it. */
    cabinetOpenIntent: CabinetOpenIntent | null;
    requestCabinetOpenMode: (cabinetId: string, mode: CabinetMode) => void;
    /** Highlight placements and optionally bring their shelf into view. */
    revealItems: (itemIds: string[], options?: RevealItemsOptions) => void;
    loadCabinet: (cabinetId: string, options?: LoadCabinetOptions) => Promise<void>;
    saveCabinet: () => Promise<void>;
    saveCabinetStrict: () => Promise<void>;
    clearCabinet: () => void;
    autoPlaceReagent: (
        itemData: Omit<ReagentPlacement, 'shelfId' | 'position' | 'depthPosition'>,
        options?: AutoPlaceOptions
    ) => AutoPlaceResult | null;
    placeReagentNear: (
        referenceItemId: string,
        itemData: Omit<ReagentPlacement, 'id' | 'shelfId' | 'position' | 'depthPosition'>
    ) => AutoPlaceResult | null;
    autoPlaceResult: AutoPlaceResult | null;
    clearAutoPlaceResult: () => void;
    /** Background CAS → H-code enrichment via PubChem */
    enrichReagentGHS: (reagentId: string) => Promise<void>;
}

const INITIAL_SHELVES: ShelfData[] = [
    { id: uuidv4(), level: 0, dividers: [], items: [] },
    { id: uuidv4(), level: 1, dividers: [], items: [] },
    { id: uuidv4(), level: 2, dividers: [], items: [] },
    { id: uuidv4(), level: 3, dividers: [], items: [] },
];

const DEFAULT_CABINET_WIDTH = 5;
const DEFAULT_CABINET_HEIGHT = 9;
const DEFAULT_CABINET_DEPTH = 2;
let cabinetLoadSequence = 0;
/** Forget the open cabinet and invalidate its pending reads without editing its contents. */
export function resetCabinetSession(): void {
    cabinetLoadSequence += 1;
    useFridgeStore.setState(useFridgeStore.getInitialState(), true);
}

const GHS_IN_FLIGHT_ITEM_IDS = new Set<string>();
const CABINET_SAVE_QUEUES = new Map<string, Promise<void>>();

interface CabinetSaveSnapshot {
    cabinetId: string;
    shelves: ShelfData[];
    width: number;
    height: number;
    depth: number;
    generation?: number;
}

const getCabinetSaveErrorMessage = (error: unknown): string => {
    if (error instanceof Error && error.message.trim()) return error.message;
    if (typeof error === 'object' && error && 'message' in error) {
        const message = String(error.message).trim();
        if (message) return message;
    }
    return 'Failed to save cabinet';
};

const enqueueCabinetSave = (snapshot: CabinetSaveSnapshot): Promise<void> => {
    const previousSave = CABINET_SAVE_QUEUES.get(snapshot.cabinetId) ?? Promise.resolve();
    const queuedSave = previousSave
        .catch(() => undefined)
        .then(() => {
            if (snapshot.generation !== undefined && snapshot.generation !== cabinetLoadSequence) throw new Error(i18n.t('msc_cabinet_changed_resave'));
            return cabinetService.saveCabinetState(
            snapshot.cabinetId,
            snapshot.shelves,
            {
                width: snapshot.width,
                height: snapshot.height,
                depth: snapshot.depth,
            }
        );
        });

    CABINET_SAVE_QUEUES.set(snapshot.cabinetId, queuedSave);
    void queuedSave.finally(() => {
        if (CABINET_SAVE_QUEUES.get(snapshot.cabinetId) === queuedSave) {
            CABINET_SAVE_QUEUES.delete(snapshot.cabinetId);
        }
    }).catch(() => undefined);

    return queuedSave;
};

function resetCompatibilityPlanPreview(): { compatibilityPlanPreview: CompatibilityPlanPreview | null } {
    return { compatibilityPlanPreview: null };
}

function getLayoutTransientCleanup(state: FridgeStore, shelves: ShelfData[]): Partial<FridgeStore> {
    const shelfIds = new Set(shelves.map((shelf) => shelf.id));
    const itemIds = new Set(shelves.flatMap((shelf) => shelf.items.map((item) => item.id)));
    const patch: Partial<FridgeStore> = {};

    if (state.selectedReagentId && !itemIds.has(state.selectedReagentId)) {
        patch.selectedReagentId = null;
    }
    if (typeof state.highlightedItemId === 'string' && !itemIds.has(state.highlightedItemId)) {
        patch.highlightedItemId = null;
    }
    if (Array.isArray(state.highlightedItemId)) {
        const nextHighlightedIds = state.highlightedItemId.filter((id) => itemIds.has(id));
        patch.highlightedItemId = nextHighlightedIds.length > 0 ? nextHighlightedIds : null;
    }
    if (state.draggedItem && !itemIds.has(state.draggedItem.id)) {
        patch.draggedItem = null;
    }
    if (state.focusedShelfId && !shelfIds.has(state.focusedShelfId)) {
        patch.focusedShelfId = null;
    }
    if (state.pendingPlacement && !shelfIds.has(state.pendingPlacement.shelfId)) {
        patch.pendingPlacement = null;
    }

    return patch;
}

function heightDistributionChanged(before: ShelfData[], after: ShelfData[]) {
    return before.length !== after.length || before.some((shelf, index) => shelfWeight(shelf) !== shelfWeight(after[index]));
}

/** The open cabinet has not loaded or is applying a plan, so its contents must not change now. */
function isCabinetBusy(state: FridgeStore): boolean {
    return state.isLoadingCabinet || state.isApplyingCompatibilityPlan
        || Boolean(state.cabinetId && state.loadedCabinetId !== state.cabinetId);
}

function createLayoutStorePatch(state: FridgeStore, shelves: ShelfData[]): Partial<FridgeStore> | null {
    if (isCabinetBusy(state)) return null;
    const historyChange = createCabinetLayoutHistoryChange(state, shelves);
    if (!historyChange || !shelves.length) return null;
    if (shelves.length >= state.shelves.length && heightDistributionChanged(state.shelves, shelves)
        && !isCabinetLayoutValid(shelves, state)) return null;
    if (shelves.length === state.shelves.length && shelves.some(shelf => {
        const previous = state.shelves.find(s => s.id === shelf.id);
        const dividersChanged = JSON.stringify(previous?.dividers) !== JSON.stringify(shelf.dividers);
        return shelf.items.some(item => {
            const oldItem = state.shelves.flatMap(s => s.items).find(i => i.id === item.id);
            return (dividersChanged || JSON.stringify(oldItem) !== JSON.stringify(item)) && hasPlacementCollision(shelves, state, item, item.id);
        });
    })) return null;

    return {
        ...historyChange,
        ...getLayoutTransientCleanup(state, historyChange.shelves),
        ...resetCompatibilityPlanPreview(),
    };
}

/** Store an auto-placed item, highlight it, bring its shelf into view and start the GHS lookup. */
function commitAutoPlacement(
    itemData: Omit<ReagentPlacement, 'id' | 'shelfId' | 'position' | 'depthPosition'>,
    shelf: ShelfData,
    position: number,
    depthPosition: number,
    select = false,
): AutoPlaceResult {
    const { getState: get, setState: set } = useFridgeStore;
    const newItem: ReagentPlacement = {
        ...itemData,
        shelfId: shelf.id,
        id: uuidv4(),
        position,
        depthPosition,
        ghsStatus: itemData.ghsStatus ?? (itemData.hCodes.length > 0 ? 'success' : 'not_checked'),
    };
    const result: AutoPlaceResult = { itemId: newItem.id, shelfLevel: shelf.level + 1, reagentName: newItem.name };
    set(st => ({
        ...(createLayoutStorePatch(st, st.shelves.map(s => s.id === shelf.id ? { ...s, items: [...s.items, newItem] } : s)) ?? {}),
        highlightedItemId: newItem.id,
        ...(select ? { selectedReagentId: newItem.id } : {}),
        autoPlaceResult: result,
        focusedShelfId: null, // reset first so the focus effect always re-fires
    }));
    // Set focusedShelfId in next microtask so FridgeScene's useEffect picks up the change
    queueMicrotask(() => {
        if (!get().shelves.some(s => s.items.some(i => i.id === newItem.id))) return;
        set({ focusedShelfId: shelf.id });
    });
    setTimeout(() => {
        if (get().highlightedItemId === newItem.id) set({ highlightedItemId: null });
    }, 4000);
    // Background: the unified service can recover CAS from an exact name too.
    if (newItem.name && newItem.hCodes.length === 0) void get().enrichReagentGHS(newItem.id);
    return result;
}

/** Undo or redo one layout step; false when there is none or the older layout no longer fits. */
function applyLayoutHistory(step: typeof undoCabinetLayoutHistory): boolean {
    const state = useFridgeStore.getState();
    const historyChange = step(state);
    if (!historyChange || (heightDistributionChanged(state.shelves, historyChange.shelves)
        && !isCabinetLayoutValid(historyChange.shelves, state))) return false;

    useFridgeStore.setState({
        ...historyChange,
        ...getLayoutTransientCleanup(state, historyChange.shelves),
        draggedItem: null,
        draggedTemplate: null,
        pendingPlacement: null,
        autoPlaceResult: null,
        ...resetCompatibilityPlanPreview(),
    });
    return true;
}

/** Change one item in place, on whichever shelf it stands. */
function patchItem(state: FridgeStore, id: string, patch: (item: ReagentPlacement) => ReagentPlacement): Partial<FridgeStore> {
    return {
        shelves: state.shelves.map(s => ({ ...s, items: s.items.map(i => i.id === id ? patch(i) : i) })),
        ...resetCompatibilityPlanPreview(),
    };
}

/** Has a CAS number but no H-codes, and no lookup has given a final answer yet. */
function needsGhsLookup(item: ReagentPlacement): boolean {
    return Boolean(item.casNo)
        && (!item.hCodes || item.hCodes.length === 0)
        && item.ghsStatus !== 'success' && item.ghsStatus !== 'no_ghs'
        && item.ghsStatus !== 'not_found' && item.ghsStatus !== 'invalid_cas';
}

export const useFridgeStore = create<FridgeStore>((set, get) => ({
    shelves: INITIAL_SHELVES,
    layoutUndoStack: [],
    layoutRedoStack: [],
    mode: 'VIEW',
    draggedItem: null,
    draggedTemplate: null,
    pendingPlacement: null,
    cabinetWidth: DEFAULT_CABINET_WIDTH,
    cabinetHeight: DEFAULT_CABINET_HEIGHT,
    cabinetDepth: DEFAULT_CABINET_DEPTH,
    cabinetAspectRatio: null,
    /** PLACE 모드에서 포커스된 선반 ID (선반 클릭 시 설정) */
    focusedShelfId: null as string | null,

    selectedReagentId: null,
    highlightedItemId: null,
    cabinetId: null,
    cabinetName: '',
    cabinetLocked: null,
    isLoadingCabinet: false,
    loadedCabinetId: null,
    cabinetSaveError: null,
    autoPlaceResult: null as AutoPlaceResult | null,
    compatibilityPlanPreview: null,
    isBuildingCompatibilityPlan: false,
    isApplyingCompatibilityPlan: false,
    cabinetOpenIntent: null,

    requestCabinetOpenMode: (cabinetId, mode) => set({ cabinetOpenIntent: { cabinetId, mode } }),

    revealItems: (itemIds, options) => {
        const ids = [...new Set(itemIds.filter(Boolean))];
        if (ids.length === 0) return;
        const highlight = ids.length === 1 ? ids[0] : ids;
        const shelfId = options?.shelfId;
        // Reset first so FridgeScene's focus effect re-fires for the same shelf.
        set({ highlightedItemId: highlight, ...(shelfId ? { focusedShelfId: null } : {}) });

        if (shelfId) {
            queueMicrotask(() => {
                const shelf = get().shelves.find(s => s.id === shelfId);
                if (!shelf || !shelf.items.some(item => ids.includes(item.id))) return;
                set({ focusedShelfId: shelfId });
            });
        }

        setTimeout(() => {
            if (get().highlightedItemId === highlight) set({ highlightedItemId: null });
        }, options?.clearAfterMs ?? 4000);
    },

    loadCabinet: async (cabinetId: string, options?: LoadCabinetOptions) => {
        const pendingSave = CABINET_SAVE_QUEUES.get(cabinetId);
        if (pendingSave) {
            const sequenceBeforeSave = cabinetLoadSequence;
            await pendingSave.catch(() => undefined);
            if (sequenceBeforeSave !== cabinetLoadSequence) return;
        }
        const requestSequence = ++cabinetLoadSequence;
        const previousState = get();
        const isSameCabinet = previousState.cabinetId === cabinetId;
        const openIntent = previousState.cabinetOpenIntent?.cabinetId === cabinetId
            ? previousState.cabinetOpenIntent
            : null;
        const shouldResetMode = Boolean(openIntent) || (options?.resetMode ?? !isSameCabinet);
        set({
            isLoadingCabinet: true,
            loadedCabinetId: null,
            draggedItem: null, draggedTemplate: null, pendingPlacement: null,
            focusedShelfId: null, selectedReagentId: null, highlightedItemId: null,
            cabinetAspectRatio: null,
            cabinetId,
            cabinetName: isSameCabinet ? previousState.cabinetName : '',
            cabinetLocked: isSameCabinet ? previousState.cabinetLocked : null,
            shelves: isSameCabinet ? previousState.shelves : [],
            isBuildingCompatibilityPlan: false,
            isApplyingCompatibilityPlan: false,
            cabinetSaveError: null,
            layoutUndoStack: [],
            layoutRedoStack: [],
            ...(shouldResetMode ? { mode: openIntent?.mode ?? 'VIEW', cabinetOpenIntent: null } : {}),
            ...resetCompatibilityPlanPreview(),
        });
        try {
            const { shelves, cabinetName, width, height, depth, locked } = await cabinetService.getCabinetDetails(cabinetId);
            if (requestSequence !== cabinetLoadSequence || get().cabinetId !== cabinetId) return;
            set({
                shelves,
                loadedCabinetId: cabinetId,
                cabinetName,
                cabinetLocked: locked,
                cabinetWidth: width,
                cabinetHeight: height,
                cabinetDepth: depth,
                layoutUndoStack: [],
                layoutRedoStack: [],
                ...resetCompatibilityPlanPreview(),
            });

            // Background: enrich existing items that have CAS but no H-codes
            const loadedShelves = shelves;
            const itemsNeedingEnrichment = loadedShelves
                .flatMap(s => s.items)
                .filter(needsGhsLookup);

            if (itemsNeedingEnrichment.length > 0) {
                // Enrich sequentially with small delay to respect PubChem rate limits (5 req/sec)
                (async () => {
                    for (const item of itemsNeedingEnrichment) {
                        if (requestSequence !== cabinetLoadSequence) break;
                        await get().enrichReagentGHS(item.id);
                        await new Promise(r => setTimeout(r, 250)); // ~4 req/sec
                    }
                })();
            }
        } catch (err) {
            if (requestSequence === cabinetLoadSequence) set({ cabinetSaveError: getCabinetSaveErrorMessage(err) });
            console.error('Failed to load cabinet', err);
        } finally {
            if (requestSequence === cabinetLoadSequence) {
                set({ isLoadingCabinet: false });
            }
        }
    },

    saveCabinetStrict: async () => {
        const state = get();
        if (!state.cabinetId || state.isLoadingCabinet || state.isApplyingCompatibilityPlan || state.loadedCabinetId !== state.cabinetId) {
            const error = new Error('Cannot save a cabinet before it has loaded');
            set({ cabinetSaveError: error.message });
            throw error;
        }

        const snapshot: CabinetSaveSnapshot = {
            cabinetId: state.cabinetId,
            generation: cabinetLoadSequence,
            shelves: createCabinetLayoutSnapshot(state.shelves),
            width: state.cabinetWidth,
            height: state.cabinetHeight,
            depth: state.cabinetDepth,
        };

        try {
            await enqueueCabinetSave(snapshot);
            if (get().cabinetId === snapshot.cabinetId && snapshot.generation === cabinetLoadSequence) {
                const current = get();
                const ids = new Set(snapshot.shelves.flatMap(s => [s.id, ...s.items.map(i => i.id)]));
                const containsDeleted = [...current.layoutUndoStack, ...current.layoutRedoStack].some(layout => layout.some(s => !ids.has(s.id) || s.items.some(i => !ids.has(i.id))));
                set({ cabinetSaveError: null, ...(containsDeleted ? { layoutUndoStack: [], layoutRedoStack: [] } : {}) });
            }
        } catch (error) {
            if (get().cabinetId === snapshot.cabinetId) {
                set({ cabinetSaveError: getCabinetSaveErrorMessage(error) });
            }
            throw error;
        }
    },

    saveCabinet: async () => {
        await get().saveCabinetStrict();
    },

    setMode: (mode) => set(state => ({
        mode,
        focusedShelfId: mode === 'PLACE' ? state.focusedShelfId : null,
        draggedItem: null, draggedTemplate: null, pendingPlacement: null,
    })),
    setFocusedShelfId: (id) => set({ focusedShelfId: id }),
    setDraggedTemplate: (template) => set({ draggedTemplate: template }),
    setDraggedItem: (item) => set({ draggedItem: item }),
    setPendingPlacement: (placement) => set({ pendingPlacement: placement }),

    setCabinetDimensions: (width, height) => {
        const state = get();
        if (state.isLoadingCabinet || state.isApplyingCompatibilityPlan) return;
        const ratio = state.cabinetAspectRatio;
        let newWidth = width ?? state.cabinetWidth;
        let newHeight = height ?? state.cabinetHeight;

        if (ratio != null) {
            if (width != null) newHeight = newWidth / ratio;
            else if (height != null) newWidth = newHeight * ratio;
        }

        const cabinetWidth = Math.max(4, Math.min(20, Math.round(newWidth)));
        const cabinetHeight = Math.max(2, Math.min(15, Math.round(newHeight)));
        if (!isCabinetLayoutValid(state.shelves, { ...state, cabinetWidth, cabinetHeight })) { set({ cabinetSaveError: i18n.t('msc_cabinet_not_enough_space') }); return; }
        set({ cabinetWidth, cabinetHeight, ...resetCompatibilityPlanPreview() });
    },

    setCabinetDepth: (depth) => {
        const state = get();
        if (state.isLoadingCabinet || state.isApplyingCompatibilityPlan) return;
        const cabinetDepth = Math.max(1, Math.min(4, Math.round(depth)));
        if (!isCabinetLayoutValid(state.shelves, { ...state, cabinetDepth })) { set({ cabinetSaveError: i18n.t('msc_cabinet_not_enough_space') }); return; }
        set({ cabinetDepth, ...resetCompatibilityPlanPreview() });
    },

    setCabinetAspectRatio: (ratio) => set({
        cabinetAspectRatio: ratio,
        ...resetCompatibilityPlanPreview(),
    }),

    checkCollision: (shelfId, position, width, depthPosition = 50, templateType = 'A', ignoreItemId) => {
        const state = get();
        return hasPlacementCollision(state.shelves, state, { shelfId, position, width, depthPosition, template: templateType as ReagentPlacement['template'] }, ignoreItemId);
    },

    addShelf: () => set(state => {
        const nextShelves = [...state.shelves, {
            id: uuidv4(),
            level: state.shelves.length,
            dividers: [],
            items: []
        }];
        return createLayoutStorePatch(state, nextShelves) ?? state;
    }),

    adjustShelfHeight: (upperShelfId, direction) => {
        const state = get();
        const upper = state.shelves.find(s => s.id === upperShelfId);
        const lower = upper && state.shelves.find(s => s.level === upper.level - 1);
        if (!upper || !lower) return false;
        // Moving one board transfers free space between its two neighbours only.
        const step = direction === 'up' ? 10 : -10;
        const next = state.shelves.map(shelf => {
            if (direction === 'reset') return { ...shelf, heightWeight: DEFAULT_HEIGHT_WEIGHT };
            if (shelf !== lower && shelf !== upper) return shelf;
            return { ...shelf, heightWeight: shelfWeight(shelf) + (shelf === lower ? step : -step) };
        });
        if (next.some(s => shelfWeight(s) < 1 || shelfWeight(s) > 10000)) return false;
        const patch = createLayoutStorePatch(state, next);
        if (!patch) return false;
        set(patch);
        return true;
    },

    removeShelf: (shelfId) => set(state => {
        if (state.shelves.length <= 1) return state;
        const next = state.shelves.filter(s => s.id !== shelfId);
        return createLayoutStorePatch(state, next.map((s, i) => ({ ...s, level: i }))) ?? state;
    }),

    addVerticalPanel: (position = 50) => set(state => ({
        ...(createLayoutStorePatch(state, state.shelves.map(s => {
            const hasNear = s.dividers.some(d => Math.abs(d - position) < 2);
            if (hasNear) return s;
            return { ...s, dividers: [...s.dividers, position].sort((a, b) => a - b) };
        })) ?? {}),
    })),

    removeVerticalPanel: () => set(state => {
        const allPositions = state.shelves.flatMap(s => s.dividers);
        if (allPositions.length === 0) return state;
        const maxPos = Math.max(...allPositions);
        return createLayoutStorePatch(state, state.shelves.map(s => ({
            ...s,
            dividers: s.dividers.filter(p => Math.abs(p - maxPos) >= 2)
        }))) ?? state;
    }),

    placeReagent: (shelfId, itemData) => {
        if (isCabinetBusy(get()) || get().checkCollision(shelfId, itemData.position, itemData.width, itemData.depthPosition, itemData.template)) return false;

        const newItem: ReagentPlacement = {
            ...itemData,
            shelfId,
            id: uuidv4(),
            depthPosition: itemData.depthPosition ?? 50,
            ghsStatus: itemData.ghsStatus ?? (itemData.hCodes.length > 0 ? 'success' : 'not_checked'),
        };

        set(state => ({
            ...(createLayoutStorePatch(state, state.shelves.map(s => s.id === shelfId ? {
                ...s,
                items: [...s.items, newItem]
            } : s)) ?? {}),
        }));

        const targetShelf = get().shelves.find(s => s.id === shelfId);
        if (!targetShelf?.items.some(item => item.id === newItem.id)) return false;

        // Same visible result as auto-placement: highlight, focus the shelf, report where it went.
        set({
            autoPlaceResult: { itemId: newItem.id, shelfLevel: targetShelf.level + 1, reagentName: newItem.name },
        });
        get().revealItems([newItem.id], { shelfId });

        // Background: the unified service can recover CAS from an exact name too.
        if (newItem.name && newItem.hCodes.length === 0) {
            get().enrichReagentGHS(newItem.id);
        }

        return true;
    },

    moveReagent: (id, newShelfId, newPosition, newDepthPosition) => {
        const store = get();
        let item: ReagentPlacement | undefined;
        let oldShelfId: string | undefined;

        for (const s of store.shelves) {
            const found = s.items.find(i => i.id === id);
            if (found) {
                item = found;
                oldShelfId = s.id;
                break;
            }
        }

        if (!item || !oldShelfId) return false;

        const depthPos = newDepthPosition ?? item.depthPosition ?? 50;
        if (isCabinetBusy(store) || store.checkCollision(newShelfId, newPosition, item.width, depthPos, item.template, id)) return false;

        set(state => ({
            ...(createLayoutStorePatch(state, state.shelves.map(s => {
                if (s.id === oldShelfId && s.id === newShelfId) {
                    return {
                        ...s,
                        items: s.items.map(i => i.id === id ? { ...i, position: newPosition, depthPosition: depthPos } : i)
                    };
                } else if (s.id === oldShelfId) {
                    return { ...s, items: s.items.filter(i => i.id !== id) };
                } else if (s.id === newShelfId) {
                    return { ...s, items: [...s.items, { ...item!, shelfId: newShelfId, position: newPosition, depthPosition: depthPos }] };
                }
                return s;
            })) ?? {}),
        }));
        return true;
    },

    removeReagent: (id) => set(state => ({
        ...(createLayoutStorePatch(state, state.shelves.map(s => ({
            ...s,
            items: s.items.filter(i => i.id !== id)
        }))) ?? {}),
    })),

    clearCabinet: () => set(state => ({
        ...(createLayoutStorePatch(state, state.shelves.map(s => ({
            ...s,
            items: []
        }))) ?? {}),
    })),

    setSelectedReagentId: (id) => set({ selectedReagentId: id }),
    setHighlightedItemId: (id) => set({ highlightedItemId: id }),
    clearAutoPlaceResult: () => set({ autoPlaceResult: null }),

    undoCabinetLayout: () => applyLayoutHistory(undoCabinetLayoutHistory),
    redoCabinetLayout: () => applyLayoutHistory(redoCabinetLayoutHistory),

    buildCompatibilityPlan: async () => {
        const sequence = cabinetLoadSequence;
        if (get().isLoadingCabinet || (get().cabinetId && get().loadedCabinetId !== get().cabinetId)) return null;
        set({
            isBuildingCompatibilityPlan: true,
            ...resetCompatibilityPlanPreview(),
        });

        try {
            const itemsNeedingEnrichment = get().shelves
                .flatMap((shelf) => shelf.items)
                .filter(needsGhsLookup);

            for (const item of itemsNeedingEnrichment) {
                if (sequence !== cabinetLoadSequence) return null;
                await get().enrichReagentGHS(item.id);
                await new Promise((resolve) => setTimeout(resolve, 250));
            }

            if (sequence !== cabinetLoadSequence) return null;
            const refreshedState = get();
            const preview = buildCabinetAutoLayoutPlan(
                refreshedState.shelves,
                refreshedState.cabinetWidth,
                refreshedState.cabinetHeight,
                refreshedState.cabinetDepth
            );

            set({
                compatibilityPlanPreview: preview,
            });

            return preview;
        } catch (err) {
            console.error('Failed to build compatibility plan', err);
            return null;
        } finally {
            if (sequence === cabinetLoadSequence) set({ isBuildingCompatibilityPlan: false });
        }
    },

    applyCompatibilityPlan: async () => {
        const stateBeforeSave = get();
        const preview = stateBeforeSave.compatibilityPlanPreview;
        if (!preview?.canApply || !stateBeforeSave.cabinetId || stateBeforeSave.isLoadingCabinet || stateBeforeSave.loadedCabinetId !== stateBeforeSave.cabinetId || !isCabinetLayoutValid(preview.plannedShelves, stateBeforeSave)) return false;

        const plannedShelves = createCabinetLayoutSnapshot(preview.plannedShelves);
        const snapshot: CabinetSaveSnapshot = {
            cabinetId: stateBeforeSave.cabinetId,
            generation: cabinetLoadSequence,
            shelves: plannedShelves,
            width: stateBeforeSave.cabinetWidth,
            height: stateBeforeSave.cabinetHeight,
            depth: stateBeforeSave.cabinetDepth,
        };

        set({ isApplyingCompatibilityPlan: true });

        try {
            await enqueueCabinetSave(snapshot);

            if (get().cabinetId === snapshot.cabinetId && snapshot.generation === cabinetLoadSequence) {
                set(currentState => ({
                    ...(createLayoutStorePatch({ ...currentState, isApplyingCompatibilityPlan: false }, plannedShelves.map(s => ({ ...s, items: s.items.map(item => {
                        const latest = currentState.shelves.flatMap(shelf => shelf.items).find(i => i.id === item.id);
                        return { ...item, ...latest, shelfId: item.shelfId, position: item.position, depthPosition: item.depthPosition, width: item.width, template: item.template };
                    }) }))) ?? resetCompatibilityPlanPreview()),
                    cabinetSaveError: null,
                }));
            }
            return true;
        } catch (err) {
            console.error('Failed to apply compatibility plan', err);
            return false;
        } finally {
            if (snapshot.generation === cabinetLoadSequence) set({ isApplyingCompatibilityPlan: false });
        }
    },

    clearCompatibilityPlan: () => set({
        ...resetCompatibilityPlanPreview(),
    }),

    autoPlaceReagent: (itemData, options) => {
        const state = get();
        if (isCabinetBusy(state)) return null;
        const width = itemData.width;
        const template = itemData.template;
        const STEP = 2; // scan in 2% increments

        // Try shelves from bottom (level 0) to top
        const sortedShelves = [...state.shelves]
            .filter((shelf) => !options?.shelfId || shelf.id === options.shelfId)
            .sort((a, b) => a.level - b.level);

        for (const shelf of sortedShelves) {
            const section = options?.sectionIndex
                ? getShelfSectionByIndex(shelf.dividers, options.sectionIndex)
                : null;
            if (options?.sectionIndex && !section) continue;

            const zoneStart = section?.start ?? 0;
            const zoneEnd = section?.end ?? 100;
            const startPosition = zoneStart + 2;
            const endPosition = zoneEnd - width - 2;
            if (endPosition < startPosition) continue;

            for (let pos = startPosition; pos <= endPosition; pos += STEP) {
                // Try center depth first (50), then front (80), then back (20)
                for (const depthPos of [50, 80, 20]) {
                    const collision = state.checkCollision(shelf.id, pos, width, depthPos, template);
                    if (!collision) {
                        // Found a free slot!
                        return commitAutoPlacement(itemData, shelf, pos, depthPos);
                    }
                }
            }
        }

        // No free slot found
        return null;
    },

    placeReagentNear: (referenceItemId, itemData) => {
        const state = get();
        if (isCabinetBusy(state)) return null;
        const referenceShelf = state.shelves.find((shelf) =>
            shelf.items.some((item) => item.id === referenceItemId)
        );
        const referenceItem = referenceShelf?.items.find((item) => item.id === referenceItemId);
        if (!referenceItem || !referenceShelf) return null;

        const slot = findNearbyReagentSlot({
            shelves: state.shelves,
            referenceItem: { ...referenceItem, template: itemData.template, width: itemData.width },
            cabinetWidth: state.cabinetWidth,
            cabinetHeight: state.cabinetHeight,
            cabinetDepth: state.cabinetDepth,
        });

        if (!slot || get().checkCollision(slot.shelfId, slot.position, itemData.width, slot.depthPosition, itemData.template)) return null;

        const targetShelf = state.shelves.find((shelf) => shelf.id === slot.shelfId);
        if (!targetShelf) return null;

        return commitAutoPlacement(itemData, targetShelf, slot.position, slot.depthPosition, true);
    },

    enrichReagentGHS: async (reagentId: string) => {

        // Find the reagent
        const state = get();
        let targetItem: ReagentPlacement | undefined;
        for (const shelf of state.shelves) {
            const found = shelf.items.find(i => i.id === reagentId);
            if (found) { targetItem = found; break; }
        }
        if (!targetItem) return;
        const sequence = cabinetLoadSequence;
        const cabinetId = state.cabinetId;
        const requestKey = `${sequence}:${cabinetId}:${reagentId}:${targetItem.casNo ?? ''}:${targetItem.name}`;
        if (GHS_IN_FLIGHT_ITEM_IDS.has(requestKey)) return;
        GHS_IN_FLIGHT_ITEM_IDS.add(requestKey);
        const stillCurrent = () => sequence === cabinetLoadSequence && get().cabinetId === cabinetId
            && get().shelves.some(s => s.items.some(i => i.id === reagentId && i.casNo === targetItem!.casNo && i.name === targetItem!.name));

        set(st => patchItem(st, reagentId, item => ({ ...item, ghsStatus: 'pending' })));

        try {
            const { currentLabId } = useLabStore.getState();
            const result = targetItem.casNo
                ? await lookupGHSByCAS(targetItem.casNo, { labId: currentLabId })
                : await lookupGHSByIdentity({ name: targetItem.name }, { labId: currentLabId });
            if (!stillCurrent()) return;
            const recoveredCas = 'casNumber' in result && typeof result.casNumber === 'string'
                ? result.casNumber
                : undefined;

            // Persist every lookup outcome. An empty H-code list is not enough
            // to tell "verified no data" from "lookup never happened".
            set(st => patchItem(st, reagentId, item => ({
                ...item,
                casNo: item.casNo || recoveredCas,
                hCodes: result.success ? result.hCodes : [],
                isAcidic: result.success ? result.isAcidic : false,
                isBasic: result.success ? result.isBasic : false,
                ghsStatus: result.status,
                ghsCheckedAt: new Date().toISOString(),
            })));

            if (cabinetId && get().loadedCabinetId === cabinetId) {
                const item = get().shelves.flatMap(s => s.items).find(i => i.id === reagentId)!;
                try { await cabinetService.saveReagentGHS(cabinetId, item, targetItem.casNo, targetItem.name); }
                catch (error) { console.warn('Failed to persist item GHS:', error); }
            }

            console.log(
                `[GHS Enrich] ${targetItem.name} (CAS: ${targetItem.casNo}) → H-codes: [${result.hCodes.join(', ')}]`
            );
        } catch (err) {
            if (!stillCurrent()) return;
            set(st => patchItem(st, reagentId, item => ({
                ...item,
                hCodes: [],
                isAcidic: false,
                isBasic: false,
                ghsStatus: 'transient_error',
                ghsCheckedAt: new Date().toISOString(),
            })));
            console.warn('[GHS Enrich] Failed for', targetItem.casNo, err);
        } finally {
            GHS_IN_FLIGHT_ITEM_IDS.delete(requestKey);
        }
    },

    updateReagent: (id, updates) => {
        const state = get();
        const original = state.shelves.flatMap(s => s.items).find(i => i.id === id);
        if (!original || isCabinetBusy(state)) return false;
        const next = { ...original, ...updates, id: original.id, shelfId: original.shelfId };
        if (state.checkCollision(next.shelfId, next.position, next.width, next.depthPosition, next.template, id)) return false;
        set(patchItem(state, id, () => next));
        return true;
    },
}));
