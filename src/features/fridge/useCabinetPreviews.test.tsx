// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cabinetService, type Cabinet, type CabinetPreviewShelf } from '../../services/cabinetService';
import { renderCabinetPreview } from './cabinetPreview';
import { useCabinetPreviews } from './useCabinetPreviews';

vi.mock('../../services/cabinetService', () => ({ cabinetService: { getCabinetPreviewShelves: vi.fn() } }));
vi.mock('./cabinetPreview', () => ({ renderCabinetPreview: vi.fn() }));

const load = vi.mocked(cabinetService.getCabinetPreviewShelves);
const render = vi.mocked(renderCabinetPreview);
const cabinet: Cabinet = {
    id: 'a', name: 'A', width: 5, height: 9, depth: 2, user_id: 'owner', created_at: '', layout_revision: 1,
};
const shelf: CabinetPreviewShelf = { level: 0, items: [], dividers: [] };

function List({ cabinets }: { cabinets: Cabinet[] }) {
    const previewFor = useCabinetPreviews(cabinets);
    return <>{cabinets.map(c => c.image_url || previewFor(c) || '-').join(',')}</>;
}

describe('static cabinet previews', () => {
    const container = document.createElement('div');
    let root: ReturnType<typeof createRoot>;
    async function show(...cabinets: Cabinet[]) {
        await act(async () => root.render(<List cabinets={cabinets} />));
        return container.textContent;
    }

    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0));
        root = createRoot(container);
        load.mockImplementation(async ids => new Map(ids.map(id => [id, [shelf]])));
        render.mockImplementation(async c => 'image-' + c.width);
    });
    afterEach(() => {
        act(() => root.unmount());
        vi.unstubAllGlobals();
        vi.resetAllMocks();
    });

    it('skips photos, reuses the current revision, and refreshes changed or newly uncovered layouts', async () => {
        const other = { ...cabinet, id: 'b', width: 6 };
        expect(await show({ ...cabinet, image_url: 'photo' })).toBe('photo');
        expect(load).not.toHaveBeenCalled();
        expect(await show(cabinet, other)).toBe('image-5,image-6');
        expect(load.mock.calls[0][0]).toEqual(['a', 'b']);
        expect(await show({ ...cabinet, name: 'renamed' }, other)).toBe('image-5,image-6');
        expect(load).toHaveBeenCalledTimes(1);
        expect(await show(cabinet, { ...other, width: 8, layout_revision: 2 })).toBe('image-5,image-8');
        expect(load.mock.calls[1][0]).toEqual(['b']);
        expect(render).toHaveBeenCalledTimes(3);
    });

    it('ignores a delayed response after switching labs', async () => {
        let finish!: (data: Map<string, CabinetPreviewShelf[]>) => void;
        load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        expect(await show(cabinet)).toBe('-');
        expect(await show({ ...cabinet, id: 'b', width: 7 })).toBe('image-7');
        expect(load.mock.calls[0][1].aborted).toBe(true);
        await act(async () => finish(new Map([['a', [shelf]]])));
        expect(container.textContent).toBe('image-7');
        expect(render).toHaveBeenCalledOnce();
    });

    it('falls back independently for unavailable layouts and failed images', async () => {
        const other = { ...cabinet, id: 'b', width: 6 };
        load.mockRejectedValueOnce(new Error('offline'));
        expect(await show(cabinet, other)).toBe('-,-');
        render.mockRejectedValueOnce(new Error('decode'));
        expect(await show(cabinet, other)).toBe('-,image-6');
        expect(await show(cabinet, other)).toBe('image-5,image-6');
    });
});
