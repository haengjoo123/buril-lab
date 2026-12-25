import i18n from '../locales/i18n';

// These assertions deliberately verify Korean UI copy, independent of host locale.
beforeEach(async () => { await i18n.changeLanguage('ko'); });

import { beforeEach, describe, expect, it, vi } from 'vitest';

const optimizeCabinetImageMock = vi.hoisted(() => vi.fn());
const rpcMock = vi.hoisted(() => vi.fn());
const fromMock = vi.hoisted(() => vi.fn());
const postBytesMock = vi.hoisted(() => vi.fn());
const postJsonMock = vi.hoisted(() => vi.fn());

vi.mock('./supabaseClient', () => ({
    supabase: {
        rpc: rpcMock,
        from: fromMock,
    },
}));

vi.mock('./internalApi', () => ({ postBytes: postBytesMock, postJson: postJsonMock }));
vi.mock('../store/useLabStore', () => ({
    useLabStore: { getState: () => ({ currentLabId: '33333333-3333-4333-8333-333333333333' }) },
}));

vi.mock('../utils/cabinetImageOptimization', () => ({
    optimizeCabinetImage: optimizeCabinetImageMock,
}));

vi.mock('uuid', () => ({
    v4: () => '11111111-1111-4111-8111-111111111111',
}));

import { cabinetService } from './cabinetService';

const cabinetId = '22222222-2222-4222-8222-222222222222';
const optimizedFile = new File(['optimized'], 'cabinet-photo-optimized.webp', { type: 'image/webp' });
const originalFile = new File(['original'], 'large-camera-photo.jpg', { type: 'image/jpeg' });

describe('versioned cabinet snapshots', () => {
    it('creates the cabinet and its initial shelves in one transaction', async () => {
        rpcMock.mockReset();
        rpcMock.mockResolvedValueOnce({ data: { id: cabinetId }, error: null });
        expect(await cabinetService.createCabinet('New cabinet')).toEqual({ id: cabinetId });
        expect(rpcMock).toHaveBeenCalledOnce();
        expect(rpcMock).toHaveBeenCalledWith('create_cabinet_v2', {
            p_name: 'New cabinet', p_lab_id: '33333333-3333-4333-8333-333333333333',
            p_width: 5, p_height: 9, p_depth: 2, p_location: null,
        });
    });

    it('requires loading the cabinet and sends explicit deletion IDs from that snapshot', async () => {
        const id = '77777777-7777-4777-8777-777777777777';
        rpcMock.mockReset();
        await expect(cabinetService.saveCabinetState(id, [], { width: 5, height: 9, depth: 2 })).rejects.toThrow('불러온');
        expect(rpcMock).not.toHaveBeenCalled();
        rpcMock.mockResolvedValueOnce({ data: { cabinet: { name: 'Test', width: 5, height: 9, depth: 2, layout_revision: 12 }, shelves: [{ id: 'shelf', level: 0, dividers: [] }], items: [{ id: 'item', shelf_id: 'shelf', name: 'Test', width: 8, position: 30, depth_position: null, template: 'A' }] }, error: null });
        const details = await cabinetService.getCabinetDetails(id);
        expect(details.shelves[0].items[0].depthPosition).toBe(50);
        rpcMock.mockResolvedValueOnce({ data: 13, error: null });
        await cabinetService.saveCabinetState(id, [], { width: 5, height: 9, depth: 2 });
        expect(rpcMock).toHaveBeenLastCalledWith('save_cabinet_state_v2', expect.objectContaining({ p_expected_revision: 12, p_removed_shelf_ids: ['shelf'], p_removed_item_ids: ['item'] }));
    });

    it('round-trips custom shelf weights in the revisioned save', async () => {
        rpcMock.mockResolvedValueOnce({ data: {
            cabinet: { name: 'Test', width: 5, height: 9, depth: 2, layout_revision: 4 },
            shelves: [{ id: 's1', level: 0, height_weight: 120, dividers: [] }], items: [],
        }, error: null });
        const { shelves } = await cabinetService.getCabinetDetails(cabinetId);
        expect(shelves[0].heightWeight).toBe(120);
        rpcMock.mockResolvedValueOnce({ data: 5, error: null });
        await cabinetService.saveCabinetState(cabinetId, shelves, { width: 5, height: 9, depth: 2 });
        expect(rpcMock).toHaveBeenLastCalledWith('save_cabinet_state_v2', expect.objectContaining({
            p_shelves: [expect.objectContaining({ id: 's1', height_weight: 120 })],
        }));
    });

    it('uses the server clock for listing trash and never requests permanent deletion from the browser', async () => {
        rpcMock.mockResolvedValueOnce({ data: [], error: null });
        expect(await cabinetService.getTrash(cabinetId)).toEqual([]);
        expect(rpcMock).toHaveBeenLastCalledWith('get_cabinet_trash_v2', { p_cabinet_id: cabinetId });
    });
});

