import { createRoot } from 'react-dom/client';
import { _roots } from '@react-three/fiber';
import { Mesh, Vector3 } from 'three';
import type { OrbitControls } from 'three-stdlib';
import { FridgeScene } from '../../src/features/fridge/FridgeScene';
import { useFridgeStore as store } from '../../src/store/fridgeStore';
import { CONTAINER_BASE_WIDTHS, TEMPLATE_HEIGHTS } from '../../src/utils/reagentPlacementMetrics';
import type { ReagentTemplateType, ShelfData } from '../../src/types/fridge';
import '../../src/locales/i18n';
import '../../src/index.css';

const search = new URLSearchParams(location.search);
const kinds = Object.keys(CONTAINER_BASE_WIDTHS) as ReagentTemplateType[];
const models = search.has('legacy') ? kinds.slice(0, 4) : kinds;
const n = search.has('dense') ? 20 : 10;
const shelves: ShelfData[] = Array.from({ length: 4 }, (_, level) => ({
    id: 's' + level,
    level,
    dividers: [],
    items: Array.from({ length: n }, (_, i) => {
        const template = models[(level * n + i) % models.length];
        const width = CONTAINER_BASE_WIDTHS[template];
        const id = template + '-' + (level * n + i);
        return {
            id,
            reagentId: id,
            name: id,
            shelfId: 's' + level,
            template,
            width,
            position: 10 + (i % 5) * 20 - width / 2,
            depthPosition: ((Math.floor(i / 5) + 0.5) * 500) / n,
            isAcidic: false,
            isBasic: false,
            hCodes: [],
        };
    }),
}));
store.setState({
    cabinetId: null,
    cabinetWidth: 5,
    cabinetHeight: 9,
    cabinetDepth: n === 20 ? 3.2 : 2,
    mode: 'VIEW',
    shelves,
    saveCabinet: async () => true,
    saveCabinetStrict: async () => {},
});
const state = () => _roots.get(document.querySelector('canvas')!)?.store.getState();
function frame() {
    return new Promise<number>((resolve) => requestAnimationFrame(resolve));
}
async function sample(action: string, duration: number) {
    const { camera, controls, gl } = state()!;
    const orbit = controls as OrbitControls;
    const intervals: number[] = [];
    const start = await frame();
    let last = start;
    let lastDrop = -1;
    do {
        const phase = (2 * Math.PI * (last - start)) / duration;
        const z = action === 'zoom' ? 8.6 + 4.4 * Math.cos(phase) : 13;
        const x = action === 'orbit' ? 4 * Math.sin(phase) : 0;
        orbit.target.set(0, 3.85, 0);
        camera.position.set(x, 5, z);
        orbit.update();
        const drop = Math.floor((last - start) / 500);
        if (action === 'move' && drop !== lastDrop) {
            lastDrop = drop;
            const rows = store.getState().shelves.slice();
            const items = rows[1].items.slice();
            items[2] = { ...items[2], position: shelves[1].items[2].position + 3 * (drop % 2) };
            rows[1] = { ...rows[1], items };
            store.setState({ shelves: rows });
        }
        const now = await frame();
        intervals.push(now - last);
        last = now;
    } while (last - start < duration);
    intervals.sort((a, b) => a - b);
    return {
        action,
        fps: +((1000 * intervals.length) / (last - start)).toFixed(1),
        p95: +intervals[Math.floor(0.95 * intervals.length)].toFixed(1),
        worst: +intervals.at(-1)!.toFixed(1),
        triangles: gl.info.render.triangles,
        draws: gl.info.render.calls,
    };
}
Object.assign(window, {
    cabinetAudit: {
        store,
        state,
        sample,
        async focus(id: string) {
            const { camera, controls, scene, size } = state()!;
            const orbit = controls as OrbitControls;
            const item = scene.getObjectByName(id)!;
            const target = item.localToWorld(new Vector3(0, TEMPLATE_HEIGHTS[id[0] as ReagentTemplateType] * 0.545, 0));
            orbit.target.copy(target);
            camera.position.copy(target).add(new Vector3(0, 0.3, 3.7));
            orbit.update();
            await new Promise((resolve) => setTimeout(resolve, 350));
            const projected = target.project(camera);
            return { x: ((1 + projected.x) * size.width) / 2, y: ((1 - projected.y) * size.height) / 2 };
        },
        ready() {
            const root = state();
            if (!root?.controls) return false;
            let loaded = 0;
            for (const shelf of shelves)
                for (const item of shelf.items) {
                    let found = false;
                    root.scene.getObjectByName(item.id)?.traverse((node) => {
                        if (node instanceof Mesh && node.geometry?.attributes.color) found = true;
                    });
                    if (found) loaded++;
                }
            return (
                Number.isFinite(root.gl.info.render.triangles) &&
                root.gl.info.render.triangles > 5000 &&
                loaded === n * 4
            );
        },
    },
});
createRoot(document.getElementById('root')!).render(<FridgeScene />);
