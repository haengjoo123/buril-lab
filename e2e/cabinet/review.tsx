import { createRoot } from 'react-dom/client';
import { InventoryCsvImportModal } from '../../src/features/inventory/InventoryCsvImportModal';
import { CabinetListView } from '../../src/features/fridge/CabinetListView';
import { FridgeView } from '../../src/features/fridge/FridgeView';
import { inventoryService } from '../../src/services/inventoryService';
import { cabinetService } from '../../src/services/cabinetService';
import { useFridgeStore as store } from '../../src/store/fridgeStore';
import i18n from '../../src/locales/i18n';
import '../../src/index.css';

const tray = location.search.includes('tray');
const cabinet = { id: 'fixture', name: 'TestLab', width: 6, height: 6, depth: 3, user_id: 'fixture', created_at: '' };
const added: string[] = [];
inventoryService.createItem = async (input) => {
    added.push(input.name);
    return { ...input, id: crypto.randomUUID() } as Awaited<ReturnType<typeof inventoryService.createItem>>;
};
cabinetService.logActivity = async () => {};
store.setState({
    cabinetId: tray ? null : cabinet.id,
    loadedCabinetId: tray ? null : cabinet.id,
    cabinetWidth: 6,
    cabinetHeight: 6,
    cabinetDepth: 3,
    mode: tray ? 'PLACE' : 'VIEW',
    shelves: [{ id: 's1', level: 0, dividers: [], items: [] }],
    loadCabinet: async () => {},
    enrichReagentGHS: async () => {},
    saveCabinetStrict: async () => {},
    saveCabinet: async () => true,
});
Object.assign(window, { audit: { added, store } });
void i18n.changeLanguage('ko').then(() => {
    createRoot(document.getElementById('root')!).render(
        location.search.includes('list') ? (
            <CabinetListView onSelectCabinet={id => { location.hash = id; }} />
        ) : tray ? (
            <FridgeView cabinetId="" />
        ) : (
            <InventoryCsvImportModal
                isOpen
                items={[]}
                locations={[]}
                cabinets={[cabinet]}
                onClose={() => {}}
                onImported={() => {}}
            />
        ),
    );
});
