import type { CreateInventoryInput } from '../../services/inventoryService';
import type { ReagentPlacement, ReagentTemplateType } from '../../types/fridge';
import { getWidthForTemplate } from '../../utils/guessReagentTemplate';
import { DEFAULT_MANUFACTURER_DATE_TYPE } from '../../utils/manufacturerDate';

/** Cabinet bottle for an inventory record; the store adds the id, shelf and position. */
export function placementFromInventory(
    inventoryId: string,
    input: CreateInventoryInput,
    template: ReagentTemplateType,
): Omit<ReagentPlacement, 'shelfId' | 'position' | 'depthPosition'> {
    return {
        id: '',
        reagentId: inventoryId,
        linkedInventoryItemId: inventoryId,
        name: input.name,
        width: getWidthForTemplate(template),
        template,
        isAcidic: false,
        isBasic: false,
        hCodes: [],
        notes: input.memo || undefined,
        casNo: input.cas_number || undefined,
        capacity: input.capacity || undefined,
        productNumber: input.product_number || undefined,
        brand: input.brand || undefined,
        expiryDate: input.expiry_date || undefined,
        manufacturerDateType: input.manufacturer_date_type || DEFAULT_MANUFACTURER_DATE_TYPE,
        receivedDate: input.received_date || undefined,
        openedDate: input.opened_date || undefined,
        remaining_percent: input.remaining_percent,
    };
}
