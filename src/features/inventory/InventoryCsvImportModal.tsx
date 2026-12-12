import React, { useMemo, useRef, useState } from 'react';
import { isInventoryImportV2Enabled } from '../../config/featureFlags';
import { InventoryImportModal } from './InventoryImportModal';
import { parseImportQuantity } from './import/normalize';
import { 
    Upload, 
    Download, 
    X, 
    AlertCircle, 
    CheckCircle2, 
    Loader2, 
    Check 
} from 'lucide-react';
import { inventoryService, type CreateInventoryInput, type InventoryItem, type StorageLocation } from '../../services/inventoryService';
import { type Cabinet, cabinetService } from '../../services/cabinetService';
import { useFridgeStore } from '../../store/fridgeStore';
import { supabase } from '../../services/supabaseClient';
import { useTranslation } from 'react-i18next';
import { AppSelect } from '../../components/AppSelect';
import type { ReagentTemplateType } from '../../types/fridge';
import { translateLocationName } from '../../utils/i18nUtils';
import { getWidthForTemplate } from '../../utils/guessReagentTemplate';
import { getShelfSectionCount, normalizeShelfDividers } from '../../utils/shelfSections';
import { parseCapacityMeasurement } from '../../utils/capacityParser';
import { normalizeExpiryDate } from '../../utils/dateValidation';
import { downloadRowsAsCsv, parseCsvText } from '../../utils/csvFiles';
import {
    DEFAULT_MANUFACTURER_DATE_TYPE,
    getManufacturerDateLabelKey,
    hasManufacturerDate,
    isManufacturerDateType,
    type ManufacturerDateType,
} from '../../utils/manufacturerDate';
import {
    INVENTORY_IMPORT_HEADER_KEYS,
    INVENTORY_IMPORT_TEMPLATE_HEADERS_KO,
    findOtherLocationOption,
    normalizeImportToken,
    parseImportedContainerType,
    getContainerTypeLabel,
    isAmbiguousVial,
} from './inventoryImportOptions';

import ReagentModelPreview from '../fridge/components/ReagentModelPreview';

interface InventoryCsvImportModalProps {
    isOpen: boolean;
    items: InventoryItem[];
    locations: StorageLocation[];
    cabinets: Cabinet[];
    onClose: () => void;
    onImported: () => void;
}

type RowStatus = 'valid' | 'invalid' | 'imported' | 'failed';

interface ParsedCsvRow {
    rowNumber: number;
    source: Record<string, string>;
    input: CreateInventoryInput | null;
    selectedTemplate?: ReagentTemplateType;
    reviewVial?: boolean;
    targetShelfLevel?: number;
    targetSectionIndex?: number;
    status: RowStatus;
    reasons: string[];
    matchedCabinetId?: string;
}

interface CabinetImportShelf {
    id: string;
    level: number;
    sectionCount: number;
}

interface CabinetImportPlacement {
    cabinetId: string;
    cabinetName: string;
    shelves: CabinetImportShelf[];
}

type CsvStep = 'upload' | 'mapping' | 'preview' | 'success';

interface RawCsvData {
    headers: string[];
    rows: Array<{ rowNumber: number; values: string[] }>;
}

type ColumnMapping = Record<string, string>;

const EXPECTED_HEADERS = [...INVENTORY_IMPORT_HEADER_KEYS];

const TEMPLATE_HEADERS_KO = [...INVENTORY_IMPORT_TEMPLATE_HEADERS_KO];

const REQUIRED_MAPPING_KEYS = ['name', 'quantity', 'storage_type', 'storage_location'] as const;
const OPTIONAL_MAPPING_KEYS = EXPECTED_HEADERS.filter(
    key => !REQUIRED_MAPPING_KEYS.includes(key as (typeof REQUIRED_MAPPING_KEYS)[number])
);

const HEADER_ALIASES: Record<string, string[]> = {
    name: ['name', '이름', '시약명'],
    brand: ['brand', '브랜드'],
    product_number: ['product_number', 'product no', 'product_no', '제품번호', 'pn'],
    cas_number: ['cas_number', 'cas', 'cas no', 'cas_no', 'cas번호', 'cas 번호'],
    quantity: ['quantity', 'qty', '수량'],
    capacity: ['capacity', '용량'],
    storage_type: ['storage_type', 'storage type', '보관유형', '보관 유형', '보관타입', '보관 타입'],
    storage_location: ['storage_location', 'storage location', '보관위치', '보관 위치', '보관장소', '보관 장소', '위치'],
    shelf_level: ['shelf_level', 'shelf level', 'shelf', '선반', '선반층', '선반 층', '층'],
    shelf_section: ['shelf_section', 'shelf section', 'section', '칸', '구역', '구획', '선반칸', '선반 칸'],
    container_type: ['container_type', 'container type', '시약병', '병종류', '병 종류', '용기종류', '용기 종류', '용기타입', '병 타입'],
    expiry_date: ['expiry_date', 'expiry', '유효기간', '만료일'],
    memo: ['memo', '메모', '비고'],
};

const normalize = (value: string) => value.trim().toLowerCase();

Object.assign(HEADER_ALIASES, {
    manufacturer_date_type: ['manufacturer_date_type', 'manufacturer date type', 'date type', '제조사 날짜 유형', '날짜 유형', '유효기한 유형'],
    manufacturer_date: ['manufacturer_date', 'manufacturer date', '제조사 날짜', '제조사일자'],
    received_date: ['received_date', 'received date', '입고일', '입고 날짜'],
    opened_date: ['opened_date', 'opened date', '개봉일', '개봉 날짜'],
});

const STORAGE_TYPE_ALIAS_MAP: Record<string, 'other' | 'cabinet'> = {
    other: 'other',
    '기타': 'other',
    '기타보관': 'other',
    '기타 보관': 'other',
    '기타위치': 'other',
    '기타 위치': 'other',
    cabinet: 'cabinet',
    '시약장': 'cabinet',
    '캐비넷': 'cabinet',
};

