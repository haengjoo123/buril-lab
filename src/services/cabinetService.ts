/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabase } from './supabaseClient';
import { getSessionUserId } from './sessionUser';
import type { ShelfData, ReagentPlacement } from '../types/fridge';
import { normalizeTemplateFromDb } from '../utils/normalizeTemplateFromDb';
import { v4 as uuidv4 } from 'uuid';
import { useLabStore } from '../store/useLabStore';
import { optimizeCabinetImage } from '../utils/cabinetImageOptimization';
import { postBytes, postJson } from './internalApi';
import i18n from '../locales/i18n';

export interface Cabinet {
    id: string;
    name: string;
    location?: string;
    image_url?: string;
    image_path?: string;
    layout_revision?: number;
    width: number;
    height: number;
    depth: number;
    created_at: string;
    user_id: string;
    lab_id?: string;
    /** Lock fitted: null/undefined unset, true yes, false no (20261116100000). */
    locked?: boolean | null;
}

export interface CabinetDimensions {
    width: number;
    height: number;
    depth: number;
}

export type CabinetPreviewShelf = Pick<ShelfData, 'level' | 'heightWeight' | 'dividers'> & {
    items: Pick<ReagentPlacement, 'template' | 'position' | 'width' | 'depthPosition'>[];
};

type PreviewRow = {
    cabinet_id: string;
    level: number;
    height_weight: number;
    dividers: number[] | string | null;
    cabinet_items: { template: string; position: number; width: number; depth_position: number | null }[];
};

function readDividers(value: PreviewRow['dividers']): number[] {
    return typeof value === 'string' ? JSON.parse(value) : (value ?? []);
}

export interface CabinetTrashEntry { id: string; deleted_at: string; expires_at: string; payload: { shelves: unknown[]; items: { name: string }[] } }
/** `/api/cabinets/image-urls` refuses a request for more. */
const MAX_IMAGE_URLS_PER_REQUEST = 50;
const loadedSnapshots = new Map<string, { revision: number; shelves: Set<string>; items: Set<string> }>();
const readRequests = new Map<string, number>();
const serializeCabinetShelves = (shelves: ShelfData[]) => shelves.map((shelf) => ({
    id: shelf.id,
    level: shelf.level,
    height_weight: shelf.heightWeight,
    dividers: shelf.dividers,
    items: shelf.items.map((item) => ({
        id: item.id,
        template: item.template,
        model_catalog: 2,
        name: item.name,
        width: item.width,
        position: item.position,
        depth_position: item.depthPosition ?? 50,
        expiry_date: item.expiryDate || null,
        manufacturer_date_type: item.manufacturerDateType || 'unlabeled',
        received_date: item.receivedDate || null,
        opened_date: item.openedDate || null,
        capacity: item.capacity || null,
        product_number: item.productNumber || null,
        brand: item.brand || null,
        notes: item.notes || null,
        cas_no: item.casNo || null,
        h_codes: item.hCodes || [],
        ghs_status: item.ghsStatus || null,
        ghs_checked_at: item.ghsCheckedAt || null,
        inventory_item_id: item.linkedInventoryItemId || null,
        remaining_percent: item.remaining_percent ?? null,
    })),
}));

async function signCabinetImages(cabinetIds: string[]): Promise<Record<string, string | null>> {
    const result = await postJson<{ success: true; urls: Record<string, string | null> }>(
        '/api/cabinets/image-urls', { cabinetIds },
    );
    if (result?.success !== true || !result.urls || typeof result.urls !== 'object'
        || Array.isArray(result.urls) || Object.keys(result.urls).length !== cabinetIds.length
        || cabinetIds.some((id) => !(id in result.urls)
            || !(result.urls[id] === null || typeof result.urls[id] === 'string'))) {
        throw new Error('Invalid private cabinet image response');
    }
    return result.urls;
}

