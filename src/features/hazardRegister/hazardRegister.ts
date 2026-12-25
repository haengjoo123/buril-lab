import { GHS_KO } from '../../data/ghsCodes';
import { downloadSheetWorkbook } from '../../utils/excelFiles';

/**
 * Draft chemical list for a lab's prior hazard analysis (사전유해인자위험분석).
 *
 * Built from the inventory and the GHS data the app already holds, so a lab
 * starts from its real holdings instead of a blank form. It is a draft: the
 * columns a person must judge (daily use, exposure, controls) are left empty
 * and the guide sheet says so. The official form and retention rules are set
 * by the notice in force and the institution.
 */
export interface RegisterItem {
    name: string;
    casNumber: string | null;
    brand: string | null;
    quantity: number | null;
    capacity: string | null;
    location: string;
    expiryDate: string | null;
    /** Loaded GHS data for the item's CAS number, or null when not looked up yet. */
    ghs: { hCodes: string[]; signalWord?: string | null; pictograms: string[] } | null;
    /** App hazard groups such as flammable or toxic, already translated. */
    hazardGroups: string[];
    hasSds: boolean;
    /**
     * 화학물질관리법 class names (허가·제한·금지·유해화학물질) when the lab-wide
     * lookup is on: [] for none, null while unknown. Undefined leaves the column out.
     */
    regulationClasses?: string[] | null;
}

export interface RegisterRow {
    index: number;
    name: string;
    casNumber: string;
    brand: string;
    holding: string;
    location: string;
    signalWord: string;
    hazardStatements: string;
    pictograms: string;
    hazardGroups: string;
    ghsStatus: string;
    sds: string;
    expiryDate: string;
    /** Present only when the 화학물질관리법 column is included. */
    regulation?: string;
}

export interface RegisterCopy {
    language: 'ko' | 'en';
    statusLoaded: string;
    statusNotClassified: string;
    statusNoCas: string;
    statusPending: string;
    sdsYes: string;
    sdsNo: string;
    signalDanger: string;
    signalWarning: string;
    regulationNone: string;
}

const signalText = (value: string | null | undefined, copy: RegisterCopy): string => {
    const normalized = (value ?? '').trim().toLowerCase();
    if (normalized === 'danger' || normalized === '위험') return copy.signalDanger;
    if (normalized === 'warning' || normalized === '경고') return copy.signalWarning;
    return value?.trim() ?? '';
};

/** Rows sorted by location then name; the same product in one place is listed once with a summed quantity. */
export function buildRegisterRows(items: readonly RegisterItem[], copy: RegisterCopy): RegisterRow[] {
    const merged = new Map<string, RegisterItem & { count: number; capacities: string[] }>();
    for (const item of items) {
        const key = [item.location, item.casNumber?.trim() || item.name.trim().toLowerCase(), (item.brand ?? '').toLowerCase()].join('|');
        const existing = merged.get(key);
        if (existing) {
            existing.count += item.quantity ?? 1;
            if (item.capacity) existing.capacities.push(item.capacity);
            if (item.expiryDate && (!existing.expiryDate || item.expiryDate < existing.expiryDate)) existing.expiryDate = item.expiryDate;
            existing.hasSds = existing.hasSds || item.hasSds;
        } else {
            merged.set(key, { ...item, count: item.quantity ?? 1, capacities: item.capacity ? [item.capacity] : [] });
        }
    }
    return [...merged.values()]
        .sort((left, right) => left.location.localeCompare(right.location) || left.name.localeCompare(right.name))
        .map((item, index) => {
            const codes = [...new Set(item.ghs?.hCodes ?? [])].sort();
            const statements = codes.map((code) => (copy.language === 'ko' && GHS_KO[code] ? `${code} ${GHS_KO[code]}` : code));
            const status = !item.casNumber
                ? copy.statusNoCas
                : !item.ghs ? copy.statusPending
                    : codes.length > 0 ? copy.statusLoaded : copy.statusNotClassified;
            const capacities = [...new Set(item.capacities)];
            const regulation = item.regulationClasses === undefined ? undefined
                : !item.casNumber ? copy.statusNoCas
                    : item.regulationClasses === null ? copy.statusPending
                        : item.regulationClasses.length > 0 ? [...new Set(item.regulationClasses)].join(', ') : copy.regulationNone;
            return {
                index: index + 1,
                name: item.name,
                casNumber: item.casNumber ?? '',
                brand: item.brand ?? '',
                holding: `${item.count}${capacities.length ? ` × ${capacities.join(', ')}` : ''}`,
                location: item.location,
                signalWord: signalText(item.ghs?.signalWord, copy),
                hazardStatements: statements.join('\n'),
                pictograms: [...new Set(item.ghs?.pictograms ?? [])].sort().join(', '),
                hazardGroups: item.hazardGroups.join(', '),
                ghsStatus: status,
                sds: item.hasSds ? copy.sdsYes : copy.sdsNo,
                expiryDate: item.expiryDate?.slice(0, 10) ?? '',
                ...(regulation === undefined ? {} : { regulation }),
            };
        });
}