const parseStorageType = (raw: string): 'other' | 'cabinet' | null => {
    const normalized = normalize(raw);
    if (!normalized) return 'other';
    return STORAGE_TYPE_ALIAS_MAP[raw.trim()] || STORAGE_TYPE_ALIAS_MAP[normalized] || null;
};

const parseOptionalPositiveInteger = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const match = trimmed.match(/\d+/);
    if (!match) return null;

    const value = Number.parseInt(match[0], 10);
    return Number.isInteger(value) && value > 0 ? value : null;
};

const toIsoDate = (raw: string): string | null => {
    return normalizeExpiryDate(raw);
};

const parseManufacturerDateType = (raw: string): ManufacturerDateType | null => {
    const normalized = normalizeImportToken(raw);
    if (!normalized) return null;

    if (['expiry', 'expiration', 'exp', '유효기한', '유효기간', '만료일'].some((value) => normalizeImportToken(value) === normalized)) {
        return 'expiry';
    }
    if (['minimum shelf life', 'minimum_shelf_life', '최소 보증기한', '최소 보증기간'].some((value) => normalizeImportToken(value) === normalized)) {
        return 'minimum_shelf_life';
    }
    if (['unlabeled', 'not printed', '미표기', '없음'].some((value) => normalizeImportToken(value) === normalized)) {
        return 'unlabeled';
    }
    return isManufacturerDateType(raw) ? raw : null;
};

export const InventoryCsvImportModal: React.FC<InventoryCsvImportModalProps> = (props) => isInventoryImportV2Enabled
    ? <InventoryImportModal {...props} /> : <LegacyInventoryCsvImportModal {...props} />;

