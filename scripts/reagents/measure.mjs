import { readdirSync, readFileSync } from 'node:fs';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const directory = 'public/models/reagents/';
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const report = [];
for (const file of readdirSync(directory).filter((f) => f.endsWith('.glb'))) {
    const data = Uint8Array.from(readFileSync(directory + file));
    const { scene } = await loader.parseAsync(data.buffer, '');
    const box = new Box3().setFromObject(scene, true);
    let triangles = 0,
        meshes = 0;
    scene.traverse((node) => {
        if (!node.isMesh) return;
        meshes++;
        triangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3;
    });
    const [w, h, d] = box
        .getSize(new Vector3())
        .toArray()
        .map((x) => +x.toFixed(5));
    report.push({ file, bytes: data.length, meshes, triangles, w, h, d, bottom: +box.min.y.toFixed(5) });
}
if (process.argv.includes('--json')) console.log(JSON.stringify(report));
else console.table(report);
