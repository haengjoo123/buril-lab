// Isolated, real import UI and store. No production secrets, tables or services.
import { checkCabinetPreviews } from './checkPreviews.mjs';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { build, preview } from 'vite';
import ExcelJS from 'exceljs';
import { mkdir } from 'node:fs/promises';

const out = 'output/playwright/cabinet';
const dir = out + '/internal/' + (process.env.CABINET_BUILD_DIR || 'review');
const configFile = 'e2e/adaptive/vite.config.ts';
await mkdir(out, { recursive: true });
if (!process.env.REUSE_CABINET_BUILD) {
    await build({
        configFile,
        logLevel: 'error',
        build: { outDir: dir, rollupOptions: { input: 'e2e/cabinet/review.html' } },
    });
}
const server = await preview({ configFile, build: { outDir: dir }, preview: { host: '127.0.0.1', port: 4333 } });
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
const url = server.resolvedUrls.local[0] + 'e2e/cabinet/review.html';
const errors = [];
page.setDefaultTimeout(12000);
page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.message);
});
page.on('response', (res) => {
    if (res.status() >= 400) console.log(res.status(), new URL(res.url()).pathname);
});
page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text().slice(0, 200));
});
await page.route('**/rest/v1/audit_logs*', route => route.fulfill({ json: [] }));
await page.route('**/rest/v1/cabinet_shelves*', (route) =>
    route.fulfill({ json: [{ id: 's1', cabinet_id: 'fixture', level: 0, dividers: [] }] }),
);
const button = (name) => page.getByRole('button', { name });
const validate = async (data) => {
    await page.locator('input[type=file]').first().setInputFiles(data);
    await button(/매핑 적용/).click();
    await button('유효한 행만 등록').waitFor();
};
try {
    await page.goto(url);
    await button(/템플릿 받기/).waitFor();
    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 18000 }),
        button(/템플릿 받기/).click(),
    ]);
    const xlsx = out + '/internal/template.xlsx';
    await download.saveAs(xlsx);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(xlsx);
    const sheet = workbook.getWorksheet('Inventory_Template');
    assert.equal(sheet.getImages().length, 10);
    assert.equal(workbook.getWorksheet('_lists').getCell('C10').value, '시약 키트 상자 (K)');
    assert.equal(await page.locator('canvas').count(), 0);
    await validate(xlsx);
    await page
        .getByText(/갈색병 \(A\)/)
        .first()
        .waitFor();
    console.log('Workbook contains 10 renders and imports its own sample row');
    await page.reload();
    const data = [
        'name,quantity,storage_type,storage_location,container_type',
        'Rack,1,cabinet,TestLab,J',
        'Kit,1,cabinet,TestLab,K',
        'Small,1,cabinet,TestLab,Sample Vial',
        'Legacy,1,cabinet,TestLab,D',
        'First,1,cabinet,TestLab,vial',
        'Second,1,cabinet,TestLab,VIAL',
        'Invalid,0,cabinet,TestLab,vial',
    ].join('\n');
    await validate({ name: 'cases.csv', mimeType: 'text/csv', buffer: Buffer.from(data) });
    const row = (name) => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await row('First')
        .getByText(/어떤 용기/)
        .waitFor();
    assert.equal(await page.locator('img').count(), 6);
    await button('유효한 행만 등록').click();
    await row('Legacy').getByText('등록 완료').waitFor();
    await row('First')
        .getByRole('button', { name: /시료 바이알/ })
        .click();
    await row('Invalid')
        .getByRole('button', { name: /사각병/ })
        .click();
    await row('Invalid')
        .getByText(/수량\(quantity\)/)
        .waitFor();
    await page.screenshot({ path: out + '/import.png', fullPage: true });
    await row('Second')
        .getByRole('button', { name: /사각병/ })
        .click();
    await button('유효한 행만 등록').click();
    await row('Second').getByText('등록 완료').waitFor();
    const result = await page.evaluate(() => ({
        names: window.audit.added,
        items: Object.fromEntries(
            window.audit.store.getState().shelves.flatMap((s) => s.items.map((i) => [i.name, i.template])),
        ),
    }));
    assert.deepEqual(result.names, ['Rack', 'Kit', 'Small', 'Legacy', 'First', 'Second']);
    assert.deepEqual(result.items, { Rack: 'J', Kit: 'K', Small: 'I', Legacy: 'D', First: 'I', Second: 'D' });
    assert.equal(await button('유효한 행만 등록').isDisabled(), true);
    console.log('Partial import, independent choices, other errors, single linked placements passed', result);
    await page.goto(url + '?tray');
    await button('시약 선택창 보기').click();
    await page.locator('img[src*="/models/reagents/"]').nth(9).waitFor({ state: 'attached' });
    await page.waitForTimeout(1300);
    assert.equal(await page.locator('canvas').count(), 1);
    await page.screenshot({ path: out + '/tray.png' });
    await button('다음 용기 보기').click();
    await page.waitForTimeout(550);
    await page.screenshot({ path: out + '/tray-more.png' });
    await button('시료 바이알').last().click();
    assert.equal(await page.evaluate(() => window.audit.store.getState().draggedTemplate?.type), 'I');
    assert.deepEqual(errors, []);
    console.log('10 tray models, single canvas, vial selection passed');
    await page.route('**/api/reagents/cas-resolve', route => {
        const { items } = route.request().postDataJSON();
        return route.fulfill({ json: { items: items.map(({ id, name }) => ({
            id, status: 'no_match', matchedInput: name, confidence: 'low', evidence: [], sources: [],
        })) } });
    });
    await page.route('**/api/ai/scan-label', (route) =>
        route.fulfill({
            json: {
                success: true,
                name: 'Sample',
                suggestedContainerType: null,
                reviewRequired: true,
                reviewReasons: ['containerType'],
            },
        }),
    );
    await page.reload();
    await button('시약 선택창 보기').click();
    await button('스캔').click();
    await page.locator('input[type=file]').last().setInputFiles('public/models/reagents/sample-vial.png');
    const place = page.getByRole('button', { name: '자동 배치', exact: true });
    await place.waitFor();
    assert.ok(await place.isDisabled());
    const review = page
        .locator('button[aria-pressed]')
        .filter({ has: page.locator('img[src*="sample-vial"]') })
        .last();
    await review.click();
    assert.ok(await place.isEnabled());
    await page.screenshot({ path: out + '/photo.png' });
    await place.click();
    await page.waitForFunction(() => window.audit.store.getState().shelves[0].items[0]?.template === 'I');
    await page.evaluate(() => {
        const store = window.audit.store;
        const id = store.getState().shelves[0].items[0].id;
        store.setState({ selectedReagentId: id, mode: 'EDIT', highlightedItemId: null });
    });
    const rack = page.getByRole('button', { name: '튜브 랙', exact: true }).last();
    await rack.click();
    assert.equal(await rack.getAttribute('aria-pressed'), 'true');
    await page.screenshot({ path: out + '/edit.png' });
    assert.deepEqual(errors, []);
    console.log('Manual scan review required and confirmed as I, edit panel accepts J');

    await page.reload();
    await page.getByRole('radio', { name: '편집', exact: true }).click();
    await button('편집 패널 보기').click();
    await button('선반 추가').click();
    const weights = () => page.evaluate(() => window.audit.store.getState().shelves.map(s => s.heightWeight ?? 100));
    await button('선반 올리기').click();
    assert.deepEqual(await weights(), [110, 90]);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: out + '/height-edit.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await button('되돌리기').first().click();
    assert.deepEqual(await weights(), [100, 100]);
    await button('선반 내리기').click();
    assert.deepEqual(await weights(), [90, 110]);
    await button('선반 추가').click();
    const select = page.getByRole('combobox', { name: '선반 높이' });
    await select.selectOption({ index: 1 });
    await button('선반 올리기').click();
    assert.deepEqual(await weights(), [90, 120, 90]);
    await page.waitForTimeout(1600);
    const canvas = await page.locator('canvas').boundingBox();
    const panel = await button('선반 올리기').boundingBox();
    assert.ok(canvas && panel && canvas.height > 180 && canvas.y + canvas.height <= panel.y);
    await page.screenshot({ path: out + '/height-phone.png' });
    // The selector must not cover either number when the cabinet gets half of a tablet screen.
    for (const width of [320, 360, 720, 840, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForFunction((w) => window.innerWidth === w, width);
        await page.waitForTimeout(300);
        const visible = await select.evaluate(field => {
            const output = field.parentElement.querySelector('output');
            const range = document.createRange();
            range.selectNodeContents(output);
            const text = range.getBoundingClientRect();
            const box = field.getBoundingClientRect();
            const panel = field.parentElement.getBoundingClientRect();
            return text.width > 0 && text.left >= panel.left && text.right <= panel.right
                && (text.bottom <= box.top || text.right <= box.left);
        });
        assert.ok(visible, 'Shelf heights obscured at ' + width + 'px');
    }
    await button('균등 배분').click();
    assert.deepEqual(await weights(), [100, 100, 100]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(errors, []);
    console.log('Adjacent shelf adjustment, undo and even spacing passed on desktop and narrow viewports');
    await checkCabinetPreviews(page, url, out);
    assert.deepEqual(errors, []);
} catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-620));
    await page.screenshot({ path: out + '/internal/review-error.png' });
    throw error;
} finally {
    await browser.close();
    await server.close();
}
