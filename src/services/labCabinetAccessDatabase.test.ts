import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const admin = '10000000-0000-4000-8000-000000000001';
const member = '10000000-0000-4000-8000-000000000002';
const former = '10000000-0000-4000-8000-000000000003';
const other = '10000000-0000-4000-8000-000000000004';
const lab = '20000000-0000-4000-8000-000000000001';
const secondLab = '20000000-0000-4000-8000-000000000002';
const shared = '30000000-0000-4000-8000-000000000001';
const personal = '30000000-0000-4000-8000-000000000002';
const deleted = '30000000-0000-4000-8000-000000000003';
const db = new PGlite({ extensions: { pgcrypto } });

async function asUser(id: string | null) {
    const role = id ? 'authenticated' : 'anon';
    await db.exec(`reset role; set role ${role};`);
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role, sub: id })]);
}

async function history(cabinetId: string) {
    const { rows } = await db.query(`
        select (select count(*)::int from public.get_cabinet_activity_logs($1)) as activities,
               (select count(*)::int from public.get_cabinet_disposal_logs($1)) as disposals,
               (select count(*)::int from public.get_cabinet_audit_logs($1)) as audits`, [cabinetId]);
    return rows[0];
}

beforeAll(async () => {
    // Exercise the real grants, policies and trigger chain, including historical
    // grants retained by CREATE OR REPLACE. Only Auth/Storage are local stubs.
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(readFileSync(new URL('../../scripts/fixtures/ops5-local-bootstrap.sql', import.meta.url), 'utf8'));
    const migrations = new URL('../../supabase/migrations/', import.meta.url);
    for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
        await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
        await db.exec('reset all');
    }
    await db.exec(`
        insert into auth.users (id, email) values
            ('${admin}', 'admin@example.test'), ('${member}', 'member@example.test'),
            ('${former}', 'former@example.test'), ('${other}', 'other@example.test');
        insert into public.labs (id, name, created_by) values
            ('${lab}', 'Alpha', '${admin}'), ('${secondLab}', 'Beta', '${other}');
        insert into public.lab_members (lab_id, user_id, role, nickname) values
            ('${lab}', '${admin}', 'admin', 'A'), ('${lab}', '${member}', 'student', 'B'),
            ('${secondLab}', '${admin}', 'researcher', 'Other nickname'),
            ('${secondLab}', '${other}', 'admin', 'D');
        insert into public.cabinets (id, name, lab_id, user_id) values
            ('${shared}', 'Shared', '${lab}', '${former}'), ('${personal}', 'Private', null, '${admin}');
        insert into public.cabinet_activity_logs (cabinet_id, action_type, item_name, performed_by) values
            ('${shared}', 'add', 'shared', '${admin}'), ('${personal}', 'add', 'private', '${admin}');
        insert into public.cabinet_disposal_logs (cabinet_id, item_name, reason, disposed_by) values
            ('${shared}', 'shared', 'sample', '${admin}'), ('${personal}', 'private', 'sample', '${admin}');
        insert into public.audit_logs (lab_id, actor_user_id, entity_type, entity_id, action, after_data) values
            ('${lab}', '${admin}', 'cabinet', '${shared}', 'update', null),
            ('${lab}', '${admin}', 'inventory', gen_random_uuid(), 'update', '{"cabinet_id":"${shared}"}'),
            ('${secondLab}', '${other}', 'cabinet_item', gen_random_uuid(), 'update', '{"cabinet_id":"${shared}"}'),
            (null, '${admin}', 'cabinet', '${personal}', 'update', null),
            (null, '${other}', 'cabinet', '${personal}', 'update', null),
            ('${lab}', '${admin}', 'cabinet', '${deleted}', 'delete', null);
    `);
}, 60000);

afterAll(async () => { await db.close(); });

