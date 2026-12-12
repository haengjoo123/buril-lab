// Render the actual GLBs in isolation, using a single WebGL context for all previews.
import { chromium } from 'playwright';
import sharp from 'sharp';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import models from '../../src/utils/reagentModels.json' with { type: 'json' };

const output = 'output/playwright/cabinet';
const legacy = process.argv.includes('--before');
const views = process.argv.includes('--views');
const directory = legacy ? output + '/internal/before' : 'public';
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 650 } });
    await mkdir(output, { recursive: true });
    await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const path = decodeURIComponent(url.pathname.slice(1));
        if (!path)
            return route.fulfill({
                contentType: 'text/html',
                body: `<meta charset="utf-8">
            <script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
            <style>body{margin:0;height:fit-content;align-content:start;background:#f0f3f6;color:#273b4a;display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:20px;font:500 16px "Malgun Gothic",sans-serif}
            figure{margin:0;display:grid;text-align:center;padding:12px 10px 19px;border-radius:12px;background:linear-gradient(155deg,#fff,#e5ecf0);gap:12px;box-shadow:inset 0 0 0 1px #d7e0e6} img{width:100%}</style>`,
            });
        const js = path.endsWith('.js');
        const source = resolve(js ? '' : directory, path);
        if (!source.startsWith(resolve(js ? 'node_modules/three' : directory + '/models/reagents') + sep))
            return route.abort();
        await route.fulfill({
            body: await readFile(source),
            contentType: js ? 'text/javascript' : 'model/gltf-binary',
        });
    });
    await page.goto('http://localhost/');
    await page.evaluate(async () => {
        const T = await import('three');
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
        const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
        const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
        const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setSize(640, 640);
        renderer.toneMapping = T.NeutralToneMapping;
        renderer.toneMappingExposure = 0.88;
        const scene = new T.Scene();
        scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment()).texture;
        scene.environmentIntensity = 0.44;
        scene.add(new T.HemisphereLight(0xf3f8ff, 0xffefdf, 1.15));
        for (const [x, y, z, power] of [
            [-5, 5, 6, 2.15],
            [2, 4, -3, 2.3],
            [4, 1, 2, 0.49],
        ]) {
            const light = new T.DirectionalLight(0xffffff, power);
            light.position.set(x, y, z);
            scene.add(light);
        }
        window.renderPreview = async (file, title, view = 'oblique') => {
            const { scene: model } = await loader.loadAsync('/models/reagents/' + file);
            const bounds = new T.Box3().setFromObject(model, true);
            model.position.sub(bounds.getCenter(new T.Vector3()));
            scene.add(model);
            const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 50);
            if (view === 'front') camera.position.set(0, 0, 8);
            else if (view === 'top') {
                camera.up.set(0, 0, -1);
                camera.position.set(0, 8, 0);
            } else camera.position.set(3, 2.4, 8);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
            const projected = new T.Box3();
            model.updateMatrixWorld();
            model.traverse((object) => {
                if (!object.isMesh) return;
                const pos = object.geometry.attributes.position;
                const vertex = new T.Vector3();
                for (let i = 0; i < pos.count; i++)
                    projected.expandByPoint(
                        vertex.fromBufferAttribute(pos, i).applyMatrix4(object.matrixWorld).project(camera),
                    );
            });
            const size = projected.getSize(new T.Vector3());
            camera.zoom = 1.72 / Math.max(size.x, size.y);
            if (view === 'close') {
                camera.zoom *= 1.95;
                const dy = size.y * 0.205;
                camera.position.y += dy;
                camera.lookAt(0, dy, 0);
            }
            camera.updateProjectionMatrix();
            renderer.render(scene, camera);
            const png = renderer.domElement.toDataURL();
            const tile = document.createElement('figure');
            const photo = new Image();
            photo.src = png;
            tile.append(photo, title);
            document.body.append(tile);
            await photo.decode();
            scene.remove(model);
            model.traverse((obj) => {
                if (obj.isMesh) {
                    obj.geometry.dispose();
                    obj.material.dispose();
                }
            });
            return png.split(',')[1];
        };
    });
    const names = [
        '갈색병',
        '플라스틱 통',
        '유리병',
        '사각병',
        '스포이드병',
        '세척병',
        '대용량 통',
        '시료 바이알',
        '튜브 랙',
        '키트 상자',
    ];
    for (const [i, [key, m]] of Object.entries(models).entries()) {
        if (legacy && i >= 4) break;
        if (views) {
            const detail = m.file + (legacy ? '' : '.detail') + '.glb';
            for (const [file, view, label] of [
                [m.file + '.glb', 'oblique', '전체'],
                [detail, 'oblique', '근접'],
                [detail, 'front', '정면'],
                [detail, 'top', '위'],
                [detail, 'close', '확대'],
            ]) {
                if (legacy && label === '전체') continue;
                await page.evaluate((args) => window.renderPreview(...args), [file, names[i] + ' · ' + label, view]);
            }
            continue;
        }
        if (process.argv.length > 2 && !legacy && !process.argv.slice(2).includes(key)) continue;
        const file = m.file + (legacy ? '' : '.detail') + '.glb';
        const png = await page.evaluate((args) => window.renderPreview(...args), [file, names[i]]);
        if (!legacy)
            await sharp(Buffer.from(png, 'base64'))
                .resize(240)
                .png({ palette: true, quality: 95 })
                .toFile(directory + '/models/reagents/' + m.file + '.png');
    }
    if (views && legacy)
        await page.evaluate(() => {
            document.body.style.gridTemplateColumns = 'repeat(4,1fr)';
        });
    await page
        .locator('body')
        .screenshot({ path: output + '/' + (legacy ? 'originals' : 'models') + (views ? '-views' : '') + '.png' });
} finally {
    await browser.close();
}
