import { readFileSync } from 'node:fs';
import { Box3, Mesh, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { MODEL_BY_TYPE, REAGENT_MODELS, shouldShowDetail } from './reagentModels';
import { getWidthForTemplate } from './guessReagentTemplate';
import { normalizeTemplateFromDb } from './normalizeTemplateFromDb';
import { hasPlacementCollision, initialPlacementScale, resizedPlacement } from './cabinetPlacementValidation';
import { isAmbiguousVial, parseImportedContainerType } from '../features/inventory/inventoryImportOptions';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const asset = (path: string) => readFileSync(new URL('../../public' + path, import.meta.url));

describe('cabinet model catalog', () => {
    it('reserves E and uses independent enter/exit thresholds', () => {
        expect(REAGENT_MODELS.map((m) => m.type).join('')).toBe('ABCDFGHIJK');
        expect(normalizeTemplateFromDb(' e ')).toBe('C');
        expect(parseImportedContainerType('E')).toBeNull();
        let near = false;
        expect([50, 118, 112, 106, 89, 106].map((size) => (near = shouldShowDetail(size, near, 1280)))).toEqual([
            false,
            true,
            true,
            true,
            false,
            false,
        ]);
        expect(shouldShowDetail(103, false, 390)).toBe(true);
        expect(shouldShowDetail(70, true, 390)).toBe(true);
        expect(shouldShowDetail(45, true, 390)).toBe(false);
    });

    it('keeps a bare vial pending and distinguishes explicit D and I inputs', () => {
        for (const token of ['vial', ' VIAL ', 'Vial']) {
            expect(parseImportedContainerType(token)).toBeNull();
            expect(isAmbiguousVial(token)).toBe(true);
        }
        for (const token of ['D', '사각병', 'Square Bottle', 'vial (D)'])
            expect(parseImportedContainerType(token)).toBe('D');
        for (const token of ['I', '시료 바이알', 'Sample Vial', 'vial (I)'])
            expect(parseImportedContainerType(token)).toBe('I');
        expect(parseImportedContainerType('unknown')).toBeNull();
    });

    it('lets a new carboy fit a low shelf without silently shrinking a moved one', () => {
        const shelves = [{ id: 's', level: 0, dividers: [], items: [] }];
        const dims = { cabinetWidth: 5, cabinetDepth: 2, cabinetHeight: 1.4 };
        const collision = (position: number, width: number) =>
            hasPlacementCollision(shelves, dims, { shelfId: 's', template: 'H', position, width, depthPosition: 50 });
        expect(initialPlacementScale(41, 18, true, collision)).toBe(0.8);
        expect(initialPlacementScale(41, 18, false, collision)).toBeNull();
        const smaller = resizedPlacement(41, 18, 0.8);
        expect(smaller.position + smaller.width / 2).toBe(50);
        expect(initialPlacementScale(41, 18, true, () => true)).toBeNull();
    });

    it.each([MODEL_BY_TYPE.H.modelUrl, MODEL_BY_TYPE.H.detailUrl])(
        'keeps the carboy grip open and clear of the cap in %s',
        async (url) => {
            const { scene } = await loader.parseAsync(Uint8Array.from(asset(url)).buffer, '');
            scene.updateMatrixWorld(true);
            // Probe the front silhouette at the bottom, middle and top of the cap.
            const solid = (x: number, y: number) =>
                new Raycaster(new Vector3(x, y, 1), new Vector3(0, 0, -1)).intersectObject(scene).length > 0;
            for (const y of [1.22, 1.27, 1.32]) {
                expect(solid(-0.26, y)).toBe(true); // cap
                expect(solid(-0.1, y)).toBe(false); // gap between cap and left support
                expect(solid(-0.02, y)).toBe(true);
                for (const x of [0.08, 0.17, 0.26]) expect(solid(x, y)).toBe(false); // finger opening
                expect(solid(0.37, y)).toBe(true);
            }
            expect(solid(0.17, 1.43)).toBe(true); // top of grip
        },
    );

    it.each(REAGENT_MODELS)('$type preserves floor, center, bounds, codes and previews', async (model) => {
        const { type, width, modelUrl, detailUrl, previewUrl } = model;
        expect(normalizeTemplateFromDb(type)).toBe(type);
        expect(getWidthForTemplate(type)).toBe(width);
        for (const name of [type, ...model.aliases, 'Label (' + type + ')']) {
            expect(parseImportedContainerType(name)).toBe(type);
        }
        const png = asset(previewUrl);
        expect(png.subarray(1, 4).toString()).toBe('PNG');
        // RGBA or a palette with a transparency chunk.
        expect(png[25] === 6 || (png[25] === 3 && png.includes('tRNS'))).toBe(true);
        const triangles: number[] = [];
        const shaders: string[][] = [];
        for (const path of [modelUrl, detailUrl]) {
            const bytes = Uint8Array.from(asset(path));
            const { scene } = await loader.parseAsync(bytes.buffer, '');
            const bounds = new Box3().setFromObject(scene, true);
            const center = bounds.getCenter(new Vector3());
            const size = bounds.getSize(new Vector3());
            for (const axis of ['x', 'y', 'z'] as const) expect(size[axis]).toBeCloseTo(model[axis], 4);
            for (const coord of [center.x, center.z, bounds.min.y]) expect(coord).toBeCloseTo(0, 4);
            let count = 0;
            const materials: string[] = [];
            scene.traverse((node) => {
                if (!(node instanceof Mesh)) return;
                count += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3;
                materials.push(node.material.name + (node.material.transparent ? '-transparent' : '-opaque'));
            });
            shaders.push(materials.sort());
            triangles.push(count);
        }
        expect(shaders[1]).toEqual(shaders[0]);
        expect(triangles[0]).toBeGreaterThan(0);
        expect(triangles[0]).toBeLessThan(triangles[1]);
    });
});
