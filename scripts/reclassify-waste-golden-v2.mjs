import { spawnSync } from 'node:child_process';
import path from 'node:path';

if (process.env.V2_OVERWRITE_REVIEWED !== '1') {
    throw new Error('This rewrites reviewed answers in the golden set. Set V2_OVERWRITE_REVIEWED=1 only if that is intended.');
}

const result = spawnSync(process.execPath, [path.join(process.cwd(), 'scripts', 'rebalance-waste-golden-v2.mjs')], {
    cwd: process.cwd(),
    env: { ...process.env, V2_RECLASS_ONLY: '1' },
    stdio: 'inherit',
});

process.exitCode = result.status ?? 1;
