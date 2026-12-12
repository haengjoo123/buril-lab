import catalog from '../../src/utils/reagentModels.json' with { type: 'json' };
import { workshop } from './geometry.mjs';

const blue = 0x1755b7,
    navy = 0x182638,
    teal = 0x038c92,
    white = 0xf3f4ec,
    milk = 0xd7e0de;
const trim = 0x8fa4b2,
    amber = 0x8d3b0e,
    glass = 0x9bc7ce;
const ring = 0x70a8db;

// Dimensions are authored as profiles. Final placement dimensions come from the same
// catalogue as the UI. Single letters here select the same model in both resolutions.
function make(type, detail) {
    const kit = workshop(detail);
    const { turn, box, band, lid, label, wrap, pipe } = kit;
    if (type === 'B') {
        // Wide-mouth HDPE jar, shallow shoulder, knurled blue cap and tamper strip.
        turn(
            [
                [0, 0],
                [0, 19],
                [1, 21.3],
                [3, 22],
                [72, 22],
                [75, 21.5],
                [79, 17],
                [81, 14],
                [87, 14],
            ],
            milk,
        );
        band(81, 2, 15.1, white);
        band(83, 2.2, 15.4, 0x184091);
        lid(85.5, 14.5, 16, blue);
        label(22, 16, 45, blue);
        if (detail) {
            band(5, 0.7, 22.1, white);
            band(70, 0.5, 22.1, white);
            for (let i = 0; i <= 8; i++) wrap(22, 18 + i * 5.5, 0.6, 0.92, i % 2 ? 1.1 : 1.32, white);
        }
    } else if (type === 'I') {
        // Sample vial: compact straight sides with a short neck recessed beneath the cap.
        turn(
            [
                [0, 0],
                [0, 12.1],
                [1, 13.6],
                [2, 14],
                [40, 14],
                [42, 13.7],
                [44, 11.6],
                [47, 11.6],
            ],
            amber,
            { finish: 'amber' },
        );
        band(1, 1.4, 13.85, 0x632904);
        band(44, 1.3, 12.3, 0x5d2f17);
        lid(45.5, 11.5, 13, navy);
        label(14, 9, 25, 0x278275);
        if (detail)
            turn(
                [
                    [57, 0],
                    [57, 7.9],
                    [57.18, 7.7],
                    [57.18, 0],
                ],
                0x465360,
            );
    } else if (['A', 'C', 'D'].includes(type)) {
        const brown = type === 'A',
            square = type === 'D';
        const r = brown ? 21 : square ? 20 : 24;
        const finish = brown ? 'amber' : 'glass';
        const shape = square ? 0.26 : 1;
        const body = brown ? amber : square ? 0xb2cdd4 : glass;
        const shoulder = detail
            ? [
                  [68, r],
                  [70, r - 0.22],
                  [72, r * 0.95],
                  [74, r * 0.83, square ? 0.44 : 1],
                  [77, 14.5, square ? 0.68 : 1],
                  [79, 12.8, square ? 0.9 : 1],
                  [81, 12, 1],
              ]
            : [
                  [68, r],
                  [73, r * 0.9],
                  [80, 12, 1],
              ];
        turn([[0, 0], [0, r - 2], [1, r - 0.55], [3, r], [6, r], ...shoulder, [88, 12, 1]], body, { finish, shape });
        turn(
            [
                [0.6, r - 1],
                [1.2, r - 0.3],
                [2.3, r + 0.03],
                [3.7, r + 0.03],
            ],
            brown ? 0x552206 : 0x6a9aa4,
            { shape },
        );
        band(82.8, 1.6, 13.1, brown ? 0x663319 : ring);
        band(84.6, 1.6, 13.3, brown ? navy : 0x0a3579);
        lid(86.7, 13.3, 13.65, brown ? 0x242736 : blue);
        if (square) {
            box(-3, 39, 20.12, 22, 28, 0.3, white);
            box(-3, 50, 20.36, 22, 4, 0.25, teal);
            if (detail) for (let i = 0; i < 4; i++) box(-5, 43 - i * 3, 20.41, 13, 0.75, 0.22, trim);
            for (let i = 0; i <= (detail ? 10 : 4); i++)
                box(13, 13 + i * (detail ? 4.9 : 12), 19.94, i % 2 ? 3 : 5, 0.75, 0.36, white);
        } else if (brown) label(r, 14, 41, 0xc35a1a);
        else {
            wrap(r, 24, 27, -1.04, 0.15, white, detail ? 0.18 : 0.61);
            if (detail) {
                for (let j = 0; j < 3; j++) wrap(r, 41 - j * 4, 0.85, -0.81, -0.05, trim, 0.34);
            }
            for (let j = 0; j <= (detail ? 16 : 6); j++)
                wrap(
                    r,
                    12 + j * (detail ? 3 : 8),
                    detail ? 0.78 : 1.2,
                    j % 2 ? 0.63 : 0.43,
                    1.08,
                    white,
                    detail ? 0.2 : 0.64,
                );
        }
    } else if (type === 'F') {
        turn(
            [
                [0, 0],
                [0, 13],
                [1, 15],
                [3, 16],
                [44, 16],
                [47, 15.7],
                [50, 14],
                [54, 9],
                [56, 7.8],
                [63, 7.8],
            ],
            0x9c4613,
            { finish: 'amber' },
        );
        band(1.3, 1.6, 15.8, 0x592406);
        band(58, 3, 8.8, 0x6c3214);
        lid(61, 13, 10.3, 0x2b3644);
        turn(
            [
                [74, 0],
                [74, 6],
                [77, 5.2],
                [80, 4.6],
                [91, 5.55],
                [95, 5.2],
                [98, 4],
                [100, 1.8],
                [100, 0],
            ],
            0x232b33,
        );
        label(16, 11, 27, 0xd08528);
    } else if (type === 'G') {
        turn(
            [
                [0, 0],
                [0, 16],
                [1, 18.5],
                [3, 19],
                [64, 19],
                [68, 18.2],
                [72, 14],
                [75, 10],
                [81, 10],
            ],
            0xe0eeee,
        );
        lid(79, 11, 12, 0xe34a2c);
        turn(
            [
                [90, 4.3],
                [94, 3.6],
                [94, 0],
            ],
            0xea562c,
        );
        pipe(
            [
                [0, 92, 0],
                [0, 101, 0],
                [2, 105, 0],
                [7, 107, 0],
                [31, 115, 0],
                [36, 114, 0],
                [40, 106, 0],
            ],
            2.15,
            0xdfe9e8,
        );
        pipe(
            [
                [39, 108, 0],
                [40, 106, 0],
                [41, 103, 0],
            ],
            1.5,
            0xe75030,
        );
        label(19, 18, 32, 0xe75030);
        if (detail) for (let i = 0; i <= 10; i++) wrap(19, 9 + 5 * i, 0.56, 0.9, i % 2 ? 1.08 : 1.25, trim);
    } else if (type === 'H') {
        // Blow-molded HDPE jerrycan. Keep the cap clear of the left foot of the grip.
        turn(
            [
                [0, 0],
                [0, 40],
                [2, 44],
                [6, 45],
                [102, 45],
                [108, 44.3],
                [113, 41.5],
                [116, 36],
                [117, 31],
                [117, 0],
            ],
            milk,
            { shape: 0.24 },
        );
        for (const y of [7, 97])
            turn(
                [
                    [y, 45],
                    [y + (detail ? 1 : 2), 45.5],
                    ...(detail ? [[y + 3, 45.5]] : []),
                    [y + 4, 45],
                ],
                0xc0d3d7,
                { shape: 0.24 },
            );
        // Compensate for the rectangular tank when fitting it to its shelf dimensions.
        const neck = { x: -26, depth: catalog.H.x / catalog.H.z, count: detail ? kit.segments : 12 };
        turn(
            [
                [111, 15],
                [117, 14],
                [119, 12],
                [124, 11.8],
            ],
            milk,
            neck,
        );
        band(120, 1.8, 12.75, 0x16438c, { ...neck, count: detail ? 16 : 12 });
        lid(122, 12.5, 13, blue, neck);
        // Each row is outer x/y, inner x/y and half-depth, with optional shoulder blending.
        kit.moldedGrip(
            [
                [-11, 113, 10, 113, 18, 1],
                [-8.5, 119, 6, 117, 14, 0.56],
                [-7.4, 125, 3.4, 121, 11.8],
                [-7.2, 135, 3.5, 132.5, 11.2],
                [-5.8, 142, 4.1, 136, 11],
                ...(detail ? [[-3.9, 145.4, 5, 137.3, 11]] : []),
                [-1.5, 147.8, 6.2, 138.2, 11],
                [5.6, 149.8, 10, 139, 11],
                [17, 150, 17, 139, 11],
                [30, 149.7, 25, 139, 11],
                ...(detail ? [[34.4, 149, 27.2, 138.7, 11]] : []),
                [37.7, 147, 29, 137.8, 11],
                ...(detail ? [[40.3, 144.4, 30.3, 136.5, 11.1]] : []),
                [41.8, 141.4, 31.2, 134.6, 11.2],
                [43, 134, 31.7, 131, 11.6],
                [43.4, 124, 31.5, 123, 13],
                [44, 115, 29, 117.5, 16, 0.66],
                [44.3, 103, 24, 113, 20, 1],
            ],
            milk,
        );
        box(-6, 62, 45, 47, 46, 0.45, white);
        box(-6, 80, 45.4, 47, 9, 0.35, blue);
        for (let i = 0; i < 5; i++) box(26, 30 + i * 14, 45.05, i % 2 ? 6 : 10, 1.4, 0.3, trim);
        if (detail) for (let i = 0; i < 4; i++) box(-10, 68 - i * 5, 45.5, i === 0 ? 30 : 21, 1.6, 0.3, 0x50677a);
    } else if (type === 'J') {
        box(0, 2, 0, 81, 4, 48, teal, 1);
        box(0, 36, 0, 81, 6, 48, teal, 1.2);
        for (const side of [-1, 1]) box(side * 39, 19, 0, 3, 34, 46, 0x096076, 1);
        for (const x of [-29, -10, 10, 29])
            for (const z of [-11, 11]) {
                const count = detail ? 16 : 8;
                turn(
                    [
                        [4, 1.4],
                        [14, 7.3],
                        [56, 7.3],
                        [58, 7.7],
                    ],
                    0xb7d6de,
                    { x, z, count },
                );
                lid(56, 10, 8.5, blue, { count, x, z });
                if (detail) {
                    wrap(7.3, 40, 13, -0.85, 0.06, white, 0.25, x, z);
                    for (let j = 0; j < 4; j++) wrap(7.3, 41 + j * 3, 0.5, 0.33, 0.92, 0x35649b, 0.28, x, z);
                }
            }
        box(-21, 36, 24.1, 24, 4, 0.45, white);
    } else if (type === 'K') {
        box(0, 20, 0, 75, 40, 53, 0xe8eff3, 1);
        box(0, 38, 0, 75.6, 2, 53.7, 0x183c50);
        box(0, 44.6, 0, 77, 11, 55, 0x0c6782, 1);
        box(-24, 50.19, 0, 12, 0.24, 51, 0x31b4a4);
        box(-23, 19, 26.6, 12, 36, 0.5, teal);
        box(5, 25, 26.7, 33, 4, 0.4, navy);
        box(0, 19, 26.7, 23, 1.5, 0.4, trim);
        if (detail) {
            box(-21, 45, 27.55, 30, 1.7, 0.23, white);
            for (let i = 0; i < 14; i++) box(8 + i * 1.6, 8, 26.68, i % 3 === 0 ? 1.1 : 0.5, 7, 0.4, navy);
            for (let i = 0; i < 4; i++) box(37.62, 26 - i * 4, 3, 0.25, 1.3, 31, trim);
        }
    } else throw new Error('Unhandled model ' + type);
    return kit;
}

for (const [type, model] of Object.entries(catalog)) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(type)) continue;
    for (const detail of [false, true]) {
        const file = model.file + (detail ? '.detail' : '') + '.glb';
        await make(type, detail).save('public/models/reagents/' + file, model);
    }
}
