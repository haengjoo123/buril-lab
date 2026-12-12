import type { TFunction } from 'i18next';
import { isReagentType, REAGENT_MODELS } from '../../utils/reagentModels';
import type { ReagentTemplateType } from '../../types/fridge';

export const INVENTORY_IMPORT_HEADER_KEYS = [
    'name',
    'brand',
    'product_number',
    'cas_number',
    'quantity',
    'capacity',
    'storage_type',
    'storage_location',
    'shelf_level',
    'shelf_section',
    'container_type',
    'manufacturer_date_type',
    'manufacturer_date',
    'received_date',
    'opened_date',
    'expiry_date',
    'memo',
] as const;

export type InventoryImportHeaderKey = (typeof INVENTORY_IMPORT_HEADER_KEYS)[number];

export const INVENTORY_IMPORT_TEMPLATE_HEADERS_KO: string[] = [
    '제조사 날짜 유형',
    '제조사 날짜',
    '입고일',
    '개봉일',
    '시약명',
    '브랜드',
    '제품번호',
    'CAS번호',
    '수량',
    '용량',
    '보관유형',
    '보관위치',
    '선반',
    '칸',
    '시약병',
    '유효기간',
    '메모',
];

interface OtherLocationOption {
    key: 'fridge' | 'freezer' | 'room_temp' | 'bench' | 'hood';
    labelKey: 'loc_fridge' | 'loc_freezer' | 'loc_room_temp' | 'loc_bench' | 'loc_hood';
    aliases: string[];
}

export const OTHER_LOCATION_OPTIONS: OtherLocationOption[] = [
    {
        key: 'fridge',
        labelKey: 'loc_fridge',
        aliases: ['냉장고', 'fridge', 'refrigerator'],
    },
    {
        key: 'freezer',
        labelKey: 'loc_freezer',
        aliases: ['냉동고', 'freezer'],
    },
    {
        key: 'room_temp',
        labelKey: 'loc_room_temp',
        aliases: ['상온보관', '상온 보관', '상온', 'room temp', 'room temperature'],
    },
    {
        key: 'bench',
        labelKey: 'loc_bench',
        aliases: ['벤치', 'bench'],
    },
    {
        key: 'hood',
        labelKey: 'loc_hood',
        aliases: ['후드', 'hood', 'fume hood'],
    },
];

export const CONTAINER_TYPE_OPTIONS = REAGENT_MODELS;

export function normalizeImportToken(value: string): string {
    return (value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9가-힣]/gi, '');
}

export function getOtherLocationOptionLabels(t: TFunction): string[] {
    return OTHER_LOCATION_OPTIONS.map((option) => String(t(option.labelKey)));
}

export function findOtherLocationOption(rawValue: string): OtherLocationOption | null {
    const normalized = normalizeImportToken(rawValue);
    if (!normalized) return null;

    return OTHER_LOCATION_OPTIONS.find((option) =>
        option.aliases.some((alias) => normalizeImportToken(alias) === normalized),
    ) || null;
}

export function getContainerTypeLabel(type: ReagentTemplateType, t: TFunction): string {
    const option = CONTAINER_TYPE_OPTIONS.find((item) => item.type === type);
    if (!option) return type;
    return `${String(t(option.labelKey))} (${type})`;
}

export function getContainerTypeOptionLabels(t: TFunction): string[] {
    return CONTAINER_TYPE_OPTIONS.map((option) => getContainerTypeLabel(option.type, t));
}

export function isAmbiguousVial(value: string): boolean {
    return value.trim().toLowerCase() === 'vial';
}

export function parseImportedContainerType(rawValue: string): ReagentTemplateType | null {
    const trimmed = (rawValue || '').trim();
    if (!trimmed) return null;

    if (isAmbiguousVial(trimmed)) return null;
    const code = (trimmed.match(/\(([a-z])\)$/i)?.[1] ?? trimmed).toUpperCase();
    if (isReagentType(code)) return code;

    // Keep old exports with an unparenthesized A–D code readable.
    const legacy = trimmed.match(/\b([ABCD])\b/i)?.[1].toUpperCase();
    if (isReagentType(legacy)) return legacy;

    const normalized = normalizeImportToken(trimmed);
    const matchedOption = CONTAINER_TYPE_OPTIONS.find((option) =>
        option.aliases.some((alias) => normalizeImportToken(alias) === normalized),
    );

    return matchedOption?.type || null;
}