describe('cabinet trash restore errors', () => {
    beforeEach(async () => {
        rpcMock.mockReset();
        rpcMock.mockResolvedValueOnce({ data: { cabinet: { name: 'Test', width: 5, height: 9, depth: 2, layout_revision: 12 }, shelves: [], items: [] }, error: null });
        await cabinetService.getCabinetDetails(cabinetId);
    });

    it.each([
        ['CABINET_RESTORE_SPACE_REQUIRED', '빈 공간'],
        ['CABINET_VERSION_CONFLICT', '캐비넷이 변경'],
        ['CABINET_TRASH_EXPIRED', '복원 기간'],
        ['internal provider detail', '잠시 후'],
    ])('gives an actionable message for %s', async (message, expected) => {
        rpcMock.mockResolvedValueOnce({ data: null, error: { message, code: 'P0001' } });
        await expect(cabinetService.restoreTrash(cabinetId, 'trash-id')).rejects.toThrow(expected);
        expect(rpcMock).toHaveBeenLastCalledWith('restore_cabinet_trash_v2', {
            p_cabinet_id: cabinetId, p_trash_id: 'trash-id', p_expected_revision: 12,
        });
    });
});

describe('atomic cabinet activity audit', () => {
    beforeEach(() => {
        rpcMock.mockReset();
        rpcMock.mockResolvedValue({ data: { success: true }, error: null });
    });

    it('uses only the database-derived activity and audit path', async () => {
        await cabinetService.logActivity(cabinetId, 'add', 'Synthetic reagent', 'Inventory registration', 'memo');

        expect(rpcMock).toHaveBeenCalledOnce();
        expect(rpcMock).toHaveBeenCalledWith('record_cabinet_activity_v2', {
            p_cabinet_id: cabinetId,
            p_action_type: 'add',
            p_item_name: 'Synthetic reagent',
            p_reason: 'Inventory registration',
            p_memo: 'memo',
            p_request_id: '11111111-1111-4111-8111-111111111111',
        });
    });

    it('never falls back to the forgeable generic audit path', async () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        rpcMock.mockResolvedValue({ data: null, error: { code: '42501', message: 'sensitive provider detail' } });

        await expect(cabinetService.logActivity(cabinetId, 'remove', 'Synthetic reagent')).resolves.toBeUndefined();

        expect(rpcMock).toHaveBeenCalledOnce();
        expect(rpcMock).not.toHaveBeenCalledWith('insert_audit_log_rpc', expect.anything());
        expect(consoleSpy).toHaveBeenCalledWith('Error logging atomic cabinet activity:', { code: '42501' });
        expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain('sensitive provider detail');
        consoleSpy.mockRestore();
    });
});

describe('cabinet image upload', () => {
    beforeEach(() => {
        optimizeCabinetImageMock.mockReset();
        postBytesMock.mockReset();
        postJsonMock.mockReset();
        optimizeCabinetImageMock.mockResolvedValue({ file: optimizedFile });
        postBytesMock.mockResolvedValue({ success: true,
            imageUrl: 'https://supabase.example/storage/v1/object/sign/cabinets/photo.webp?token=signed',
            referencedCount: 1, warning: false, urlUnavailable: false });
        postJsonMock.mockResolvedValue({ success: true, imageUrl: null, referencedCount: 0, warning: false });
    });

    it('sends only the optimized WebP through the authenticated server path', async () => {
        await expect(cabinetService.uploadCabinetImage(cabinetId, originalFile))
            .resolves.toContain('/storage/v1/object/sign/cabinets/');

        expect(optimizeCabinetImageMock).toHaveBeenCalledWith(originalFile);
        expect(postBytesMock).toHaveBeenCalledWith(`/api/cabinets/${cabinetId}/image`, optimizedFile, 'image/webp');
        expect(postBytesMock.mock.calls[0][1]).not.toBe(originalFile);
    });

    it('does not fall back to browser Storage when the server upload fails', async () => {
        postBytesMock.mockRejectedValueOnce(new Error('server unavailable'));
        await expect(cabinetService.uploadCabinetImage(cabinetId, originalFile))
            .rejects.toThrow('server unavailable');
        expect(postBytesMock).toHaveBeenCalledOnce();
    });

    it('removes a photo only through the retention-aware server path', async () => {
        await expect(cabinetService.removeCabinetImage(cabinetId)).resolves.toBeUndefined();
        expect(postJsonMock).toHaveBeenCalledWith(`/api/cabinets/${cabinetId}/image`, { action: 'remove' });
    });
});

