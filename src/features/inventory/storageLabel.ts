import type { TFunction } from 'i18next';
import type { InventoryItem } from '../../services/inventoryService';
import { translateLocationName } from '../../utils/i18nUtils';

/** Where an item is kept, as written on labels, in stocktaking and in exported lists. */
export function formatStorageLabel(
    item: Pick<InventoryItem, 'storage_type' | 'cabinet_name' | 'shelf_level' | 'storage_location_name'>,
    t: TFunction,
): string {
    if (item.storage_type !== 'cabinet') {
        return translateLocationName(item.storage_location_name || '', t) || t('inventory_loc_other');
    }
    const shelf = typeof item.shelf_level === 'number'
        ? ` (${t('inventory_shelf_level', { level: Number(item.shelf_level) + 1 })})`
        : '';
    return `${item.cabinet_name || t('inventory_loc_cabinet')}${shelf}`;
}
