// Run after node e2e/cabinet/measure.mjs mixed. Project the same container through the open front and solid walls.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = 'output/playwright/cabinet';
const server = await preview({
    configFile: 'e2e/adaptive/vite.config.ts',
    build: { outDir: out + '/internal/' + (process.env.CABINET_BUILD_DIR || 'mixed') },
    preview: { host: '127.0.0.1', port: 4334 },
});
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
try {
    for (const touch of [false, true]) {
        const page = await browser.newPage({
            viewport: touch ? { width: 390, height: 844 } : { width: 940, height: 960 },
            hasTouch: touch, isMobile: touch,
        });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(server.resolvedUrls.local[0] + 'e2e/cabinet/?mixed');
        await page.waitForFunction(() => window.cabinetAudit?.ready());
        await page.evaluate(() => {
            const { store } = window.cabinetAudit;
            const shelves = store.getState().shelves.map(shelf => ({
                ...shelf,
                items: shelf.level === 1 ? [{ ...shelf.items[6], position: 80, depthPosition: 25 }] : [],
            }));
            store.setState({ shelves, mode: 'VIEW', focusedShelfId: null });
        });
        // Let the initial fit and item springs settle.
        await page.waitForTimeout(1600);
        for (const angle of [0, 42, 90, 180]) {
            await page.evaluate(({ angle, touch }) => {
                const { state, store } = window.cabinetAudit;
                const { controls, camera, scene } = state();
                store.setState({ selectedReagentId: null });
                const target = scene.getObjectByName('H-16').localToWorld(camera.position.clone().set(0, 0.72, 0));
                const azimuth = angle * Math.PI / 180;
                const distance = touch ? 17 : 10;
                controls.target.set(0, target.y, 0);
                camera.position.set(Math.sin(azimuth) * distance, target.y, Math.cos(azimuth) * distance);
                controls.update();
            }, { angle, touch });
            await page.waitForTimeout(250);
            const { x, y } = await page.evaluate(() => {
                const { camera, scene, size } = window.cabinetAudit.state();
                const pos = scene.getObjectByName('H-16').localToWorld(camera.position.clone().set(0, 0.72, 0));
                pos.project(camera);
                return { x: (1 + pos.x) * size.width / 2, y: (1 - pos.y) * size.height / 2 };
            });
            if (touch) await page.touchscreen.tap(x, y);
            else await page.mouse.click(x, y);
            const selected = await page.evaluate(() => window.cabinetAudit.store.getState().selectedReagentId);
            assert.equal(selected, angle === 0 ? 'H-16' : null, (touch ? 'touch' : 'mouse') + ' at ' + angle);
        }
        assert.deepEqual(errors, []);
        await page.close();
    }
    console.log('Open front and occlusion at 42, 90 and 180 degrees passed for mouse and touch');
} finally {
    await browser.close();
    await server.close();
}
