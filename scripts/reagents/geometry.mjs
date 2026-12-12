// Author in local units, then fit both resolutions to the same placement envelope.
// Each finish becomes one indexed primitive. Color variations are baked into vertices.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const tau = Math.PI * 2;
const power = (x, e) => Math.sign(x) * Math.pow(Math.abs(x) < 1e-10 ? 0 : Math.abs(x), e);

export function workshop(detail) {
    const groups = new Map();
    const bounds = new T.Box3();
    const segments = detail ? 40 : 16;
    function paint(geometry, hex, finish = 'satin', shade = () => 1) {
        geometry.deleteAttribute('uv');
        if (!geometry.index) geometry = mergeVertices(geometry);
        if (!geometry.attributes.normal) geometry.computeVertexNormals();
        const color = new T.Color(hex);
        const { position, normal } = geometry.attributes;
        if (!groups.has(finish)) groups.set(finish, { p: [], n: [], c: [], i: [] });
        const { p, n, c, i } = groups.get(finish);
        const base = p.length / 3;
        const vertex = new T.Vector3();
        for (let k = 0; k < position.count; k++) {
            vertex.fromBufferAttribute(position, k);
            bounds.expandByPoint(vertex);
            p.push(...vertex.toArray());
            n.push(normal.getX(k), normal.getY(k), normal.getZ(k));
            const intensity = shade(vertex, k);
            c.push(...color.toArray().map((channel) => Math.round(255 * Math.min(1, channel * intensity))), 255);
        }
        for (const index of geometry.index.array) i.push(base + index);
    }

    // The cross-section is a circle or a rounded square. Profiles run bottom to top.
    function turn(profile, hex, { count = segments, x = 0, z = 0, shape = 1, finish, flute = 0, depth = 1 } = {}) {
        const vertices = [],
            triangles = [];
        for (const [y, r, exponent = shape] of profile) {
            for (let j = 0; j < count; j++) {
                const a = (j * tau) / count;
                // Keep every cap fan closed at the axis, even on a fluted lid.
                const radius = r && j % 2 === 0 ? r + flute : r;
                vertices.push(
                    x + radius * power(Math.sin(a), exponent),
                    y,
                    z + depth * radius * power(Math.cos(a), exponent)
                );
                const b = vertices.length / 3 - 1,
                    next = b - j + ((j + 1) % count);
                if (b >= count) {
                    if (profile[Math.floor(b / count) - 1][1]) triangles.push(b - count, next - count, b);
                    if (r) triangles.push(next - count, next, b);
                }
            }
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
        g.setIndex(triangles);
        const low = profile[0][0],
            high = profile.at(-1)[0];
        paint(g, hex, finish, (v, k) => {
            const h = (v.y - low) / (high - low || 1);
            const rim = h < 0.02 ? 0.66 : h < 0.08 ? 0.86 : 1;
            const a = ((k % count) * tau) / count;
            const reflection =
                finish === 'glass' || finish === 'amber'
                    ? 0.82 + 0.65 * Math.exp(-Math.pow((Math.sin(a) + 0.63) * 8, 2)) + 0.28 * Math.cos(4 * a)
                    : 1;
            return rim * reflection;
        });
    }

    function box(x, y, z, w, h, d, color, bevel = 0) {
        const geometry = detail && bevel ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new T.BoxGeometry(w, h, d);
        paint(geometry.translate(x, y, z), color);
    }
    function band(y, h, r, hex, options) {
        turn(
            [
                [y, r],
                [y + h, r],
            ],
            hex,
            options
        );
    }
    function lid(y, h, r, hex, { count = segments, ...position } = {}) {
        const f = detail && count >= 20;
        const teeth = f ? Math.max(40, Math.ceil((r * 5) / 4) * 4) : count;
        turn(
            [
                [y, 0],
                [y, r * 0.94],
                [y + h * 0.06, r],
                [y + h * 0.9, r],
                [y + h, r * 0.94],
                [y + h, 0],
            ],
            hex,
            { count: teeth, ...position, flute: f ? r * 0.024 : 0 }
        );
        if (f) {
            band(y + h * 0.09, h * 0.08, r * 1.03, hex, { count, ...position });
            turn(
                [
                    [y + h, r * 0.9],
                    [y + h + 0.22, r * 0.85],
                    [y + h + 0.22, r * 0.8],
                    [y + h, r * 0.77],
                ],
                hex,
                { count, ...position }
            );
        }
    }
    // A curved paper label or printed stripe, following the cylinder instead of a flat billboard.
    function wrap(r, y, h, left, right, hex, offset = 0.16, x = 0, z = 0) {
        const p = [],
            idx = [],
            steps = Math.max(1, Math.ceil((right - left) * (detail ? 6 : 3)));
        for (let i = 0; i <= steps; i++) {
            const a = left + ((right - left) * i) / steps;
            const px = x + (r + offset) * Math.sin(a),
                pz = z + (r + offset) * Math.cos(a);
            p.push(px, y, pz, px, y + h, pz);
            const b = i * 2;
            if (i) idx.push(b - 2, b, b - 1, b, b + 1, b - 1);
        }
        const g = new T.BufferGeometry();
        g.setIndex(idx);
        g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
        paint(g, hex);
    }
    function label(r, y, h, accent) {
        // Radius offsets account for the polygon chord on the lower resolution body.
        const delta = detail ? 0.15 : 0.58;
        wrap(r, y, h, -1.44, 0.76, 0xfcfaf0, delta);
        wrap(r, y + h * 0.77, h * 0.16, -1.44, 0.76, accent, delta + 0.06);
        if (!detail) return;
        wrap(r, y + h * 0.56, h * 0.07, -0.95, 0.43, 0x243a50, 0.33);
        for (const dy of [0.45, 0.36, 0.27])
            wrap(r, y + h * dy, h * 0.023, -0.94, dy === 0.27 ? -0.08 : 0.38, 0x697581, 0.35);
        for (let k = 0; k < 12; k++)
            wrap(r, y + h * 0.08, h * 0.105, -0.83 + k * 0.067, -0.81 + k * 0.067 + (k % 3) * 0.011, 0x182533, 0.34);
    }
    function pipe(points, r, hex) {
        const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
        paint(new T.TubeGeometry(curve, detail ? 26 : 12, r, detail ? 12 : 6, false), hex);
    }
    // Sweep a rounded plastic section between the outer and inner grip contours.
    // The two feet widen into the shoulder. Their open ends are inside the tank.
    function moldedGrip(profile, hex) {
        const points = [],
            indices = [];
        const n = detail ? 16 : 8;
        for (const [ox, oy, ix, iy, depth] of profile) {
            const base = points.length / 3;
            for (let j = 0; j < n; j++) {
                const a = (j * tau) / n;
                const u = (1 + power(Math.cos(a), 0.65)) / 2;
                points.push(ix + u * (ox - ix), iy + u * (oy - iy), depth * power(Math.sin(a), 0.62));
                const b = base + j,
                    next = base + ((j + 1) % n);
                if (base) indices.push(b - n, next - n, b, next - n, next, b);
            }
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
        g.setIndex(indices);
        // Soften the transition where the flared ends run into the molded shoulder.
        g.computeVertexNormals();
        const normals = g.getAttribute('normal');
        const up = new T.Vector3(0, 1, 0);
        const normal = new T.Vector3();
        for (let i = 0; i < normals.count; i++) {
            const blend = profile[Math.floor(i / n)][5];
            if (!blend) continue;
            normal.fromBufferAttribute(normals, i);
            // Preserve the outer silhouette where the upright flows into the side wall.
            const strength = blend * (1 - Math.max(0, normal.x) ** 4);
            normal.lerp(up, strength).normalize();
            normals.setXYZ(i, normal.x, normal.y, normal.z);
        }
        // Soft occlusion inside the finger opening, also visible without scene shadows.
        paint(g, hex, 'satin', (_, i) => 1 - 0.19 * Math.max(0, -Math.cos(((i % n) * tau) / n)));
    }
    async function save(path, model) {
        const doc = new Document(),
            buffer = doc.createBuffer();
        const mesh = doc.createMesh(model.file);
        const center = bounds.getCenter(new T.Vector3());
        center.y = bounds.min.y;
        const scale = new T.Vector3(model.x, model.y, model.z).divide(bounds.getSize(new T.Vector3()));
        for (const [finish, { p, n, c, i }] of groups) {
            const v = new T.Vector3();
            for (let k = 0; k < p.length; k += 3) {
                v.fromArray(p, k).sub(center).multiply(scale).toArray(p, k);
                v.fromArray(n, k).divide(scale).normalize().toArray(n, k);
            }
            function attribute(type, data, normalized = false) {
                return doc.createAccessor().setType(type).setArray(data).setNormalized(normalized).setBuffer(buffer);
            }
            const glass = finish === 'glass' || finish === 'amber';
            const mat = doc
                .createMaterial(finish)
                .setRoughnessFactor(glass ? 0.19 : 0.43)
                .setMetallicFactor(glass ? 0.14 : 0.04);
            // Reuse the same shader for glass at both distances. Compiling a new
            // transparent variant mid-zoom can stall the first interaction.
            if (glass) {
                const alpha = finish === 'amber' ? (detail ? 0.87 : 0.95) : detail ? 0.5 : 0.73;
                mat.setAlphaMode('BLEND').setBaseColorFactor([1, 1, 1, alpha]);
            }
            const primitive = doc
                .createPrimitive()
                .setMaterial(mat)
                .setAttribute('POSITION', attribute('VEC3', new Float32Array(p)))
                .setAttribute('NORMAL', attribute('VEC3', new Float32Array(n)))
                .setAttribute('COLOR_0', attribute('VEC4', new Uint8Array(c), true))
                .setIndices(attribute('SCALAR', new Uint16Array(i)));
            mesh.addPrimitive(primitive);
        }
        doc.createScene('Cabinet').addChild(doc.createNode(model.file).setMesh(mesh));
        doc.createExtension(EXTMeshoptCompression).setRequired(true);
        await io.write(path, doc);
    }
    return { turn, box, band, lid, wrap, label, pipe, moldedGrip, paint, save, segments };
}
