import type { Workbook as ExcelWorkbook } from 'exceljs';
import { safeSpreadsheetText } from './exportText';

type RowValue = string | number | boolean | Date | null | undefined;

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** One sheet of a report workbook. Cells are written exactly as given (no toSafeWorkbookValue). */
export interface WorkbookSheet {
    name: string;
    title?: string;
    headers: string[];
    /** Headers after this count are filled in by hand and get the orange fill; without it none do. */
    automaticHeaderCount?: number;
    rows: Array<Array<string | number>>;
    widths: number[];
}

export async function saveWorkbook(workbook: ExcelWorkbook, fileName: string): Promise<void> {
    const workbookBuffer = await workbook.xlsx.writeBuffer();
    const workbookBytes = Uint8Array.from(workbookBuffer as unknown as ArrayLike<number>);
    const { exportBlobPartAsFile } = await import('./fileExport');
    await exportBlobPartAsFile(workbookBytes.buffer, { fileName, mimeType: XLSX_MIME_TYPE });
}

function toSafeWorkbookValue(value: unknown): RowValue {
    if (value instanceof Date) return value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;

    return safeSpreadsheetText(value);
}

function fromWorkbookValue(value: unknown): unknown {
    if (value == null) return '';
    if (value instanceof Date) return value;
    if (typeof value !== 'object') return value;

    const candidate = value as {
        text?: unknown;
        result?: unknown;
        richText?: Array<{ text?: unknown }>;
        hyperlink?: unknown;
    };

    if (candidate.result != null) return fromWorkbookValue(candidate.result);
    if (candidate.text != null) return candidate.text;
    if (Array.isArray(candidate.richText)) {
        return candidate.richText.map((part) => String(part.text ?? '')).join('');
    }

    return String(value);
}

export async function downloadRowsAsXlsx(
    rows: Array<Record<string, unknown>>,
    sheetName: string,
    fileName: string,
): Promise<void> {
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const worksheet = workbook.addWorksheet(sheetName);
    const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];

    worksheet.columns = headers.map((header) => ({
        header,
        key: header,
        width: Math.max(12, Math.min(32, header.length + 4)),
    }));

    rows.forEach((row) => {
        worksheet.addRow(
            Object.fromEntries(headers.map((header) => [header, toSafeWorkbookValue(row[header])])),
        );
    });

    worksheet.getRow(1).font = { bold: true };
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];

    await saveWorkbook(workbook, fileName);
}

/** Report files: formatted sheets followed by a guide sheet. */
export async function downloadSheetWorkbook(
    built: { sheets: WorkbookSheet[]; guide: string[] },
    meta: { guideSheetName: string; fileName: string },
): Promise<void> {
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    for (const source of built.sheets) {
        const sheet = workbook.addWorksheet(source.name);
        if (source.title) {
            sheet.addRow([source.title]).font = { bold: true, size: 13 };
            sheet.addRow([]);
        }
        const automaticHeaderCount = source.automaticHeaderCount ?? source.headers.length;
        const header = sheet.addRow(source.headers);
        header.font = { bold: true };
        header.eachCell((cell, column) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: column > automaticHeaderCount ? 'FFFFF7ED' : 'FFF1F5F9' } };
            cell.alignment = { wrapText: true, vertical: 'middle' };
        });
        for (const row of source.rows) sheet.addRow(row).alignment = { wrapText: true, vertical: 'top' };
        source.widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
        sheet.views = [{ state: 'frozen', ySplit: source.title ? 3 : 1 }];
    }
    const guide = workbook.addWorksheet(meta.guideSheetName);
    built.guide.forEach((line, index) => {
        const row = guide.addRow([line]);
        if (index === 0) row.font = { bold: true, size: 13 };
        row.alignment = { wrapText: true };
    });
    guide.getColumn(1).width = 110;
    await saveWorkbook(workbook, meta.fileName);
}

export async function readFirstWorksheetRows(file: File): Promise<unknown[][]> {
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const workbookBuffer = await file.arrayBuffer();
    await workbook.xlsx.load(workbookBuffer);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) return [];

    const rows: unknown[][] = [];
    const columnCount = Math.max(worksheet.columnCount, 1);
    worksheet.eachRow({ includeEmpty: true }, (row) => {
        const values: unknown[] = [];
        for (let columnIndex = 1; columnIndex <= columnCount; columnIndex += 1) {
            values.push(fromWorkbookValue(row.getCell(columnIndex).value));
        }
        rows.push(values);
    });

    return rows;
}
