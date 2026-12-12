// Run after the mixed build. Exercise both failure paths against the actual R3F scene.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = 'output/playwright/cabinet';
const server = await preview({
    configFile: 'e2e/adaptive/vite.config.ts',
    build: { outDir: out + '/internal/' + (process.env.CABINET_BUILD_DIR || 'mixed') },
    preview: { host: '127.0.0.1', port: 4321 },
});
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    let baseFailed = false,
        detailFailed = false;
    await page.route('**/models/reagents/*', async (route) => {
        const file = new URL(route.request().url()).pathname.split('/').pop();
        if (file === 'kit.glb' && !baseFailed) {
            baseFailed = true;
            return route.fulfill({ status: 503, body: 'simulated failure' });
        }
        if (file === 'sample-vial.detail.glb') {
            await new Promise((resolve) => setTimeout(resolve, 950));
            detailFailed = true;
            return route.fulfill({ status: 503, body: 'simulated failure' });
        }
        return route.continue();
    });
    await page.goto(server.resolvedUrls.local[0] + 'e2e/cabinet/?mixed');
    await page.waitForFunction(
        () => Array.from(document.querySelectorAll('button')).filter((b) => b.textContent === '↻').length === 4,
    );
    assert.ok(baseFailed);
    await page.getByText('↻', { exact: true }).evaluateAll((nodes) => nodes.forEach((node) => node.click()));
    await page.waitForFunction(() => window.cabinetAudit.ready());
    assert.equal(await page.getByText('↻', { exact: true }).count(), 0);
    const materials = () =>
        page.evaluate(() => {
            const scene = window.cabinetAudit.state().scene;
            return ['I-17', 'I-27'].map((id) => {
                let mesh;
                scene.getObjectByName(id).traverse((node) => {
                    if (node.geometry?.attributes.color) mesh = node;
                });
                return {
                    geometry: mesh.geometry.uuid,
                    material: mesh.material.uuid,
                    glow: mesh.material.emissive.getHex(),
                };
            });
        });
    await page.waitForTimeout(700);
    const [before, other] = await materials();
    assert.equal(before.geometry, other.geometry);
    await page.evaluate(() => window.cabinetAudit.store.getState().setHighlightedItemId('I-17'));
    await page.waitForTimeout(250);
    const [active, inactive] = await materials();
    assert.notEqual(active.material, inactive.material);
    assert.equal(inactive.glow, other.glow);
    assert.notEqual(active.glow, inactive.glow);
    const { x, y } = await page.evaluate(() => window.cabinetAudit.focus('I-17'));
    await page.touchscreen.tap(x, y);
    const current = () => page.evaluate(() => window.cabinetAudit.store.getState().selectedReagentId);
    assert.equal(await current(), 'I-17');
    await page.waitForTimeout(1800);
    console.log(
        await page.evaluate(() => {
            const { camera, controls, size } = window.cabinetAudit.state();
            const distance = camera.position.distanceTo(controls.target);
            return {
                distance,
                min: controls.minDistance,
                screenHeight: size.height,
                vialPx: (0.554 * size.height * camera.projectionMatrix.elements[5]) / (2 * distance),
            };
        }),
    );
    assert.ok(detailFailed);
    assert.equal((await materials())[0].geometry, before.geometry);
    assert.equal(await current(), 'I-17');
    assert.equal(await page.getByText('↻', { exact: true }).count(), 0);
    await page.evaluate(() => window.cabinetAudit.store.setState({ selectedReagentId: null }));
    await page.touchscreen.tap(x, y);
    assert.equal(await current(), 'I-17');
    await page.screenshot({ path: out + '/fallback-touch.png' });
    console.log('Retry, shared geometry, isolated highlight, and vial touches during and after detail failure passed');
} finally {
    await browser.close();
    await server.close();
}