export interface RegisterSheetCopy {
    sheetName: string;
    guideSheetName: string;
    title: (space: string, date: string) => string;
    headers: string[];
    /** Inserted after the app hazard groups column when rows carry a regulation value. */
    regulationHeader: string;
    /** Guide line explaining the regulation column, added only with it. */
    regulationGuide: string;
    manualHeaders: string[];
    guide: string[];
    fileName: (date: string) => string;
}

/**
 * The automatic columns of the list, shared with the inspection prep bundle.
 * The 화학물질관리법 column sits right after the app hazard groups (the 10th
 * automatic column) when the rows carry it.
 */
export function registerColumns(rows: readonly RegisterRow[], copy: Pick<RegisterSheetCopy, 'headers' | 'regulationHeader'>) {
    const withRegulation = rows.some((row) => row.regulation !== undefined);
    const insertRegulation = <T,>(values: T[], value: T): T[] => (
        withRegulation ? [...values.slice(0, 10), value, ...values.slice(10)] : values
    );
    return {
        withRegulation,
        headers: insertRegulation(copy.headers, copy.regulationHeader),
        widths: insertRegulation([6, 28, 13, 14, 12, 18, 8, 42, 18, 18, 12, 8, 12], 22),
        values: (row: RegisterRow): Array<string | number> => insertRegulation<string | number>([
            row.index, row.name, row.casNumber, row.brand, row.holding, row.location, row.signalWord,
            row.hazardStatements, row.pictograms, row.hazardGroups, row.ghsStatus, row.sds, row.expiryDate,
        ], row.regulation ?? ''),
    };
}

/** yyyy-mm-dd in local time. */
export const isoDate = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export async function downloadHazardRegister(rows: readonly RegisterRow[], copy: RegisterSheetCopy, meta: { space: string; date: Date }): Promise<void> {
    const date = isoDate(meta.date);
    const columns = registerColumns(rows, copy);
    await downloadSheetWorkbook({
        sheets: [{
            name: copy.sheetName,
            title: copy.title(meta.space, date),
            headers: [...columns.headers, ...copy.manualHeaders],
            automaticHeaderCount: columns.headers.length,
            rows: rows.map((row) => [...columns.values(row), ...copy.manualHeaders.map(() => '')]),
            widths: [...columns.widths, ...copy.manualHeaders.map(() => 16)],
        }],
        // The regulation note goes just before the closing "not the official form" line.
        guide: columns.withRegulation ? [...copy.guide.slice(0, -1), copy.regulationGuide, ...copy.guide.slice(-1)] : copy.guide,
    }, { guideSheetName: copy.guideSheetName, fileName: copy.fileName(date) });
}
