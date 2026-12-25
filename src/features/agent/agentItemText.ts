import type { TFunction } from 'i18next';
import type { InventoryItem } from '../../services/inventoryService';
import { formatVolumeMl } from '../wasteContainers/containerSummary';
import type { AgentContainerRow } from './agentResults';

/** One inventory record across both record kinds: a React key or a choice id. */
export function itemKey(item: InventoryItem): string {
  return `${item._source ?? 'inventory'}:${item.id}`;
}

/** Where a record is kept, in words. */
export function itemLocationLabel(item: InventoryItem, t: TFunction): string {
  if (item.storage_type === 'cabinet' && item.cabinet_name) {
    return typeof item.shelf_level === 'number'
      ? `${item.cabinet_name} · ${t('cabinet_shelf_level', { level: item.shelf_level + 1 })}`
      : item.cabinet_name;
  }
  return item.storage_location_name || t('agent_location_missing');
}

/** How full a container is, or only its volume when it has no capacity. */
export function containerAmountLabel(container: AgentContainerRow, t: TFunction): string {
  const volume = formatVolumeMl(container.totalMl);
  return container.fillPercent !== null ? t('agent_container_fill', { percent: container.fillPercent, volume }) : volume;
}
