import assert from 'node:assert/strict';

// Exercise the actual list, including its PostgREST query, with synthetic layouts.
export async function checkCabinetPreviews(page, url, out) {
    const cabinet = { width: 8, height: 10, depth: 2, layout_revision: 3, created_at: '2026-02-23' };
    const cabinets = [
        { ...cabinet, id: 'tall', name: 'A-01', location: '1실험실' },
        { ...cabinet, id: 'short', name: '2층 선반', location: '2실험실', width: 4, height: 6 },
        { ...cabinet, id: 'empty', name: '예비 시약장', width: 7, height: 6 },
    ];
    const item = (template, position, width, depth_position = 50) => ({ template, position, width, depth_position });
    const shelf = (cabinet_id, level, cabinet_items = [], dividers = [], height_weight = 100) =>
        ({ cabinet_id, level, cabinet_items, dividers, height_weight });
    const shelves = [
        shelf('tall', 3, [item('D', 8, 10), item('J', 63, 16)], [48]),
        shelf('tall', 2, [], [30, 75]),
        shelf('tall', 1, [], [], 80),
        shelf('tall', 0, [], [60], 120),
        shelf('short', 0, [item('H', 12, 18), item('G', 54, 11), item('A', 79, 8)], [42], 130),
        shelf('short', 1, [item('A', 6, 8), item('B', 26, 10), item('C', 45, 8), item('I', 69, 6), item('F', 84, 7)]),
        shelf('short', 2, [item('J', 5, 16, 28), item('K', 20, 15, 77), item('D', 52, 10), item('B', 67, 10), item('A', 84, 8)], [], 85),
        shelf('empty', 1), shelf('empty', 0),
    ];
    const queries = [];
    const models = [];
    page.on('request', request => { if (/\.glb\b/.test(request.url())) models.push(request.url()); });
    await page.routeWebSocket('**/realtime/**', () => {});
    await page.route('**/rest/v1/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname.endsWith('/cabinets')) return route.fulfill({ json: cabinets });
        if (pathname.endsWith('/cabinet_shelves')) {
            queries.push(searchParams);
            return route.fulfill({ json: shelves });
        }
        if (pathname.endsWith('/cabinet_items')) {
            return route.fulfill({ json: shelves.flatMap(s => s.cabinet_items.map(() => ({ cabinet_id: s.cabinet_id }))) });
        }
        return route.fulfill({ json: [] });
    });
    await page.setViewportSize({ width: 1320, height: 820 });
    await page.goto(url + '?list');
    const primary = page.locator('[data-pane="primary"]');
    const detail = page.locator('[data-pane="detail"]');
    const thumbs = primary.locator('img');
    await thumbs.nth(2).waitFor();
    await detail.locator('img').waitFor();
    assert.equal(queries.length, 1);
    assert.equal(queries[0].get('cabinet_id'), 'in.(tall,short,empty)');
    assert.equal(queries[0].get('select'), 'cabinet_id,level,height_weight,dividers,cabinet_items(template,position,width,depth_position)');
    const sources = await thumbs.evaluateAll(async imgs => {
        await Promise.all(imgs.map(img => img.decode()));
        return imgs.map(img => img.src);
    });
    assert.equal(new Set(sources).size, 3);
    assert.ok(sources.every(src => src.startsWith('data:image/')));
    assert.ok(await detail.locator('img').getAttribute('src') === sources[0]);
    assert.ok(await detail.locator('img').evaluate(img =>
        !img.draggable && getComputedStyle(img).pointerEvents === 'none' && !img.closest('button,[role=button]')));
    assert.equal(await page.locator('canvas').count(), 0);
    await page.screenshot({ path: out + '/preview-desktop.png' });
    await primary.getByText('2층 선반', { exact: true }).click();
    assert.ok(await detail.locator('img').getAttribute('src') === sources[1]);
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.screenshot({ path: out + '/preview-dark.png', animations: 'disabled' });
    await detail.getByRole('button', { name: '사진 변경', exact: true }).click();
    await page.getByText('사진 촬영', { exact: true }).waitFor();
    assert.equal(await page.getByText('사진 삭제', { exact: true }).count(), 0);

    const photo = '/models/reagents/carboy.png';
    cabinets[0].image_url = photo;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await thumbs.nth(2).waitFor();
    assert.equal(queries[1].get('cabinet_id'), 'in.(short,empty)');
    assert.equal(await thumbs.first().getAttribute('src'), photo);
    assert.equal(await detail.locator('img').getAttribute('src'), photo);
    assert.deepEqual(models, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await primary.getByText('2층 선반', { exact: true }).click();
    await page.waitForURL('**#short');
    console.log('Static cabinet previews, shared detail, disabled interaction, photo precedence and mobile selection passed');
}
