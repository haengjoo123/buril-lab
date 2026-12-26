import type { TFunction } from 'i18next';
import type { Workbook } from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => ({ workbook: null as unknown }));
vi.mock('../../utils/excelFiles', () => ({ saveWorkbook: vi.fn(async (workbook: unknown) => { saved.workbook = workbook; }) }));

import { INVENTORY_IMPORT_TEMPLATE_HEADERS_KO } from './inventoryImportOptions';
import { downloadInventoryTemplateWorkbook } from './inventoryTemplateWorkbook';

describe('inventory import template', () => {
    it('puts every drop-down under the header it belongs to', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
        await downloadInventoryTemplateWorkbook({
            headers: INVENTORY_IMPORT_TEMPLATE_HEADERS_KO, t: ((key: string) => key) as unknown as TFunction, cabinetNames: ['A'],
        });
        vi.unstubAllGlobals();
        const sheet = (saved.workbook as Workbook).getWorksheet('Inventory_Template')!;
        let headerRow = 0;
        sheet.eachRow((row, number) => { if (row.getCell(1).value === '제조사 날짜 유형') headerRow = number; });
        const lists = INVENTORY_IMPORT_TEMPLATE_HEADERS_KO.flatMap((header, index) => {
            const rule = sheet.getCell(headerRow + 1, index + 1).dataValidation;
            return rule ? [[header, rule.promptTitle]] : [];
        });
        expect(lists).toEqual(['보관유형', '보관위치', '선반', '칸', '시약병'].map((header) => [header, header]));
        expect(sheet.getCell(headerRow + 1, 12).dataValidation.formulae?.[0]).toContain(`$K${headerRow + 1}="시약장"`);
    });
});