export const cabinetService = {
    async getCabinets(): Promise<Cabinet[]> {
        const { currentLabId } = useLabStore.getState();
        const query = supabase
            .from('cabinets')
            .select('*');

        if (currentLabId) {
            query.eq('lab_id', currentLabId);
        } else {
            query.is('lab_id', null);
        }

        const { data, error } = await query.order('created_at', { ascending: true });

        if (error) {
            console.error('Error fetching cabinets:', error);
            throw error;
        }
        const cabinets = (data || []) as Cabinet[];
        const privateIds = cabinets.filter((cabinet) => Boolean(cabinet.image_path)).map((cabinet) => cabinet.id);
        if (privateIds.length === 0) return cabinets;
        // Never fall back to a stored public URL after image_path exists. A
        // temporary signing failure hides the photo instead of reopening the
        // legacy public path.
        const privateCabinets = cabinets.map((cabinet) => cabinet.image_path
            ? { ...cabinet, image_url: undefined } : cabinet);
        const urls: Record<string, string | null> = {};
        const requests: Promise<void>[] = [];
        for (let start = 0; start < privateIds.length; start += MAX_IMAGE_URLS_PER_REQUEST) {
            // A request that fails hides only its own photos.
            requests.push(signCabinetImages(privateIds.slice(start, start + MAX_IMAGE_URLS_PER_REQUEST)).then(
                (signed) => { Object.assign(urls, signed); },
                () => { console.error('Private cabinet image URLs are temporarily unavailable'); },
            ));
        }
        await Promise.all(requests);
        return privateCabinets.map((cabinet) => cabinet.image_path
            ? { ...cabinet, image_url: urls[cabinet.id] || undefined } : cabinet);
    },

    // A list preview needs only geometry. In particular, it must never replace the
    // revision and deletion snapshot held by an open cabinet editor.
    async getCabinetPreviewShelves(cabinetIds: string[], signal: AbortSignal) {
        const { data, error } = await supabase
            .from('cabinet_shelves')
            .select('cabinet_id,level,height_weight,dividers,cabinet_items(template,position,width,depth_position)')
            .in('cabinet_id', cabinetIds)
            .abortSignal(signal)
            .overrideTypes<PreviewRow[], { merge: false }>();
        if (error) throw error;

        const shelves = new Map<string, CabinetPreviewShelf[]>();
        for (const row of data ?? []) {
            const group = shelves.get(row.cabinet_id) ?? [];
            group.push({
                level: row.level,
                heightWeight: row.height_weight,
                dividers: readDividers(row.dividers),
                items: row.cabinet_items.map(item => ({
                    template: normalizeTemplateFromDb(item.template),
                    position: Number(item.position),
                    width: Number(item.width),
                    depthPosition: Number(item.depth_position ?? 50),
                })),
            });
            shelves.set(row.cabinet_id, group);
        }
        return shelves;
    },

    async createCabinet(name: string, location?: string, width = 5, height = 9, depth = 2): Promise<Cabinet> {
        const { currentLabId } = useLabStore.getState();
        const { data, error } = await supabase.rpc('create_cabinet_v2', {
            p_name: name, p_location: location ?? null, p_width: width, p_height: height, p_depth: depth, p_lab_id: currentLabId ?? null,
        });
        if (error) throw error;
        return data as Cabinet;
    },

    async updateCabinet(id: string, updates: { name?: string; location?: string; width?: number; height?: number; depth?: number; locked?: boolean | null; }): Promise<void> {
        const { error } = await supabase
            .from('cabinets')
            .update(updates)
            .eq('id', id);

        if (error) {
            console.error('Error updating cabinet:', error);
            throw error;
        }
    },

    async uploadCabinetImage(cabinetId: string, file: File): Promise<string> {
        // Canvas re-encoding strips EXIF/GPS metadata and makes the stored file
        // bounded for the daily private-storage recovery copy. The source file is
        // never uploaded to Storage.
        const optimized = await optimizeCabinetImage(file);
        const result = await postBytes<{
            success: true;
            imageUrl: string | null;
            referencedCount: number;
            warning: boolean;
            urlUnavailable: boolean;
        }>(`/api/cabinets/${cabinetId}/image`, optimized.file, 'image/webp');
        if (result?.success !== true || !(result.imageUrl === null || typeof result.imageUrl === 'string')) {
            throw new Error('Invalid private cabinet image response');
        }
        return result.imageUrl || '';
    },

    async removeCabinetImage(cabinetId: string): Promise<void> {
        const result = await postJson<{ success: true; imageUrl: null }>(
            `/api/cabinets/${cabinetId}/image`, { action: 'remove' },
        );
        if (result?.success !== true || result.imageUrl !== null) {
            throw new Error('Invalid private cabinet image removal response');
        }
    },

    async deleteCabinet(id: string, options: { hasImage?: boolean } = {}): Promise<void> {
        // The database refuses deletion while a private image is still live.
        // Detaching first preserves its ownership and seven-day retention row.
        // Only a cabinet that has a photo needs it, and a failed cleanup must not
        // block deletion: the database delete below is the authority either way.
        let hasImage = options.hasImage;
        if (hasImage === undefined) {
            const { data, error: lookupError } = await supabase
                .from('cabinets')
                .select('image_path, image_url')
                .eq('id', id)
                .maybeSingle();
            // If the photo state cannot be read, try the cleanup anyway.
            hasImage = lookupError ? true : Boolean(data?.image_path || data?.image_url);
        }
        if (hasImage) {
            try {
                await this.removeCabinetImage(id);
            } catch {
                console.warn('Cabinet photo cleanup failed before deletion; deleting the cabinet anyway');
            }
        }
        const { error } = await supabase
            .from('cabinets')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting cabinet:', error);
            throw error;
        }
    },

    async getCabinetDetails(cabinetId: string): Promise<{ shelves: ShelfData[], cabinetName: string, width: number, height: number, depth: number, locked: boolean | null }> {
        const request = (readRequests.get(cabinetId) ?? 0) + 1;
        readRequests.set(cabinetId, request);
        const { data, error } = await supabase.rpc('get_cabinet_state_v2', { p_cabinet_id: cabinetId });
        if (error) throw error;
        const cabinetData = data.cabinet;
        const shelvesData: any[] = data.shelves;
        const itemsData: any[] = data.items;
        if (readRequests.get(cabinetId) === request) loadedSnapshots.set(cabinetId, { revision: cabinetData.layout_revision, shelves: new Set(shelvesData.map(s => s.id)), items: new Set(itemsData.map(i => i.id)) });

        // Build ShelfData structure
        const shelves: ShelfData[] = (shelvesData || []).map(shelf => {
            const shelfItems = (itemsData || [])
                .filter(item => item.shelf_id === shelf.id)
                .map(item => ({
                    id: item.id,
                    shelfId: item.shelf_id,
                    reagentId: item.inventory_item_id || item.id,
                    linkedInventoryItemId: item.inventory_item_id || undefined,
                    template: normalizeTemplateFromDb(item.template),
                    name: item.name,
                    width: Number(item.width),
                    position: Number(item.position),
                    depthPosition: Number(item.depth_position ?? 50),
                    expiryDate: item.expiry_date || undefined,
                    manufacturerDateType: item.manufacturer_date_type || 'unlabeled',
                    receivedDate: item.received_date || undefined,
                    openedDate: item.opened_date || undefined,
                    capacity: item.capacity || undefined,
                    productNumber: item.product_number || undefined,
                    brand: item.brand || undefined,
                    notes: item.notes || undefined,
                    casNo: item.cas_no || undefined,
                    hCodes: Array.isArray(item.h_codes)
                        ? item.h_codes.filter((code: unknown): code is string => typeof code === 'string')
                        : [],
                    ghsStatus: item.ghs_status || undefined,
                    ghsCheckedAt: item.ghs_checked_at || undefined,
                    remaining_percent: item.remaining_percent ?? undefined,
                    isAcidic: false,
                    isBasic: false,
                } as ReagentPlacement));

            return {
                id: shelf.id,
                level: shelf.level,
                heightWeight: shelf.height_weight,
                dividers: readDividers(shelf.dividers),
                items: shelfItems
            };
        });

        return {
            shelves,
            cabinetName: cabinetData?.name || '',
            width: cabinetData?.width ?? 5,
            height: cabinetData?.height ?? 9,
            depth: cabinetData?.depth ?? 2,
            // Absent before the 20261116100000 migration: treated as unset.
            locked: typeof cabinetData?.locked === 'boolean' ? cabinetData.locked : null,
        };
    },

    async saveCabinetState(
        cabinetId: string,
        shelves: ShelfData[],
        dimensions: CabinetDimensions
    ): Promise<void> {
        const snapshot = loadedSnapshots.get(cabinetId);
        if (!snapshot) throw new Error(i18n.t('msc_cabinet_reload_before_save'));
        const currentShelves = new Set(shelves.map(s => s.id));
        const currentItems = new Set(shelves.flatMap(s => s.items.map(i => i.id)));
        const { data, error } = await supabase.rpc('save_cabinet_state_v2', {
            p_cabinet_id: cabinetId, p_shelves: serializeCabinetShelves(shelves),
            p_width: dimensions.width, p_height: dimensions.height, p_depth: dimensions.depth,
            p_expected_revision: snapshot.revision,
            p_removed_shelf_ids: [...snapshot.shelves].filter(id => !currentShelves.has(id)),
            p_removed_item_ids: [...snapshot.items].filter(id => !currentItems.has(id)),
        });
        if (error) throw error;
        loadedSnapshots.set(cabinetId, { revision: data, shelves: currentShelves, items: currentItems });
    },

    /** Layout revision of the last load or save of this cabinet in this session. */
    getLoadedRevision(cabinetId: string): number | undefined {
        return loadedSnapshots.get(cabinetId)?.revision;
    },

    async saveReagentGHS(cabinetId: string, item: ReagentPlacement, expectedCas: string | undefined, expectedName: string): Promise<void> {
        const { error } = await supabase.rpc('update_cabinet_item_ghs_v2', {
            p_cabinet_id: cabinetId, p_item_id: item.id, p_expected_cas: expectedCas ?? null, p_expected_name: expectedName,
            p_h_codes: item.hCodes, p_status: item.ghsStatus, p_checked_at: item.ghsCheckedAt,
        });
        if (error) throw error;
    },

    async getTrash(cabinetId: string): Promise<CabinetTrashEntry[]> {
        const { data, error } = await supabase.rpc('get_cabinet_trash_v2', { p_cabinet_id: cabinetId });
        if (error) throw error;
        return data || [];
    },

    async restoreTrash(cabinetId: string, trashId: string): Promise<void> {
        const snapshot = loadedSnapshots.get(cabinetId);
        if (!snapshot) throw new Error(i18n.t('msc_cabinet_load_first'));
        const { error } = await supabase.rpc('restore_cabinet_trash_v2', { p_cabinet_id: cabinetId, p_trash_id: trashId, p_expected_revision: snapshot.revision });
        if (error) {
            const message = error.message || '';
            const key = message.startsWith('CABINET_RESTORE_SPACE_REQUIRED') ? 'cabinet_trash_no_space'
                : message.startsWith('CABINET_VERSION_CONFLICT') ? 'cabinet_trash_changed'
                    : message.startsWith('CABINET_TRASH_EXPIRED') ? 'cabinet_trash_expired'
                        : 'cabinet_trash_restore_failed';
            throw new Error(i18n.t(key), { cause: error });
        }
    },

    async logDisposal(cabinetId: string, itemName: string, reason: string, memo?: string): Promise<void> {
        const { data: userData } = await supabase.auth.getUser();
        const { error } = await supabase
            .from('cabinet_disposal_logs')
            .insert({
                cabinet_id: cabinetId,
                item_name: itemName,
                reason,
                memo: memo || null,
                disposed_by: userData.user?.id || null
            });

        if (error) {
            console.error('Error logging disposal:', error);
            throw error;
        }
    },

    async getDisposalLogs(cabinetId: string): Promise<DisposalLog[]> {
        const { data, error } = await supabase
            .rpc('get_cabinet_disposal_logs', { target_cabinet_id: cabinetId });

        if (error) {
            console.error('Error fetching disposal logs:', error);
            throw error;
        }
        return data || [];
    },

    /**
     * 시약 활동(등록/삭제/전체비우기)을 cabinet_activity_logs에 기록합니다.
     */
    async logActivity(
        cabinetId: string,
        actionType: ActivityActionType,
        itemName: string,
        reason?: string,
        memo?: string
    ): Promise<void> {
        const { error } = await supabase
            .rpc('record_cabinet_activity_v2', {
                p_cabinet_id: cabinetId,
                p_action_type: actionType,
                p_item_name: itemName,
                p_reason: reason || null,
                p_memo: memo || null,
                p_request_id: uuidv4(),
            });

        if (error) {
            // Keep the existing best-effort UI behavior. The database function
            // guarantees there is never an activity row without its audit row.
            console.error('Error logging atomic cabinet activity:', { code: error.code || null });
        }
    },

    /**
     * cabinet_activity_logs에서 해당 시약장의 활동 이력을 가져옵니다.
     */
    async getActivityLogs(cabinetId: string): Promise<ActivityLog[]> {
        const { data, error } = await supabase
            .rpc('get_cabinet_activity_logs', { target_cabinet_id: cabinetId });

        if (error) {
            console.error('Error fetching activity logs:', error);
            throw error;
        }
        return data || [];
    },

    async searchCabinetItems(query: string): Promise<CabinetSearchResult[]> {
        if (!query.trim()) return [];

        const { currentLabId } = useLabStore.getState();

        // 1. Fetch accessible cabinets. This runs on every search, so the user
        // id is only looked up for the personal space, and from the local session.
        const cabinetsQuery = supabase.from('cabinets').select('id, name');
        if (currentLabId) {
            cabinetsQuery.eq('lab_id', currentLabId);
        } else {
            const userId = await getSessionUserId();
            if (!userId) return []; // No access
            cabinetsQuery.eq('user_id', userId);
            cabinetsQuery.is('lab_id', null);
        }

        const { data: cabinets, error: cabinetsError } = await cabinetsQuery;
        if (cabinetsError || !cabinets || cabinets.length === 0) return [];

        const cabinetIds = cabinets.map(c => c.id);
        const cabinetMap = new Map(cabinets.map(c => [c.id, c.name]));

        // 2. Fetch matching items
        const { data: items, error: itemsError } = await supabase
            .from('cabinet_items')
            .select(`
                id,
                name,
                cabinet_id,
                shelf_id,
                cabinet_shelves (
                    level
                )
            `)
            .in('cabinet_id', cabinetIds)
            .ilike('name', `%${query}%`);

        if (itemsError || !items) return [];

        // 3. Map to CabinetSearchResult
        return items.map((item: any) => ({
            itemId: item.id,
            itemName: item.name,
            cabinetId: item.cabinet_id,
            cabinetName: cabinetMap.get(item.cabinet_id) || 'Unknown Cabinet',
            shelfId: item.shelf_id,
            shelfLevel: item.cabinet_shelves?.level ?? 0
        }));
    }
};

export interface CabinetSearchResult {
    itemId: string;
    itemName: string;
    cabinetId: string;
    cabinetName: string;
    shelfId: string;
    shelfLevel: number;
}

export interface DisposalLog {
    id: string;
    cabinet_id: string;
    item_name: string;
    reason: string;
    memo?: string;
    disposed_by?: string;
    disposed_by_email?: string;
    disposed_by_nickname?: string;
    disposed_at: string;
}

export type ActivityActionType = 'add' | 'remove' | 'clear_all' | 'update';

export interface ActivityLog {
    id: string;
    cabinet_id: string;
    action_type: ActivityActionType;
    item_name: string;
    reason?: string;
    memo?: string;
    performed_by?: string;
    performed_by_nickname?: string;
    performed_by_email?: string;
    performed_at: string;
}

