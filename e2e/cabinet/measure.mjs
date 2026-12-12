// Run with node e2e/cabinet/measure.mjs [legacy|mixed|dense] [touch]
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';

const variant = process.argv[2] ?? 'mixed';
const touch = process.argv[3] === 'touch';
const out = 'output/playwright/cabinet';
const dir = out + '/internal/' + (process.env.CABINET_BUILD_DIR || variant);
const name = out + '/' + variant + (touch ? '-touch' : '');
const configFile = 'e2e/adaptive/vite.config.ts';
await mkdir(out, { recursive: true });
if (!process.env.REUSE_CABINET_BUILD)
    await build({
        configFile,
        logLevel: 'error',
        build: { outDir: dir, rollupOptions: { input: 'e2e/cabinet/index.html' } },
    });
const server = await preview({ configFile, build: { outDir: dir }, preview: { host: '127.0.0.1', port: 4319 } });
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
try {
    const page = await browser.newPage({
        viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        hasTouch: touch,
        isMobile: touch,
        deviceScaleFactor: 1,
    });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') console.error(msg.text().slice(0, 225));
    });
    await page.goto(server.resolvedUrls.local[0] + 'e2e/cabinet/?' + variant);
    await page.waitForFunction(() => window.cabinetAudit?.ready(), null, { timeout: 45000 });
    const initial = await page.evaluate(() => {
        const { gl } = window.cabinetAudit.state();
        const ctx = gl.getContext();
        const details = ctx.getExtension('WEBGL_debug_renderer_info');
        const models = performance
            .getEntriesByType('resource')
            .filter((r) => new URL(r.name).pathname.endsWith('.glb'));
        return {
            renderer: details ? ctx.getParameter(details.UNMASKED_RENDERER_WEBGL) : 'unknown',
            modelReadyMs: Math.round(performance.now()),
            modelBytes: models.reduce((n, r) => n + r.encodedBodySize, 0),
            models: models.length,
            triangles: gl.info.render.triangles,
            draws: gl.info.render.calls,
        };
    });
    console.log(initial);
    await page.waitForTimeout(1600);
    Object.assign(
        initial,
        await page.evaluate(() => {
            const info = window.cabinetAudit.state().gl.info.render;
            const files = performance
                .getEntriesByType('resource')
                .filter((r) => new URL(r.name).pathname.endsWith('.glb'));
            return {
                triangles: info.triangles,
                draws: info.calls,
                models: files.length,
                modelBytes: files.reduce((n, r) => n + r.encodedBodySize, 0),
            };
        }),
    );
    await page.screenshot({ path: name + '.png' });
    const results = [];
    for (let i = 0; i < 3; i++) {
        for (const action of ['orbit', 'zoom', 'move']) {
            const result = await page.evaluate((action) => window.cabinetAudit.sample(action, 2400), action);
            results.push(result);
            console.log(result);
        }
    }
    const close = await page.evaluate(async () => {
        const { camera, controls } = window.cabinetAudit.state();
        controls.target.set(0, 3.3, 0.3);
        camera.position.set(0.2, 4.5, 4.1);
        controls.update();
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const info = window.cabinetAudit.state().gl.info.render;
        const files = performance.getEntriesByType('resource').filter((r) => r.name.includes('.detail.glb'));
        return {
            triangles: info.triangles,
            draws: info.calls,
            files: files.length,
            bytes: files.reduce((n, r) => n + r.encodedBodySize, 0),
        };
    });
    await page.screenshot({ path: name + '-near.png' });
    const selections = [];
    if (variant === 'mixed' || variant === 'dense') {
        for (const id of variant === 'dense' ? ['I-37', 'J-38', 'K-39'] : ['I-17', 'J-18', 'K-19']) {
            const point = await page.evaluate((id) => window.cabinetAudit.focus(id), id);
            if (touch) await page.touchscreen.tap(point.x, point.y);
            else await page.mouse.click(point.x, point.y);
            const selected = await page.evaluate(() => window.cabinetAudit.store.getState().selectedReagentId);
            selections.push({ id, selected });
            if (selected !== id) errors.push('Picked ' + selected + ' instead of ' + id);
        }
    }
    await page.reload();
    await page.waitForFunction(() => window.cabinetAudit?.ready(), null, { timeout: 45000 });
    const repeat = await page.evaluate(() => ({
        ms: Math.round(performance.now()),
        bytes: performance
            .getEntriesByType('resource')
            .filter((r) => r.name.includes('.glb'))
            .reduce((n, r) => n + r.transferSize, 0),
    }));
    console.log({ close, repeat });
    await writeFile(
        name + '.json',
        JSON.stringify({ variant, touch, ...initial, results, close, repeat, selections, errors }, null, 2),
    );
    if (errors.length) throw Error(errors.join(', '));
} finally {
    await browser.close();
    await server.close();
}