describe('cabinet deletion', () => {
    let deleteEq: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        postJsonMock.mockReset();
        fromMock.mockReset();
        deleteEq = vi.fn().mockResolvedValue({ error: null });
        fromMock.mockReturnValue({ delete: vi.fn(() => ({ eq: deleteEq })) });
    });

    it('skips the photo cleanup when the cabinet has no photo', async () => {
        await expect(cabinetService.deleteCabinet(cabinetId, { hasImage: false })).resolves.toBeUndefined();
        expect(postJsonMock).not.toHaveBeenCalled();
        expect(deleteEq).toHaveBeenCalledWith('id', cabinetId);
    });

    it('detaches an existing photo first', async () => {
        postJsonMock.mockResolvedValueOnce({ success: true, imageUrl: null });
        await cabinetService.deleteCabinet(cabinetId, { hasImage: true });
        expect(postJsonMock).toHaveBeenCalledWith(`/api/cabinets/${cabinetId}/image`, { action: 'remove' });
        expect(deleteEq).toHaveBeenCalledWith('id', cabinetId);
    });

    it('still deletes the cabinet when the photo cleanup service is unreachable', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        postJsonMock.mockRejectedValueOnce(new Error('internal API unreachable'));
        await expect(cabinetService.deleteCabinet(cabinetId, { hasImage: true })).resolves.toBeUndefined();
        expect(deleteEq).toHaveBeenCalledWith('id', cabinetId);
        warn.mockRestore();
    });

    it('looks up whether a photo exists when the caller does not know', async () => {
        const maybeSingle = vi.fn().mockResolvedValue({ data: { image_path: null, image_url: null }, error: null });
        fromMock.mockReturnValueOnce({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) });
        await cabinetService.deleteCabinet(cabinetId);
        expect(postJsonMock).not.toHaveBeenCalled();
        expect(deleteEq).toHaveBeenCalledWith('id', cabinetId);
    });
});

describe('private cabinet image hydration', () => {
    const row = { id: cabinetId, name: 'Private cabinet', image_path:
        `labs/33333333-3333-4333-8333-333333333333/cabinets/${cabinetId}/44444444-4444-4444-8444-444444444444.webp`,
    image_url: 'https://legacy-public.example/photo.webp' };

    beforeEach(() => {
        const query: Record<string, ReturnType<typeof vi.fn>> = {};
        query.select = vi.fn(() => query);
        query.eq = vi.fn(() => query);
        query.is = vi.fn(() => query);
        query.order = vi.fn().mockResolvedValue({ data: [row], error: null });
        fromMock.mockReset();
        fromMock.mockReturnValue(query);
        postJsonMock.mockReset();
    });

    it('replaces a stored public URL with a short signed URL', async () => {
        const signed = 'https://supabase.example/storage/v1/object/sign/cabinets/photo.webp?token=signed';
        postJsonMock.mockResolvedValueOnce({ success: true, urls: { [cabinetId]: signed } });
        const result = await cabinetService.getCabinets();
        expect(result[0].image_url).toBe(signed);
        expect(postJsonMock).toHaveBeenCalledWith('/api/cabinets/image-urls', { cabinetIds: [cabinetId] });
    });

    describe('with more photos than one request may ask for', () => {
        const photoIds = (count: number) => Array.from({ length: count }, (_, index) => (
            `55555555-5555-4555-8555-${String(index).padStart(12, '0')}`));
        const signed = (id: string) => `https://supabase.example/sign/${id}?token=signed`;
        const listCabinets = async (ids: string[]) => {
            fromMock().order.mockResolvedValue({ data: ids.map((id) => ({ ...row, id })), error: null });
            return (await cabinetService.getCabinets()).map((cabinet) => cabinet.image_url);
        };
        /** Answers as functions/api/cabinets/image-urls.ts does, including its limit of 50. */
        const signOnServer = async (_path: string, { cabinetIds }: { cabinetIds: string[] }) => {
            if (cabinetIds.length > 50) throw new Error('INVALID_CABINET_IDS');
            return { success: true, urls: Object.fromEntries(cabinetIds.map((id) => [id, signed(id)])) };
        };

        it('shows all 120 photos', async () => {
            const ids = photoIds(120);
            postJsonMock.mockImplementation(signOnServer);
            expect(await listCabinets(ids)).toEqual(ids.map(signed));
            expect(postJsonMock.mock.calls.map(([, body]) => body.cabinetIds.length)).toEqual([50, 50, 20]);
        });

        it('hides only the photos of a request that fails', async () => {
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
            const ids = photoIds(120);
            postJsonMock.mockImplementation(async (path: string, body: { cabinetIds: string[] }) => {
                if (body.cabinetIds.includes(ids[60])) throw new Error('signing unavailable');
                return signOnServer(path, body);
            });
            expect(await listCabinets(ids)).toEqual(
                ids.map((id, index) => index >= 50 && index < 100 ? undefined : signed(id)));
            consoleSpy.mockRestore();
        });

        it('still sends a single request for 50 photos', async () => {
            const ids = photoIds(50);
            postJsonMock.mockImplementation(signOnServer);
            expect(await listCabinets(ids)).toEqual(ids.map(signed));
            expect(postJsonMock.mock.calls).toEqual([['/api/cabinets/image-urls', { cabinetIds: ids }]]);
        });
    });

    it('hides the legacy URL when signing is unavailable', async () => {
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        postJsonMock.mockRejectedValueOnce(new Error('signing unavailable'));
        const result = await cabinetService.getCabinets();
        expect(result[0].image_url).toBeUndefined();
        expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain('signing unavailable');
        consoleSpy.mockRestore();
    });

    it('skips signing, and still hides the stored public URL, for callers that show no photos', async () => {
        const result = await cabinetService.getCabinets({ photos: false });
        expect(result[0].id).toBe(cabinetId);
        expect(result[0].image_url).toBeUndefined();
        expect(postJsonMock).not.toHaveBeenCalled();
    });
});
