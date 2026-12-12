import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFridgeStore } from '../../store/fridgeStore';
import { DEFAULT_HEIGHT_WEIGHT, getShelfLayout, shelfWeight } from '../../utils/reagentPlacementMetrics';

interface ShelfHeightControlProps {
    disabled: boolean;
    onResult: (changed: boolean) => void;
}

const tag = (level: number) => String(level + 1).padStart(2, '0');

export function ShelfHeightControl({ disabled, onResult }: ShelfHeightControlProps) {
    const { t } = useTranslation();
    const shelves = useFridgeStore(state => state.shelves);
    const height = useFridgeStore(state => state.cabinetHeight);
    const adjust = useFridgeStore(state => state.adjustShelfHeight);
    const [selectedId, setSelectedId] = useState('');
    const layout = getShelfLayout(shelves, height);
    const index = Math.max(1, layout.findIndex(row => row.shelf.id === selectedId));
    const upper = layout[index];
    const lower = layout[index - 1];
    if (!upper || !lower) return null;

    const move = (direction: 'up' | 'down' | 'reset') => onResult(adjust(upper.shelf.id, direction));
    const button = 'flex h-10 min-w-10 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-40';
    return (
        <div className="@container flex w-full flex-wrap items-center justify-center gap-1.5 border-b border-gray-100 pb-3">
            <label className="flex w-full min-w-max items-center justify-between gap-1 text-xs font-medium text-gray-600 @min-[23rem]:flex-1 @min-[23rem]:flex-col @min-[23rem]:items-start @min-[23rem]:gap-0.5">
                {t('cabinet_shelf_height')}
                <output className="whitespace-nowrap text-2xs tabular-nums text-gray-500" aria-live="polite">
                    {lower.clearance.toFixed(2)} ↔ {upper.clearance.toFixed(2)}
                </output>
            </label>
            <select
                aria-label={t('cabinet_shelf_height')}
                value={upper.shelf.id}
                onChange={event => setSelectedId(event.target.value)}
                className="h-10 flex-1 rounded-lg border border-gray-200 bg-white px-1.5 text-xs font-medium text-gray-700 @min-[23rem]:flex-none"
            >
                {layout.slice(1).map(({ shelf }) => (
                    <option key={shelf.id} value={shelf.id}>{tag(shelf.level - 1)} ↔ {tag(shelf.level)}</option>
                ))}
            </select>
            <button type="button" className={button} disabled={disabled} onClick={() => move('up')}
                aria-label={t('cabinet_shelf_up')} title={t('cabinet_shelf_up')}>
                <ArrowUp size={17} />
            </button>
            <button type="button" className={button} disabled={disabled} onClick={() => move('down')}
                aria-label={t('cabinet_shelf_down')} title={t('cabinet_shelf_down')}>
                <ArrowDown size={17} />
            </button>
            <button type="button" className={button + ' px-2 text-xs font-medium'}
                disabled={disabled || shelves.every(s => shelfWeight(s) === DEFAULT_HEIGHT_WEIGHT)}
                onClick={() => move('reset')}>
                {t('cabinet_shelf_equal')}
            </button>
        </div>
    );
}
