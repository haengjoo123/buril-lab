import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { expect, it } from 'vitest';
import { REAGENT_MODELS } from '../../utils/reagentModels';

const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const fixture = (name: string) =>
    readFileSync(new URL('../../../scripts/fixtures/' + name + '.sql', import.meta.url), 'utf8');

it('keeps cabinet save, bulk move and trash geometry in sync with all GLBs', async () => {
    const db = new PGlite({ extensions: { pgcrypto } });
    try {
        await db.exec(
            'create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;',
        );
        await db.exec(fixture('ops5-local-bootstrap'));
        for (const file of readdirSync(migrations).sort()) {
            // Start with the production baseline and dependencies of the restore migration.
            if (!file.endsWith('.sql') || (file > '20261015' && !file.includes('_cabinet_'))) continue;
            try {
                await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
                await db.exec('reset all');
            } catch (error) {
                throw new Error(file + ' ' + String(error));
            }
        }
        for (const { type, width, x, y, z } of REAGENT_MODELS) {
            const { rows } = await db.query<{ x: number; y: number; z: number }>(
                `
                select private.cabinet_visual_width_pct_v2($1,$2,100)::float8 x,
                       (private.cabinet_model_factor_v3($1,'y')*$2)::float8 y,
                       private.cabinet_depth_pct_v2($1,$2,100)::float8 z`,
                [type, width],
            );
            expect(rows[0]).toEqual({ x, y, z });
        }
        for (const test of [
            'cabinet-restore-assertions',
            'cabinet-nonspatial-assertions',
            'cabinet-model-assertions',
            'cabinet-height-assertions',
        ]) {
            try {
                await db.exec(fixture(test));
            } catch (error) {
                throw new Error(test + ' ' + String(error) + ' ' + (error as { where?: string }).where);
            }
        }
    } finally {
        await db.close();
    }
}, 60000);
