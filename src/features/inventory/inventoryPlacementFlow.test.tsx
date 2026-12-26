// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cabinet = vi.hoisted(() => ({
    getCabinets: vi.fn(async () => [{ id: 'cab-1', name: 'A' }]),
    getCabinetDetails: vi.fn(),
    saveCabinetState: vi.fn<(id: string, shelves: Array<{ items: Array<{ id: string }> }>) => Promise<void>>(async () => undefined),
    logActivity: vi.fn(async () => undefined),
}));
const inventory = vi.hoisted(() => ({
    createItem: vi.fn(async () => ({ id: 'inv-new' })),
    updateItem: vi.fn(async () => undefined),
    prefetchActorContext: vi.fn(),
}));
vi.mock('react-i18next', async (original) => ({
    ...await original<typeof import('react-i18next')>(),
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ko' } }),
}));
vi.mock('../../services/supabaseClient', () => ({ supabase: {} }));
vi.mock('../../services/cabinetService', () => ({ cabinetService: cabinet }));
vi.mock('../../services/inventoryService', () => ({
    inventoryService: inventory,
    storageLocationService: { getLocations: vi.fn(async () => [{ id: 'loc-1', name: 'Bench', icon: 'bench' }]) },
}));
vi.mock('../../services/auditService', () => ({ auditService: { getLogs: vi.fn(async () => []) } }));
vi.mock('../../services/analyticsService', () => ({
    analyticsService: {
        trackCommerceIntentEvent: vi.fn(async () => undefined),
        trackStorageWarningIgnoredForItem: vi.fn(async () => undefined),
    },
}));
vi.mock('../../components/AppSelect', () => ({
    AppSelect: ({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> }) => (
        <select data-testid="select" value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="" />
            {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
    ),
}));

import { InventoryRegistrationModal } from '../../components/InventoryRegistrationModal';
import { useFridgeStore } from '../../store/fridgeStore';
import { InventoryFormModal } from './InventoryFormModal';

const bottle = (id: string, linkedInventoryItemId?: string) => ({
    id, reagentId: id, linkedInventoryItemId, name: 'Acetone', shelfId: 's1', template: 'A', width: 8,
    position: id === 'twin' ? 5 : 40, depthPosition: 50, isAcidic: false, isBasic: false, hCodes: [],
});
let host: HTMLDivElement;
let root: Root;
const button = (text: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(text))!;
const click = (text: string) => act(async () => { button(text).click(); });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollIntoView = () => {};
    vi.clearAllMocks();
    useFridgeStore.setState(useFridgeStore.getInitialState(), true);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
});

describe('moving an item out of a cabinet', () => {
    const moveOut = async (items: ReturnType<typeof bottle>[]) => {
        cabinet.getCabinetDetails.mockResolvedValue({
            shelves: [{ id: 's1', level: 0, dividers: [], items }],
            cabinetName: 'A', width: 5, height: 9, depth: 2, locked: false,
        });
        const onSaved = vi.fn();
        await act(async () => root.render(
            <InventoryFormModal
                isOpen
                onClose={() => {}}
                onSaved={onSaved}
                locations={[{ id: 'loc-1', name: 'Bench', icon: 'bench' }] as never}
                cabinets={[{ id: 'cab-1', name: 'A' }] as never}
                initialData={{ id: 'inv-1', _source: 'inventory', name: 'Acetone', quantity: 1, storage_type: 'cabinet', cabinet_id: 'cab-1' } as never}
            />,
        ));
        await click('inventory_storage_other');
        await act(async () => {
            document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
        await settle();
        expect(onSaved).toHaveBeenCalledTimes(1);
    };

    it('removes its own bottle from the cabinet, not a similar unlinked one', async () => {
        await moveOut([bottle('twin'), bottle('placed', 'inv-1')]);
        const saved = cabinet.saveCabinetState.mock.calls[0][1];
        expect(saved.flatMap((shelf) => shelf.items.map((item) => item.id))).toEqual(['twin']);
    });

    it('works for an item that never found room in the cabinet', async () => {
        await moveOut([]);
        expect(cabinet.saveCabinetState).not.toHaveBeenCalled();
    });
});

describe('registering a product', () => {
    const show = (onClose = () => {}, id = 'p1') => act(async () => root.render(
        <InventoryRegistrationModal isOpen onClose={onClose} product={{ id, product_name: 'Acetone', brand: 'X' } as never} />,
    ));
    const submit = () => act(async () => {
        const all = [...document.querySelectorAll('button')];
        all[all.length - 1].click();
    });

    it('does not offer the form again when only the cabinet placement failed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        cabinet.getCabinetDetails.mockResolvedValue({
            shelves: [{ id: 's1', level: 0, dividers: [], items: [] }], cabinetName: 'A', width: 5, height: 9, depth: 2, locked: false,
        });
        cabinet.saveCabinetState.mockRejectedValueOnce(new Error('offline'));
        await show();
        await click('inventory_storage_cabinet');
        await act(async () => {
            const target = [...document.querySelectorAll<HTMLSelectElement>('[data-testid="select"]')]
                .find((item) => [...item.options].some((option) => option.value === 'cab-1'))!;
            target.value = 'cab-1';
            target.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await submit();
        await settle();
        expect(inventory.createItem).toHaveBeenCalledTimes(1);
        expect(host.textContent).toContain('inventory_success');
        expect(host.textContent).toContain('inventory_registered_not_placed');
    });

    it('does not close a form opened again right after a registration', async () => {
        const onClose = vi.fn();
        await show(onClose);
        await submit();
        expect(host.textContent).toContain('inventory_success');
        await show(onClose, 'p2');
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1400)); });
        expect(onClose).not.toHaveBeenCalled();
    });
});