const LegacyInventoryCsvImportModal: React.FC<InventoryCsvImportModalProps> = ({
    isOpen,
    items,
    locations,
    cabinets,
    onClose,
    onImported,
}) => {
    const { t } = useTranslation();

    // Export in the import template's column layout so a list can be edited and re-imported.
    const buildRowsForExport = () => items.map((item) => {
        const shelfLabel = item.storage_type === 'cabinet' && typeof item.shelf_level === 'number'
            ? ` (${t('inventory_shelf_level', { level: Number(item.shelf_level) + 1 })})`
            : '';
        const storageLabel = item.storage_type === 'cabinet'
            ? `${item.cabinet_name || t('inventory_loc_cabinet')}${shelfLabel}`
            : (translateLocationName(item.storage_location_name || '', t) || t('inventory_loc_other'));

        return {
            [t('inventory_product_name')]: item.name || '',
            [t('inventory_brand')]: item.brand || '',
            [t('inventory_product_number')]: item.product_number || '',
            [t('inventory_cas_number')]: item.cas_number || '',
            [t('inventory_quantity')]: item.quantity ?? '',
            [t('inventory_capacity')]: item.capacity || '',
            [t('inventory_storage_type')]: item.storage_type === 'cabinet' ? t('inventory_loc_cabinet') : t('inventory_loc_other'),
            [t('inventory_storage_location')]: storageLabel,
            [t('manufacturer_date_type_label')]: t(getManufacturerDateLabelKey(item.manufacturer_date_type)),
            [t('manufacturer_date_label')]: hasManufacturerDate(item.manufacturer_date_type) ? item.expiry_date || '' : '',
            [t('inventory_received_date')]: item.received_date || '',
            [t('inventory_opened_date')]: item.opened_date || '',
            [t('inventory_memo')]: item.memo || '',
        };
    });

    const getExportDateToken = () => {
        const today = new Date();
        return `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
    };

    const handleInventoryExcelDownload = async () => {
        const { downloadRowsAsXlsx } = await import('../../utils/excelFiles');
        await downloadRowsAsXlsx(buildRowsForExport(), 'Inventory', `inventory_list_${getExportDateToken()}.xlsx`);
    };

    const handleInventoryCsvDownload = async () => {
        await downloadRowsAsCsv(buildRowsForExport(), `inventory_list_${getExportDateToken()}.csv`);
    };
    const [step, setStep] = useState<CsvStep>('upload');
    const [rawCsvData, setRawCsvData] = useState<RawCsvData | null>(null);
    const [mapping, setMapping] = useState<ColumnMapping>({});
    const validatedCabinets = useRef(new Map<string, CabinetImportPlacement>());
    const [rows, setRows] = useState<ParsedCsvRow[]>([]);
    const [isParsing, setIsParsing] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const [isTemplateDownloading, setIsTemplateDownloading] = useState(false);
    const [isDragOver, setIsDragOver] = useState(false);
    const [globalError, setGlobalError] = useState<string | null>(null);
    const [lastFileName, setLastFileName] = useState('');
    const [importProgress, setImportProgress] = useState(0);
    const [totalRowsToImport, setTotalRowsToImport] = useState(0);

    const summary = useMemo(() => {
        const validCount = rows.filter(r => r.status === 'valid').length;
        const invalidCount = rows.filter(r => r.status === 'invalid').length;
        const importedCount = rows.filter(r => r.status === 'imported').length;
        const failedCount = rows.filter(r => r.status === 'failed').length;
        return { validCount, invalidCount, importedCount, failedCount };
    }, [rows]);

    const getRowStorageDisplay = (row: ParsedCsvRow): string => {
        const parts = [row.source.storage_location || '-'];
        if (row.source.shelf_level) {
            const rawShelfLevel = row.source.shelf_level.trim();
            parts.push(/^\d+$/.test(rawShelfLevel)
                ? t('inventory_shelf_level', { level: rawShelfLevel })
                : rawShelfLevel);
        }
        if (row.source.shelf_section) {
            const rawShelfSection = row.source.shelf_section.trim();
            parts.push(/^\d+$/.test(rawShelfSection)
                ? t(
                    'inventory_shelf_section',
                    { section: rawShelfSection, defaultValue: '{{section}}번 칸' },
                )
                : rawShelfSection);
        }
        if (row.selectedTemplate) parts.push(getContainerTypeLabel(row.selectedTemplate, t));
        return parts.join(' / ');
    };

    const resetState = () => {
        setStep('upload');
        setRawCsvData(null);
        setMapping({});
        setRows([]);
        setIsDragOver(false);
        setGlobalError(null);
        setLastFileName('');
    };

    const closeModal = () => {
        if (isParsing || isImporting || isTemplateDownloading) return;
        resetState();
        onClose();
    };

    const getHeaderIndex = (headers: string[], key: string): number => {
        const aliases = HEADER_ALIASES[key] || [key];
        const normalizedHeaders = headers.map(normalize);
        for (const alias of aliases) {
            const idx = normalizedHeaders.indexOf(normalize(alias));
            if (idx >= 0) return idx;
        }
        return -1;
    };

    const buildDefaultMapping = (headers: string[]): ColumnMapping => {
        const next: ColumnMapping = {};
        EXPECTED_HEADERS.forEach((key) => {
            const idx = getHeaderIndex(headers, key);
            next[key] = idx >= 0 ? headers[idx] : '';
        });
        return next;
    };

    const valueByMapping = (values: string[], headers: string[], key: string): string => {
        const headerName = mapping[key];
        if (!headerName) return '';
        const idx = headers.findIndex((h) => h === headerName);
        if (idx < 0) return '';
        return (values[idx] || '').trim();
    };

    const matchLocationId = (rawLocation: string): string | null => {
        const matchedOption = findOtherLocationOption(rawLocation);
        if (!matchedOption) return null;

        const allowedTokens = new Set(
            [...matchedOption.aliases, String(t(matchedOption.labelKey))].map(normalizeImportToken),
        );

        const matchedLocation = locations.find((location) => {
            const translatedName = translateLocationName(location.name, t);
            return (
                allowedTokens.has(normalizeImportToken(location.name)) ||
                allowedTokens.has(normalizeImportToken(translatedName))
            );
        });

        return matchedLocation?.id || null;
    };

    const matchCabinetId = (rawCabinet: string): string | null => {
        const target = normalize(rawCabinet);
        if (!target) return null;

        const exact = cabinets.find((cab) => normalize(cab.name) === target);
        if (exact) return exact.id;

        const compact = normalizeImportToken(target);
        const fuzzy = cabinets.find((cab) => normalizeImportToken(cab.name) === compact);
        return fuzzy?.id || null;
    };

    const fetchCabinetPlacements = async (): Promise<CabinetImportPlacement[]> => {
        const cabinetIds = cabinets.map((cabinet) => cabinet.id).filter(Boolean);
        if (cabinetIds.length === 0) return [];

        const { data, error } = await supabase
            .from('cabinet_shelves')
            .select('id, cabinet_id, level, dividers')
            .in('cabinet_id', cabinetIds)
            .order('level', { ascending: true });

        if (error) throw error;

        const shelvesByCabinet = new Map<string, CabinetImportShelf[]>();
        (data || []).forEach((row) => {
            const cabinetId = String(row.cabinet_id || '');
            if (!cabinetId) return;
            const shelf: CabinetImportShelf = {
                id: String(row.id),
                level: Number(row.level) || 0,
                sectionCount: getShelfSectionCount(normalizeShelfDividers(row.dividers)),
            };
            const shelves = shelvesByCabinet.get(cabinetId) || [];
            shelves.push(shelf);
            shelvesByCabinet.set(cabinetId, shelves);
        });

        return cabinets.map((cabinet) => {
            const shelves = (shelvesByCabinet.get(cabinet.id) || [])
                .sort((a, b) => a.level - b.level);
            return {
                cabinetId: cabinet.id,
                cabinetName: cabinet.name,
                shelves,
            };
        });
    };

    const buildRow = (
        rowNumber: number,
        source: Record<string, string>,
        cabinetPlacementsById: Map<string, CabinetImportPlacement>,
        vialChoice?: 'D' | 'I',
    ): ParsedCsvRow => {
        const reasons: string[] = [];

        const name = (source.name || '').trim();
        const brand = (source.brand || '').trim();
        const productNumber = (source.product_number || '').trim();
        const casNumber = (source.cas_number || '').trim();
        const quantityRaw = (source.quantity || '').trim();
        const capacity = (source.capacity || '').trim();
        const storageTypeRaw = (source.storage_type || '').trim();
        const storageLocationRaw = (source.storage_location || '').trim();
        const shelfLevelRaw = (source.shelf_level || '').trim();
        const shelfSectionRaw = (source.shelf_section || '').trim();
        const containerTypeRaw = (source.container_type || '').trim();
        const manufacturerDateTypeRaw = (source.manufacturer_date_type || '').trim();
        const manufacturerDateRaw = (source.manufacturer_date || '').trim();
        const legacyExpiryDateRaw = (source.expiry_date || '').trim();
        const receivedDateRaw = (source.received_date || '').trim();
        const openedDateRaw = (source.opened_date || '').trim();
        const memo = (source.memo || '').trim();

        if (!name) reasons.push(t('inventory_csv_reason_name_required'));

        if (capacity && parseCapacityMeasurement(capacity).numericValue === null) {
            reasons.push(t(
                'inventory_csv_reason_capacity_invalid',
                { defaultValue: 'capacity must be a positive measurement such as 500 mL, 1 L, or 2 x 500 mL.' },
            ));
        }

        const quantity = quantityRaw ? parseImportQuantity(quantityRaw) : 1;
        if (quantity === null || !Number.isInteger(quantity) || quantity < 1) {
            reasons.push(t('inventory_csv_reason_quantity_invalid'));
        }

        const storageType = parseStorageType(storageTypeRaw);
        if (!storageType) {
            reasons.push(t('inventory_csv_reason_storage_type_invalid'));
        }

        const locationId = storageType === 'other' ? matchLocationId(storageLocationRaw) : null;
        const cabinetId = storageType === 'cabinet' ? matchCabinetId(storageLocationRaw) : null;
        if (storageType === 'other' && !locationId) reasons.push(t('inventory_csv_reason_other_location_not_found'));
        if (storageType === 'cabinet' && !cabinetId) reasons.push(t('inventory_csv_reason_cabinet_not_found'));

        const requestedShelfLevel = parseOptionalPositiveInteger(shelfLevelRaw);
        const requestedSectionIndex = parseOptionalPositiveInteger(shelfSectionRaw);
        if (shelfLevelRaw && !requestedShelfLevel) {
            reasons.push(t(
                'inventory_csv_reason_shelf_level_invalid',
                { defaultValue: '선반은 1 이상의 숫자로 입력하세요.' },
            ));
        }
        if (shelfSectionRaw && !requestedSectionIndex) {
            reasons.push(t(
                'inventory_csv_reason_shelf_section_invalid',
                { defaultValue: '칸은 1 이상의 숫자로 입력하세요.' },
            ));
        }
        if (storageType === 'other' && (shelfLevelRaw || shelfSectionRaw)) {
            reasons.push(t(
                'inventory_csv_reason_shelf_only_cabinet',
                { defaultValue: '선반/칸은 storage_type이 cabinet일 때만 입력하세요.' },
            ));
        }
        if (storageType === 'cabinet' && requestedSectionIndex && !requestedShelfLevel) {
            reasons.push(t(
                'inventory_csv_reason_section_requires_shelf',
                { defaultValue: '칸을 지정하려면 선반도 함께 입력하세요.' },
            ));
        }

        const cabinetPlacement = cabinetId ? cabinetPlacementsById.get(cabinetId) : null;
        const matchedShelf = storageType === 'cabinet' && requestedShelfLevel && cabinetPlacement
            ? cabinetPlacement.shelves.find((shelf) => shelf.level + 1 === requestedShelfLevel)
            : null;
        if (storageType === 'cabinet' && requestedShelfLevel && cabinetPlacement && !matchedShelf) {
            reasons.push(t(
                'inventory_csv_reason_shelf_level_not_found',
                { defaultValue: '선택한 시약장에 해당 선반이 없습니다.' },
            ));
        }
        if (
            storageType === 'cabinet'
            && requestedSectionIndex
            && matchedShelf
            && requestedSectionIndex > matchedShelf.sectionCount
        ) {
            reasons.push(t(
                'inventory_csv_reason_shelf_section_not_found',
                { defaultValue: '선택한 선반에 해당 칸이 없습니다.' },
            ));
        }

        const reviewVial = storageType === 'cabinet' && isAmbiguousVial(containerTypeRaw);
        const selectedTemplate = reviewVial ? vialChoice : parseImportedContainerType(containerTypeRaw);
        if (storageType === 'cabinet' && !containerTypeRaw) {
            reasons.push(t(
                'inventory_csv_reason_container_type_required_cabinet',
                { defaultValue: 'storage_type이 cabinet이면 시약병(container_type)을 선택해야 합니다.' },
            ));
        }
        if (storageType === 'cabinet' && containerTypeRaw && !selectedTemplate) {
            reasons.push(t(reviewVial ? 'inventory_csv_reason_vial_select' : 'inventory_csv_reason_container_type_invalid'));
        }
        if (storageType === 'other' && containerTypeRaw) {
            reasons.push(t(
                'inventory_csv_reason_container_type_only_cabinet',
                { defaultValue: '시약병(container_type)은 storage_type이 cabinet일 때만 입력하세요.' },
            ));
        }

        const parsedManufacturerDateType = parseManufacturerDateType(manufacturerDateTypeRaw);
        let manufacturerDateType: ManufacturerDateType = DEFAULT_MANUFACTURER_DATE_TYPE;
        if (manufacturerDateTypeRaw && !parsedManufacturerDateType) {
            reasons.push(t('inventory_csv_reason_manufacturer_date_type_invalid'));
        } else if (parsedManufacturerDateType) {
            manufacturerDateType = parsedManufacturerDateType;
        } else if (legacyExpiryDateRaw) {
            // The pre-existing expiry_date column remains backwards compatible.
            manufacturerDateType = 'expiry';
        }

        const manufacturerDateSource = manufacturerDateRaw || legacyExpiryDateRaw;
        const manufacturerDate = toIsoDate(manufacturerDateSource);
        if (manufacturerDateSource && !manufacturerDate) {
            reasons.push(t('inventory_csv_reason_manufacturer_date_invalid'));
        }
        if (manufacturerDateType === 'unlabeled' && manufacturerDateSource) {
            reasons.push(t('inventory_csv_reason_manufacturer_date_unlabeled'));
        }

        const receivedDate = toIsoDate(receivedDateRaw);
        if (receivedDateRaw && !receivedDate) {
            reasons.push(t('inventory_csv_reason_received_date_invalid'));
        }
        const openedDate = toIsoDate(openedDateRaw);
        if (openedDateRaw && !openedDate) {
            reasons.push(t('inventory_csv_reason_opened_date_invalid'));
        }

        const input: CreateInventoryInput | null = reasons.length === 0
            ? {
                name,
                brand: brand || undefined,
                product_number: productNumber || undefined,
                cas_number: casNumber || undefined,
                quantity: quantity ?? undefined,
                capacity: capacity || undefined,
                storage_type: storageType || 'other',
                storage_location_id: storageType === 'other' ? (locationId || undefined) : undefined,
                cabinet_id: storageType === 'cabinet' ? (cabinetId || undefined) : undefined,
                manufacturer_date_type: manufacturerDateType,
                expiry_date: manufacturerDate || undefined,
                received_date: receivedDate || undefined,
                opened_date: openedDate || undefined,
                memo: memo || undefined,
            }
            : null;

        return {
            rowNumber,
            source,
            input,
            selectedTemplate: selectedTemplate || undefined,
            reviewVial,
            targetShelfLevel: matchedShelf ? matchedShelf.level : undefined,
            targetSectionIndex: matchedShelf && requestedSectionIndex ? requestedSectionIndex : undefined,
            status: reasons.length === 0 ? 'valid' : 'invalid',
            reasons,
            matchedCabinetId: cabinetId || undefined,
        };
    };

    const handleTemplateDownload = async () => {
        if (isTemplateDownloading) return;
        setIsTemplateDownloading(true);
        setGlobalError(null);
        try {
            const cabinetPlacements = await fetchCabinetPlacements();
            const { downloadInventoryTemplateWorkbook } = await import('./inventoryTemplateWorkbook');
            await downloadInventoryTemplateWorkbook({
                headers: TEMPLATE_HEADERS_KO,
                t,
                cabinetNames: cabinets.map((cabinet) => cabinet.name.trim()).filter(Boolean),
                cabinetPlacements: cabinetPlacements.map((cabinet) => ({
                    cabinetName: cabinet.cabinetName,
                    shelves: cabinet.shelves.map((shelf) => ({
                        level: shelf.level,
                        sectionCount: shelf.sectionCount,
                    })),
                })),
            });
        } catch (error) {
            console.error('Failed to download inventory template:', error);
            setGlobalError(t('inv_err_template_download'));
        } finally {
            setIsTemplateDownloading(false);
        }
        /*
        const XLSX = await import('xlsx');
        // Create headers
        const headers = TEMPLATE_HEADERS_KO;
        
        // Create sample rows with guidance
        const data = [
            ['# ' + t('inventory_csv_template_guide_title')],
            ['# ' + t('inventory_csv_template_guide_1')],
            ['# ' + t('inventory_csv_template_guide_2')],
            ['# ' + t('inventory_csv_template_guide_3')],
            ['# ' + t('inventory_csv_template_guide_4_other')],
            ['# ' + t('inventory_csv_template_guide_4_cabinet')],
            ['# ' + t('inventory_csv_template_guide_5')],
            [''], // Spacer
            ['# ' + t('inventory_csv_template_input_area')],
            headers,
            ['Acetone', 'Sigma', 'A123', '67-64-1', '1', '500mL', '기타', '냉장고', '2026-12-31', '샘플 메모'],
            ['Ethanol', 'Daejung', 'E100', '64-17-5', '2', '1L', '기타', '냉장고', '', ''],
            ['HCl', 'Junsei', 'HCL500', '7647-01-0', '1', '500mL', '시약장', 'A421', '', '시약장 테스트'],
        ];

        // Create worksheet
        const worksheet = XLSX.utils.aoa_to_sheet(data);
        
        // Optional: Add some styling or info columns if needed, but keeping it simple for now
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory_Template');

        // Write file
        XLSX.writeFile(workbook, 'inventory_import_template.xlsx');
        */
    };

    const parseImportFile = async (file: File) => {
        const lowerName = file.name.toLowerCase();
        const isExcel = lowerName.endsWith('.xlsx');
        const isCsv = lowerName.endsWith('.csv') || file.type === 'text/csv';

        if (!isExcel && !isCsv) {
            setGlobalError(t('inventory_csv_error_only_csv'));
            return;
        }

        setIsParsing(true);
        setGlobalError(null);
        setRows([]);
        setLastFileName(file.name);

        try {
            const jsonData = isCsv
                ? parseCsvText(await file.text())
                : await (async () => {
                    const { readFirstWorksheetRows } = await import('../../utils/excelFiles');
                    return readFirstWorksheetRows(file);
                })();
            
            if (jsonData.length < 1) {
                setGlobalError(t('inventory_csv_error_no_usable_rows'));
                return;
            }

            // Find header row by matching aliases
            let headerRowIndex = 0;
            let maxMatches = -1;
            const rowsToSearch = Math.min(jsonData.length, 64); // Include the illustrated template and its guide rows
            
            for (let i = 0; i < rowsToSearch; i++) {
                const row = jsonData[i];
                if (!Array.isArray(row)) continue;
                
                let matchCount = 0;
                row.forEach(cell => {
                    const cellVal = normalize(String(cell || ''));
                    if (!cellVal) return;
                    
                    // Check if this cell matches any recognized header alias
                    for (const key in HEADER_ALIASES) {
                        if (HEADER_ALIASES[key].some(alias => normalize(alias) === cellVal)) {
                            matchCount++;
                            break;
                        }
                    }
                });

                // The row with the most recognizable header keywords is the winner
                // Minimum 2 matches to avoid accidental matches in instruction text
                if (matchCount > maxMatches && matchCount >= 2) {
                    maxMatches = matchCount;
                    headerRowIndex = i;
                }
            }

            const headerRow = Array.isArray(jsonData[headerRowIndex]) ? jsonData[headerRowIndex] : [];
            const headers = headerRow.map(h => String(h || '').trim());
            const rawRows: Array<{ rowNumber: number; values: string[] }> = [];
            
            for (let i = headerRowIndex + 1; i < jsonData.length; i += 1) {
                const row = jsonData[i];
                if (!Array.isArray(row)) continue;
                // Skip empty rows
                if (row.every((cell: unknown) => !cell)) continue;
                
                const values = row.map((v: unknown) => {
                    if (v instanceof Date) {
                        const y = v.getFullYear();
                        const m = String(v.getMonth() + 1).padStart(2, '0');
                        const d = String(v.getDate()).padStart(2, '0');
                        return `${y}-${m}-${d}`;
                    }
                    return String(v ?? '').trim();
                });

                rawRows.push({
                    rowNumber: i + 1,
                    values,
                });
            }

            setRawCsvData({ headers, rows: rawRows });
            setMapping(buildDefaultMapping(headers));
            setStep('mapping');
        } catch (error) {
            console.error('Failed to parse file:', error);
            setGlobalError(t('inventory_csv_error_parse_failed'));
        } finally {
            setIsParsing(false);
        }
    };

    // Rename for usage consistency
    const parseCsvFile = parseImportFile;

    const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        await parseCsvFile(file);
        event.target.value = '';
    };

    const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        if (isParsing || isImporting) return;
        setIsDragOver(true);
    };

    const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        if (isParsing || isImporting) return;
        setIsDragOver(false);
    };

    const handleDrop = async (event: React.DragEvent<HTMLElement>) => {
        event.preventDefault();
        if (isParsing || isImporting) return;
        setIsDragOver(false);

        const droppedFile = event.dataTransfer.files?.[0];
        if (!droppedFile) return;

        await parseCsvFile(droppedFile);
    };

    const handleRunValidation = async () => {
        if (!rawCsvData) return;

        const required = ['name', 'quantity', 'storage_type', 'storage_location'];
        const missingRequired = required.filter((key) => !mapping[key]);
        if (missingRequired.length > 0) {
            setGlobalError(t('inventory_csv_error_missing_required_mapping', { columns: missingRequired.join(', ') }));
            return;
        }

        setIsParsing(true);
        try {
            const cabinetPlacements = await fetchCabinetPlacements();
            const cabinetPlacementsById = new Map(cabinetPlacements.map((cabinet) => [cabinet.cabinetId, cabinet]));
            validatedCabinets.current = cabinetPlacementsById;
            const parsedRows: ParsedCsvRow[] = rawCsvData.rows.map(({ rowNumber, values }) => {
                const source: Record<string, string> = {};
                EXPECTED_HEADERS.forEach((key) => {
                    source[key] = valueByMapping(values, rawCsvData.headers, key);
                });
                return buildRow(rowNumber, source, cabinetPlacementsById);
            });

            setRows(parsedRows);
            setGlobalError(null);
            setStep('preview');
        } catch (error) {
            console.error('Failed to validate import rows:', error);
            setGlobalError(t(
                'inventory_csv_error_cabinet_positions_failed',
                { defaultValue: '시약장 선반/칸 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' },
            ));
        } finally {
            setIsParsing(false);
        }
    };

    const chooseVial = (rowNumber: number, choice: 'D' | 'I') => {
        if (isImporting) return;
        // Revalidate the original source so choosing a bottle cannot clear other errors.
        setRows(current => current.map(row =>
            row.rowNumber === rowNumber && row.reviewVial && row.status !== 'imported' && row.status !== 'failed'
                ? buildRow(rowNumber, row.source, validatedCabinets.current, choice)
                : row,
        ));
    };

    const handleImportValidRows = async () => {
        if (isImporting) return;
        const validRows = rows.filter(row => row.status === 'valid' && row.input);
        if (validRows.length === 0) return;

        setIsImporting(true);
        setImportProgress(0);
        setTotalRowsToImport(validRows.length);
        setGlobalError(null);

        let importedCount = 0;
        const nextRows = [...rows];

        for (let i = 0; i < validRows.length; i++) {
            const row = validRows[i];
            setImportProgress(i);
            try {
                const input = row.input as CreateInventoryInput;
                if (input.storage_type === 'cabinet' && !row.selectedTemplate) {
                    throw new Error(t('inventory_csv_reason_container_type_invalid'));
                }
                const created = await inventoryService.createItem(input);
                if (!created) {
                    throw new Error(t('inventory_csv_error_create_empty_result'));
                }

                if (input.storage_type === 'cabinet' && input.cabinet_id && row.selectedTemplate) {
                    const template = row.selectedTemplate;
                    const width = getWidthForTemplate(template);
                    const store = useFridgeStore.getState();
                    await store.loadCabinet(input.cabinet_id);
                    const targetShelf = typeof row.targetShelfLevel === 'number'
                        ? useFridgeStore.getState().shelves.find((shelf) => shelf.level === row.targetShelfLevel)
                        : null;
                    if (typeof row.targetShelfLevel === 'number' && !targetShelf) {
                        await inventoryService.deleteItem({ ...created, _source: 'inventory' });
                        throw new Error(t(
                            'inventory_csv_error_shelf_changed',
                            { defaultValue: '지정한 선반을 현재 시약장에서 찾을 수 없습니다. 템플릿을 다시 내려받아 확인해 주세요.' },
                        ));
                    }
                    const placed = useFridgeStore.getState().autoPlaceReagent({
                        id: '',
                        reagentId: created.id,
                        linkedInventoryItemId: created.id,
                        name: input.name,
                        width,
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
                    }, targetShelf ? {
                        shelfId: targetShelf.id,
                        sectionIndex: row.targetSectionIndex,
                    } : undefined);
                    if (!placed) {
                        await inventoryService.deleteItem({ ...created, _source: 'inventory' });
                        throw new Error(t('inventory_csv_error_no_cabinet_space'));
                    }
                    try {
                        await persistLoadedCabinetStateStrict(input.cabinet_id);
                    } catch (persistError) {
                        await rollbackPlacedItem(input.cabinet_id, placed.itemId);
                        await inventoryService.deleteItem({ ...created, _source: 'inventory' });
                        throw new Error(t('inventory_csv_error_cabinet_sync_failed_with_reason', { reason: toReasonText(persistError, t) }));
                    }
                    cabinetService.logActivity(input.cabinet_id, 'add', input.name, t('inventory_csv_log_reason'), input.memo || undefined)
                        .catch(console.error);
                }

                const idx = nextRows.findIndex(r => r.rowNumber === row.rowNumber);
                if (idx >= 0) {
                    nextRows[idx] = { ...nextRows[idx], status: 'imported', reasons: [] };
                }
                importedCount += 1;
            } catch (error) {
                console.error('Failed to import CSV row:', row.rowNumber, error);
                const idx = nextRows.findIndex(r => r.rowNumber === row.rowNumber);
                if (idx >= 0) {
                    nextRows[idx] = {
                        ...nextRows[idx],
                        status: 'failed',
                        reasons: [toReasonText(error, t)],
                    };
                }
            }
            setImportProgress(i + 1);
        }

        setRows(nextRows);
        setIsImporting(false);

        const allSucceeded = validRows.every((vRow) => {
            const finished = nextRows.find(nr => nr.rowNumber === vRow.rowNumber);
            return finished?.status === 'imported';
        });

        const pendingReview = nextRows.some(row => row.reviewVial && row.status !== 'imported');
        if (allSucceeded && importedCount > 0 && !pendingReview) {
            setStep('success');
            setTimeout(() => {
                onClose();
                onImported();
            }, 1500);
        } else if (importedCount > 0) {
            onImported();
        }
    };

    if (!isOpen) return null;

    return (
        <div className="adaptive-overlay fixed inset-0 z-[220] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={closeModal} />
            <div className="relative bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-5xl max-h-[92vh] border border-slate-200 dark:border-slate-800 flex flex-col overflow-y-auto">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">{t('inventory_csv_title')}</h2>
                    <button
                        onClick={closeModal}
                        disabled={isParsing || isImporting || isTemplateDownloading}
                        className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {isImporting && (
                    <div className="absolute inset-0 z-[230] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md flex flex-col items-center justify-center p-8 text-center animate-in fade-in duration-300">
                        <div className="w-16 h-16 mb-6 relative">
                            <div className="absolute inset-0 border-4 border-slate-100 dark:border-slate-800 rounded-full" />
                            <div 
                                className="absolute inset-4 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"
                            />
                            <div className="absolute inset-0 flex items-center justify-center">
                                <span className="text-xs font-bold text-blue-600">{Math.round((importProgress / totalRowsToImport) * 100)}%</span>
                            </div>
                        </div>
                        
                        <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-2">
                            {t('inventory_csv_importing_title')}
                        </h3>
                        <p className="max-w-md text-slate-600 dark:text-slate-400 text-sm mb-6">
                            {totalRowsToImport > 10
                                ? t('inventory_csv_importing_desc_bulk')
                                : t('inventory_csv_importing_desc_short')}
                        </p>
                        
                        <div className="w-full max-w-xs bg-slate-100 dark:bg-slate-800 rounded-full h-2 mb-3 overflow-hidden">
                            <div 
                                className="bg-blue-600 h-full transition-all duration-300 ease-out fill-mode-forwards"
                                style={{ width: `${(importProgress / totalRowsToImport) * 100}%` }}
                            />
                        </div>
                        
                        <div className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                            {t('inventory_csv_importing_progress', { current: importProgress, total: totalRowsToImport })}
                        </div>
                    </div>
                )}

                {step === 'success' && (
                    <div className="absolute inset-0 z-[240] bg-white dark:bg-slate-900 flex flex-col items-center justify-center p-8 text-center animate-in fade-in zoom-in duration-300">
                        <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/30 rounded-full flex items-center justify-center mb-6">
                            <Check className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
                        </div>
                        <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">
                            {t('inventory_csv_registration_complete')}
                        </h3>
                        <p className="text-slate-600 dark:text-slate-400">
                            {t('inventory_csv_summary_imported', { count: totalRowsToImport })}
                        </p>
                    </div>
                )}

                {(() => {
                    const isBusy = isParsing || isImporting || isTemplateDownloading;
                    const fileInput = (
                        <input
                            type="file"
                            accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                            className="sr-only"
                            onChange={handleFileChange}
                            disabled={isBusy}
                        />
                    );
                    const templateLink = (
                        <button
                            type="button"
                            onClick={handleTemplateDownload}
                            disabled={isBusy}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-600 underline-offset-4 hover:text-emerald-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-300 dark:hover:text-emerald-300"
                        >
                            {isTemplateDownloading
                                ? <Loader2 className="h-4 w-4 animate-spin" />
                                : <Download className="h-4 w-4" />}
                            {t('inventory_csv_template_link')}
                        </button>
                    );
                    const exportLinkClass = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-500 underline-offset-4 hover:text-emerald-700 hover:underline disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-400 dark:hover:text-emerald-300';
                    const exportLinks = items.length > 0 ? (
                        <>
                            <button type="button" onClick={() => void handleInventoryExcelDownload()} disabled={isBusy} className={exportLinkClass}>
                                {t('inventory_excel_download')}
                            </button>
                            <button type="button" onClick={() => void handleInventoryCsvDownload()} disabled={isBusy} className={exportLinkClass}>
                                {t('inventory_csv_download')}
                            </button>
                        </>
                    ) : null;

                    if (!rawCsvData) {
                        // First view: one obvious place to drop or pick the file.
                        return (
                            <div className="px-5 py-5">
                                {isParsing ? (
                                    <div className="flex min-h-[220px] items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 text-sm text-slate-500 dark:border-slate-700">
                                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                        {t('inventory_csv_parsing')}
                                    </div>
                                ) : (
                                    <label
                                        onDragOver={handleDragOver}
                                        onDragLeave={handleDragLeave}
                                        onDrop={handleDrop}
                                        className={`flex min-h-[220px] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 text-center transition-colors focus-within:ring-2 focus-within:ring-emerald-500 ${isDragOver
                                            ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-300'
                                            : 'border-slate-300 bg-slate-50 text-slate-600 hover:border-emerald-300 hover:bg-emerald-50/50 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300 dark:hover:border-emerald-700'
                                            }`}
                                    >
                                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg shadow-emerald-600/20">
                                            <Upload className="h-6 w-6" />
                                        </span>
                                        <span className="text-base font-bold">
                                            {isDragOver ? t('inventory_csv_drop_here') : t('inventory_csv_upload')}
                                        </span>
                                        {fileInput}
                                    </label>
                                )}
                                <div className="mt-3 flex flex-wrap justify-center gap-x-1">{templateLink}{exportLinks}</div>
                            </div>
                        );
                    }

                    return (
                        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                            {lastFileName && (
                                <span className="min-w-0 truncate text-sm font-semibold text-slate-700 dark:text-slate-200">
                                    {lastFileName}
                                </span>
                            )}
                            <label className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 ${isBusy ? 'pointer-events-none opacity-60' : ''}`}>
                                <Upload className="h-4 w-4" />
                                {t('inventory_csv_change_file')}
                                {fileInput}
                            </label>
                            <div className="ml-auto">{templateLink}</div>
                        </div>
                    );
                })()}

                {step === 'mapping' && rawCsvData && (
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 px-4 py-3">
                            <div className="text-sm font-bold text-slate-700 dark:text-slate-100">
                                {t('inventory_csv_mapping_title')}
                            </div>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                                {t('inventory_csv_mapping_desc')}
                            </p>
                        </div>

                        <div className="mt-4">
                            <div className="text-xs font-bold text-rose-600 dark:text-rose-400 mb-2">{t('inventory_csv_mapping_required')}</div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {REQUIRED_MAPPING_KEYS.map((key) => (
                                    <label key={key} className="rounded-lg border-2 border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 px-3 py-2 flex flex-col gap-1">
                                        <span className="text-xs font-bold text-slate-700 dark:text-slate-100">
                                            {key} <span className="text-rose-500">*</span>
                                        </span>
                                        <AppSelect
                                            value={mapping[key] || ''}
                                            onChange={(value) => setMapping((prev) => ({ ...prev, [key]: value }))}
                                            options={[
                                                { value: '', label: '(none)' },
                                                ...rawCsvData.headers.map((header) => ({ value: header, label: header })),
                                            ]}
                                            size="sm"
                                            buttonClassName="border-rose-200 dark:border-rose-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                                        />
                                    </label>
                                ))}
                            </div>
                        </div>

                        <div className="mt-4">
                            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">{t('inventory_csv_mapping_optional')}</div>
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                                {OPTIONAL_MAPPING_KEYS.map((key) => (
                                <label key={key} className="flex flex-col gap-1">
                                    <span className="text-2xs text-slate-500 dark:text-slate-400">{key}</span>
                                    <AppSelect
                                        value={mapping[key] || ''}
                                        onChange={(value) => setMapping((prev) => ({ ...prev, [key]: value }))}
                                        options={[
                                            { value: '', label: '(none)' },
                                            ...rawCsvData.headers.map((header) => ({ value: header, label: header })),
                                        ]}
                                        size="sm"
                                        buttonClassName="border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                                    />
                                </label>
                            ))}
                            </div>
                        </div>

                        <div className="mt-3 flex justify-end">
                            <button
                                onClick={handleRunValidation}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white"
                            >
                                {t('inventory_csv_run_validation')}
                            </button>
                        </div>
                    </div>
                )}

                {rows.length > 0 && (
                    <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap gap-3">
                        <span>{t('inventory_csv_summary_valid', { count: summary.validCount })}</span>
                        <span>{t('inventory_csv_summary_invalid', { count: summary.invalidCount })}</span>
                        <span>{t('inventory_csv_summary_imported', { count: summary.importedCount })}</span>
                        <span>{t('inventory_csv_summary_failed', { count: summary.failedCount })}</span>
                    </div>
                )}

                {globalError && (
                    <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm inline-flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        {globalError}
                    </div>
                )}

                {rawCsvData && ((step === 'preview' && rows.length > 0) || isParsing) && (
                <div className="px-5 py-4">
                    {isParsing ? (
                        <div className="min-h-[160px] flex items-center justify-center text-slate-500">
                            <Loader2 className="w-5 h-5 animate-spin mr-2" />
                            {t('inventory_csv_parsing')}
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[760px] text-xs border-collapse">
                                <thead>
                                    <tr className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_row')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_name')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_qty')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_type')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_storage')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_status')}</th>
                                        <th className="text-left px-2 py-2 border border-slate-200 dark:border-slate-700">{t('inventory_csv_table_reason')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row) => (
                                        <tr key={row.rowNumber} className="text-slate-700 dark:text-slate-200">
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">{row.rowNumber}</td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">{row.source.name || '-'}</td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">{row.source.quantity || '-'}</td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">{row.source.storage_type === 'cabinet' ? t('inventory_loc_cabinet') : row.source.storage_type === 'other' ? t('inventory_loc_other') : row.source.storage_type || '-'}</td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">{getRowStorageDisplay(row)}</td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">
                                                {row.status === 'imported' ? (
                                                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                                                        <CheckCircle2 className="w-3 h-3" />
                                                        {t('inventory_csv_status_imported')}
                                                    </span>
                                                ) : getStatusLabel(row.status, t)}
                                            </td>
                                            <td className="px-2 py-2 border border-slate-200 dark:border-slate-700">
                                                {row.reasons.length > 0 ? row.reasons.join(' · ') : '-'}
                                                {row.reviewVial && row.status !== 'imported' && row.status !== 'failed' && (
                                                    <div className="mt-1.5 flex gap-2">
                                                        {(['D', 'I'] as const).map(type => (
                                                            <button
                                                                type="button"
                                                                key={type}
                                                                disabled={isImporting}
                                                                aria-pressed={row.selectedTemplate === type}
                                                                onClick={() => chooseVial(row.rowNumber, type)}
                                                                className="flex w-24 flex-col items-center gap-1 rounded-lg border border-slate-200 p-1.5 text-center hover:border-blue-400 aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-800"
                                                            >
                                                                <ReagentModelPreview type={type} width={44} height={48} />
                                                                {getContainerTypeLabel(type, t)}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
                )}

                <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                    <button
                        onClick={closeModal}
                        disabled={isImporting || isParsing}
                        className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold"
                    >
                        {t('btn_close')}
                    </button>
                    {step === 'preview' && rows.length > 0 && (
                        <button
                            onClick={handleImportValidRows}
                            disabled={isImporting || isParsing || summary.validCount === 0}
                            className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-2"
                        >
                            {isImporting && <Loader2 className="w-4 h-4 animate-spin" />}
                            {t('inventory_csv_import_valid_only')}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

async function persistLoadedCabinetStateStrict(expectedCabinetId: string): Promise<void> {
    const state = useFridgeStore.getState();
    if (!state.cabinetId || state.cabinetId !== expectedCabinetId) {
        throw new Error('cabinet state mismatch');
    }
    await useFridgeStore.getState().saveCabinetStrict();
}

async function rollbackPlacedItem(cabinetId: string, placedItemId: string): Promise<void> {
    const store = useFridgeStore.getState();
    await store.loadCabinet(cabinetId);
    store.removeReagent(placedItemId);
    await persistLoadedCabinetStateStrict(cabinetId);
}

function toReasonText(error: unknown, t: (key: string, options?: Record<string, unknown>) => string): string {
    if (error instanceof Error && error.message) return error.message;
    return t('inventory_csv_error_create_failed');
}

function getStatusLabel(status: RowStatus, t: (key: string) => string): string {
    if (status === 'valid') return t('inventory_csv_status_valid');
    if (status === 'invalid') return t('inventory_csv_status_invalid');
    if (status === 'failed') return t('inventory_csv_status_failed');
    return status;
}