describe('lab and cabinet database permissions', () => {
    it('returns only the matching history and nickname for a current lab member or personal owner', async () => {
        await asUser(member);
        expect(await history(shared)).toEqual({ activities: 1, disposals: 1, audits: 2 });
        expect((await db.query('select disposed_by_nickname from public.get_cabinet_disposal_logs($1)', [shared])).rows)
            .toEqual([{ disposed_by_nickname: 'A' }]);
        expect(await history(personal)).toEqual({ activities: 0, disposals: 0, audits: 0 });
        await asUser(admin);
        expect(await history(personal)).toEqual({ activities: 1, disposals: 1, audits: 1 });
        expect((await db.query('select disposed_by_nickname from public.get_cabinet_disposal_logs($1)', [personal])).rows)
            .toEqual([{ disposed_by_nickname: null }]);
        expect(await history(deleted)).toEqual({ activities: 0, disposals: 0, audits: 0 });
    });

    it('blocks former creators and unrelated users in RPCs and the underlying tables', async () => {
        for (const id of [former, other]) {
            await asUser(id);
            expect(await history(shared)).toEqual({ activities: 0, disposals: 0, audits: 0 });
            await expect(db.query('select public.get_cabinet_state_v2($1)', [shared])).rejects.toMatchObject({ code: '42501' });
            expect((await db.query('select id from public.cabinets where id = $1', [shared])).rows).toEqual([]);
            expect((await db.query('select id from public.cabinet_activity_logs where cabinet_id = $1', [shared])).rows).toEqual([]);
            expect((await db.query('select id from public.cabinet_disposal_logs where cabinet_id = $1', [shared])).rows).toEqual([]);
        }
        await asUser(null);
        await expect(history(shared)).rejects.toMatchObject({ code: '42501' });
        await db.exec("insert into public.feedback (type, message) values ('general', 'guest feedback')");
    });

    it('keeps the profile and nickname fields editable but protects credentials and membership identity', async () => {
        await asUser(member);
        expect((await db.query('update public.lab_members set nickname = $1 where lab_id = $2 returning user_id', ['New', lab])).rows)
            .toEqual([{ user_id: member }]);
        expect((await db.query('update public.labs set name = $1 where id = $2 returning id', ['Changed', lab])).rows).toEqual([]);
        for (const field of ['id', 'user_id', 'lab_id', 'role', 'joined_at']) {
            await expect(db.query(`update public.lab_members set ${field} = ${field} where lab_id = $1`, [lab]))
                .rejects.toMatchObject({ code: '42501' });
        }
        await asUser(admin);
        expect((await db.query(`
            update public.labs set name = 'Updated', institution_name = 'Example', institution_type = 'Academic',
                research_field = 'Analysis' where id = $1
            returning id, name, created_by, created_at, institution_type, research_field,
                      institution_name, join_password_needs_change`, [lab])).rows).toMatchObject([{ id: lab, name: 'Updated' }]);
        await expect(db.query('select join_password_hash from public.labs where id = $1', [lab])).rejects.toMatchObject({ code: '42501' });
        await expect(db.query('select join_password from public.labs where id = $1', [lab])).rejects.toMatchObject({ code: '42501' });
    });

    it('retains creation, password changes, server joins, admin role updates, transfer and removal', async () => {
        await asUser(other);
        const { rows } = await db.query<{ id: string }>("select public.create_lab_secure('Gamma')->>'lab_id' as id");
        const target = rows[0].id;
        expect(target).toBeTruthy();
        await db.query("select public.set_lab_join_password($1, 'sample-secret-123')", [target]);
        await db.exec(`reset role; set role service_role; set request.jwt.claims = '{"role":"service_role"}';`);
        await db.query(`select public.join_lab_server_v2($1, $2, 'sample-secret-123', repeat('a',64), repeat('b',64), 'C')`, [former, target]);
        await asUser(other);
        await db.query("select public.update_lab_member_role($1, $2, 'researcher')", [target, former]);
        await db.query('select public.transfer_admin($1, $2)', [target, former]);
        await asUser(former);
        await db.query('select public.remove_lab_member($1, $2)', [target, other]);
        expect((await db.query('select role, nickname from public.get_lab_members($1)', [target])).rows)
            .toEqual([{ role: 'admin', nickname: 'C' }]);
    });

    it('allows the app’s cabinet actions but binds the scope and disposal actor to the caller', async () => {
        await asUser(member);
        const { rows } = await db.query<{ id: string }>("select public.create_cabinet_v2('New', null, 5, 9, 2, $1)->>'id' as id", [lab]);
        const id = rows[0].id;
        await db.query("update public.cabinets set name = 'Updated', locked = true, height = 8 where id = $1", [id]);
        expect((await db.query("select public.get_cabinet_state_v2($1)->'cabinet' as c", [id])).rows)
            .toMatchObject([{ c: { name: 'Updated', locked: true, height: 8 } }]);
        await expect(db.query('update public.cabinets set lab_id = null where id = $1', [id])).rejects.toMatchObject({ code: '42501' });
        await db.query("select public.record_cabinet_activity_v2($1, 'add', 'sample')", [id]);
        const disposal = "insert into public.cabinet_disposal_logs(cabinet_id, item_name, reason, memo, disposed_by) values ($1, 'sample', 'test', null, $2)";
        await db.query(disposal, [id, member]);
        await expect(db.query(disposal, [id, other])).rejects.toMatchObject({ code: '42501' });
        expect(await history(id)).toMatchObject({ activities: 1, disposals: 1 });
        await db.query('delete from public.cabinets where id = $1', [id]);
        expect(await history(id)).toEqual({ activities: 0, disposals: 0, audits: 0 });
    });
});
