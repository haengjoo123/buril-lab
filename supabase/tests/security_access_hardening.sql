begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(38);

-- Fixed fixture (prefix d7). Users: 01 admin of LAB_A and LAB_B, 02 member of
-- LAB_A, 03 safety center owner, 04 outsider who knows LAB_A's ids, 05 second
-- admin of LAB_B, 06 member of LAB_A who leaves.
insert into auth.users (id, email) values
  ('d7000000-0000-4000-8000-000000000001', 'd7-admin@example.invalid'),
  ('d7000000-0000-4000-8000-000000000002', 'd7-member@example.invalid'),
  ('d7000000-0000-4000-8000-000000000003', 'd7-center@example.invalid'),
  ('d7000000-0000-4000-8000-000000000004', 'd7-outsider@example.invalid'),
  ('d7000000-0000-4000-8000-000000000005', 'd7-admin-b@example.invalid'),
  ('d7000000-0000-4000-8000-000000000006', 'd7-leaver@example.invalid');
insert into public.labs (id, name) values
  ('d7100000-0000-4000-8000-00000000000a', 'D7 lab A'),
  ('d7100000-0000-4000-8000-00000000000b', 'D7 lab B');
insert into public.lab_members (lab_id, user_id, role) values
  ('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000001', 'admin'),
  ('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000002', 'student'),
  ('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000006', 'student'),
  ('d7100000-0000-4000-8000-00000000000b', 'd7000000-0000-4000-8000-000000000001', 'admin'),
  ('d7100000-0000-4000-8000-00000000000b', 'd7000000-0000-4000-8000-000000000005', 'admin');
insert into public.cabinets (id, name, user_id, lab_id) values
  ('d7200000-0000-4000-8000-00000000000a', 'D7 shared', 'd7000000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a'),
  ('d7200000-0000-4000-8000-00000000000c', 'D7 personal', 'd7000000-0000-4000-8000-000000000004', null);
insert into public.storage_locations (id, name, user_id, lab_id) values
  ('d7300000-0000-4000-8000-00000000000a', 'D7 shared shelf', null, 'd7100000-0000-4000-8000-00000000000a'),
  ('d7300000-0000-4000-8000-00000000000c', 'D7 personal shelf', 'd7000000-0000-4000-8000-000000000004', null);
insert into public.inventory (id, lab_id, user_id, name, storage_type, cabinet_id) values
  ('d7400000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000001',
   'Acetone', 'cabinet', 'd7200000-0000-4000-8000-00000000000a');
insert into public.audit_logs (actor_user_id, lab_id, entity_type, entity_id, action) values
  ('d7000000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'inventory', 'd7400000-0000-4000-8000-000000000001', 'create');
insert into public.waste_logs (lab_id, user_id, chemicals, disposal_category) values
  ('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000001', '[]', 'organic');
insert into public.safety_centers (id, institution_name, institution_domain, center_name, status, created_by) values
  ('d7500000-0000-4000-8000-000000000001', 'D7 Univ', 'd7.example', 'D7 center', 'approved', 'd7000000-0000-4000-8000-000000000003');
insert into public.safety_center_members (center_id, user_id, role) values
  ('d7500000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000003', 'owner');
insert into public.safety_center_lab_links (center_id, lab_id, status, scope) values
  ('d7500000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'approved', array['summary', 'risk_detail', 'exports']);
insert into public.safety_center_requests (id, center_id, lab_id, title, status) values
  ('d7600000-0000-4000-8000-000000000001', 'd7500000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'D7 request', 'open');
insert into public.safety_center_request_events (request_id, actor_user_id, actor_scope, event_type, to_status) values
  ('d7600000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000003', 'center', 'created', 'open');

-- Structure ----------------------------------------------------------------------

-- 1
select is(
  (select count(*) from unnest(array['anon', 'authenticated', 'service_role']) role_name
    cross join unnest(array['private.guard_inventory_links_v1()', 'private.guard_feedback_insert_v1()']) signature
    where has_function_privilege(role_name, signature, 'EXECUTE')),
  0::bigint, 'no API role executes the new trigger functions');
-- 2
select ok(
  not has_function_privilege('anon', 'private.is_approved_safety_center_v1(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.can_delete_sds_object_v1(text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'private.is_approved_safety_center_v1(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'private.can_delete_sds_object_v1(text)', 'EXECUTE'),
  'only the signed-in role evaluates the helpers its policies use');
-- 3
select is(
  (select count(*) from pg_catalog.pg_proc p
    where p.oid in (
      'private.is_approved_safety_center_v1(uuid)'::regprocedure, 'private.can_delete_sds_object_v1(text)'::regprocedure,
      'private.guard_inventory_links_v1()'::regprocedure, 'private.guard_feedback_insert_v1()'::regprocedure)
      and p.prosecdef and 'search_path=""' = any(p.proconfig)),
  4::bigint, 'the new definer functions pin an empty search_path');
-- 4
select is(
  (select count(*) from pg_catalog.pg_proc p
    where p.oid in (
      'public.get_safety_center_audit_logs(uuid,integer)'::regprocedure, 'public.get_safety_center_risk_items(uuid)'::regprocedure,
      'public.get_safety_center_waste_logs(uuid,timestamptz,timestamptz)'::regprocedure, 'public.get_safety_center_requests(uuid)'::regprocedure,
      'public.create_safety_center_request(uuid,uuid,text,text,text,date,text,uuid)'::regprocedure,
      'public.log_safety_center_export(uuid,text,text[],uuid[],jsonb,integer)'::regprocedure,
      'public.add_safety_center_request_event(uuid,text,text)'::regprocedure, 'public.remove_lab_member(uuid,uuid)'::regprocedure)
      and p.prosecdef and 'search_path=public' = any(p.proconfig)
      and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')),
  8::bigint, 'the replaced functions keep their grants and settings');

-- Safety center approval -----------------------------------------------------------

set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000003","role":"authenticated"}';
set role authenticated;
-- 5
select is(
  concat_ws('/',
    (select count(*) from public.get_safety_center_audit_logs('d7500000-0000-4000-8000-000000000001') a where a.entity_type = 'inventory'),
    (select count(*) from public.get_safety_center_risk_items('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_waste_logs('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_requests('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.safety_center_requests),
    (select count(*) from public.safety_center_request_events)),
  '1/1/1/1/1/1', 'an approved center reads the records its linked lab shares');
-- 6
select lives_ok(
  $$select public.add_safety_center_request_event('d7600000-0000-4000-8000-000000000001', 'checking', 'in_progress')$$,
  'an approved center updates its request');
-- 7
select lives_ok(
  $$select public.create_safety_center_request('d7500000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'D7 second')$$,
  'an approved center sends a request');
-- 8
select lives_ok(
  $$select public.log_safety_center_export('d7500000-0000-4000-8000-000000000001', 'xlsx', array['risks'], array['d7100000-0000-4000-8000-00000000000a']::uuid[])$$,
  'an approved center records an export');
reset role;

update public.safety_centers set status = 'rejected' where id = 'd7500000-0000-4000-8000-000000000001';
set role authenticated;
-- 9
select is(
  concat_ws('/',
    (select count(*) from public.get_safety_center_audit_logs('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_risk_items('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_waste_logs('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_requests('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.safety_center_requests),
    (select count(*) from public.safety_center_request_events)),
  '0/0/0/0/0/0', 'a center whose approval was withdrawn reads nothing of the lab');
-- 10
select throws_ok(
  $$select public.create_safety_center_request('d7500000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-00000000000a', 'D7 third')$$,
  '42501', 'SAFETY_CENTER_NOT_APPROVED', 'it cannot send requests');
-- 11
select throws_ok(
  $$select public.log_safety_center_export('d7500000-0000-4000-8000-000000000001', 'xlsx', array['risks'])$$,
  '42501', 'SAFETY_CENTER_NOT_APPROVED', 'it cannot record exports');
-- 12
select throws_ok(
  $$select public.add_safety_center_request_event('d7600000-0000-4000-8000-000000000001', 'still here', 'resolved')$$,
  '42501', null, 'it cannot act on earlier requests');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000002","role":"authenticated"}';
-- 13
select is(
  concat_ws('/', (select count(*) from public.safety_center_requests), (select count(*) from public.safety_center_request_events)),
  '2/3', 'the lab still reads the requests it received');
-- 14
select lives_ok(
  $$select public.add_safety_center_request_event('d7600000-0000-4000-8000-000000000001', 'done', 'submitted')$$,
  'the lab still answers them');
reset role;

update public.safety_centers set status = 'approved' where id = 'd7500000-0000-4000-8000-000000000001';
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000003","role":"authenticated"}';
set role authenticated;
-- 15
select is(
  concat_ws('/',
    (select count(*) from public.get_safety_center_risk_items('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.get_safety_center_requests('d7500000-0000-4000-8000-000000000001')),
    (select count(*) from public.safety_center_request_events)),
  '1/2/4', 'a renewed approval brings the same access back');
reset role;

-- Server-only objects ---------------------------------------------------------------

-- 16
select ok(
  not has_table_privilege('anon', 'public.ai_api_cache', 'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated', 'public.ai_api_cache', 'SELECT,INSERT,UPDATE,DELETE')
  and has_table_privilege('service_role', 'public.ai_api_cache', 'SELECT')
  and has_table_privilege('service_role', 'public.ai_api_cache', 'INSERT'),
  'only the server reads and writes the shared AI answers');
-- 17
select ok(
  not has_function_privilege('anon', 'public.delete_user()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.delete_user()', 'EXECUTE'),
  'the shortcut around the account deletion job is closed');

-- Last lab admin ----------------------------------------------------------------------

set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000001","role":"authenticated"}';
set role authenticated;
-- 18
select throws_ok(
  $$select public.remove_lab_member('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000001')$$,
  'P0001', 'Admin cannot leave: transfer admin rights to another member first', 'the last admin cannot remove themselves');
delete from public.lab_members
where lab_id = 'd7100000-0000-4000-8000-00000000000a' and user_id = 'd7000000-0000-4000-8000-000000000001';
-- 19
select is(
  (select m.role from public.lab_members m
    where m.lab_id = 'd7100000-0000-4000-8000-00000000000a' and m.user_id = 'd7000000-0000-4000-8000-000000000001'),
  'admin', 'nor by deleting the membership row');
-- 20
select lives_ok(
  $$select public.remove_lab_member('d7100000-0000-4000-8000-00000000000b', 'd7000000-0000-4000-8000-000000000001')$$,
  'an admin leaves a lab that keeps another admin');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000006","role":"authenticated"}';
-- 21
select lives_ok(
  $$select public.remove_lab_member('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000006')$$,
  'a member still removes themselves');
reset role;
-- 22
select is(
  (select string_agg(m.role, ',' order by m.role) from public.lab_members m
    where m.lab_id in ('d7100000-0000-4000-8000-00000000000a', 'd7100000-0000-4000-8000-00000000000b')),
  'admin,admin,student', 'each lab keeps one admin');

-- SDS files ------------------------------------------------------------------------------

-- Supabase refuses plain SQL deletes of stored objects. Lift that guard for
-- this transaction, so the policy decides as it does for the Storage API.
set local storage.allow_delete_query = 'true';
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000001","role":"authenticated"}';
set role authenticated;
insert into storage.objects (bucket_id, name, metadata) values
  ('inventory-sds', 'd7100000-0000-4000-8000-00000000000a/d7700000-0000-4000-8000-000000000001.pdf', '{"mimetype":"application/pdf","size":4096}'::jsonb);
select public.create_inventory_sds_document_v1(
  'd7100000-0000-4000-8000-00000000000a', 'd7100000-0000-4000-8000-00000000000a/d7700000-0000-4000-8000-000000000001.pdf', 'acetone.pdf', '67-64-1');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000002","role":"authenticated"}';
insert into storage.objects (bucket_id, name, metadata) values
  ('inventory-sds', 'd7100000-0000-4000-8000-00000000000a/d7700000-0000-4000-8000-000000000002.pdf', '{"mimetype":"application/pdf","size":10}'::jsonb);
delete from storage.objects where bucket_id = 'inventory-sds' and name like 'd7100000-%';
-- 23
select is(
  (select string_agg(right(o.name, 5), ',' order by o.name) from storage.objects o
    where o.bucket_id = 'inventory-sds' and o.name like 'd7100000-%'),
  '1.pdf', 'a member cleans up an unregistered upload but not another person''s registered file');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.delete_inventory_sds_document_v1((select d.id from public.inventory_sds_documents d where d.file_name = 'acetone.pdf'));
delete from storage.objects where bucket_id = 'inventory-sds' and name like 'd7100000-%';
-- 24
select is(
  (select count(*) from storage.objects o where o.bucket_id = 'inventory-sds' and o.name like 'd7100000-%'),
  0::bigint, 'once its record is deleted, the file can be deleted as before');

-- Where a bottle is kept -------------------------------------------------------------------

set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000004","role":"authenticated"}';
-- 25
select throws_ok(
  $$insert into public.inventory (user_id, name, storage_type, cabinet_id) values
    ('d7000000-0000-4000-8000-000000000004', 'Planted', 'cabinet', 'd7200000-0000-4000-8000-00000000000a')$$,
  '42501', 'Cabinet is outside the item scope', 'a personal bottle cannot point at a lab''s cabinet');
-- 26
select throws_ok(
  $$insert into public.inventory (user_id, name, storage_location_id) values
    ('d7000000-0000-4000-8000-000000000004', 'Planted', 'd7300000-0000-4000-8000-00000000000a')$$,
  '42501', 'Storage location is outside the item scope', 'nor at a lab''s storage location');
-- 27
select lives_ok(
  $$insert into public.inventory (id, user_id, name, storage_type, cabinet_id, storage_location_id) values
    ('d7400000-0000-4000-8000-000000000002', 'd7000000-0000-4000-8000-000000000004', 'Mine', 'cabinet',
     'd7200000-0000-4000-8000-00000000000c', 'd7300000-0000-4000-8000-00000000000c')$$,
  'an older app still writes a personal bottle into its own cabinet');
-- 28
select throws_ok(
  $$update public.inventory set cabinet_id = 'd7200000-0000-4000-8000-00000000000a' where id = 'd7400000-0000-4000-8000-000000000002'$$,
  '42501', 'Cabinet is outside the item scope', 'and cannot move it into a lab''s cabinet');
-- 29
select lives_ok(
  $$update public.inventory set memo = 'half left', cabinet_id = null where id = 'd7400000-0000-4000-8000-000000000002'$$,
  'an older app still edits its own bottle');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000002","role":"authenticated"}';
-- 30
select lives_ok(
  $$insert into public.inventory (lab_id, user_id, name, storage_type, cabinet_id, storage_location_id) values
    ('d7100000-0000-4000-8000-00000000000a', 'd7000000-0000-4000-8000-000000000002', 'Ethanol', 'cabinet',
     'd7200000-0000-4000-8000-00000000000a', 'd7300000-0000-4000-8000-00000000000a')$$,
  'a member still writes a lab bottle into the lab''s cabinet');
reset role;

-- Feedback -----------------------------------------------------------------------------------

set request.jwt.claims = '{"role":"anon"}';
set role anon;
-- 31
select lives_ok(
  $$insert into public.feedback (id, type, message, contact, user_agent, created_at, updated_at, status, resolved, resolved_at, developer_note) values
    ('d7800000-0000-4000-8000-000000000001', 'general', repeat('m', 20001), repeat('c', 501), repeat('u', 1001),
     now() - interval '3 days', now() - interval '3 days', 'resolved', true, now(), 'forged')$$,
  'a signed-out sender still sends feedback');
reset role;
-- 32
select ok(
  (select f.status = 'new' and not f.resolved and f.resolved_at is null and f.developer_note is null
      and f.created_at = now() and f.updated_at = now()
      and char_length(f.message) = 20000 and char_length(f.contact) = 500 and char_length(f.user_agent) = 1000
    from public.feedback f where f.id = 'd7800000-0000-4000-8000-000000000001'),
  'the operator fields, the time and the size do not come from the sender');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000002","role":"authenticated"}';
set role authenticated;
-- 33
select lives_ok(
  $$insert into public.feedback (type, message, user_id)
    select 'bug', 'd7 ' || i, 'd7000000-0000-4000-8000-000000000002' from generate_series(1, 100) i$$,
  'an account sends up to 100 messages a day');
-- 34
select throws_ok(
  $$insert into public.feedback (type, message, user_id) values ('bug', 'one more', 'd7000000-0000-4000-8000-000000000002')$$,
  'PT429', 'FEEDBACK_LIMIT_REACHED', 'and no more than that');
set request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000001","role":"authenticated"}';
-- 35
select lives_ok(
  $$insert into public.feedback (type, message, user_id) values ('bug', 'd7 other', 'd7000000-0000-4000-8000-000000000001')$$,
  'another account is not affected');
reset role;
set request.jwt.claims = '{"role":"anon"}';
set role anon;
-- 36
select throws_ok(
  $$insert into public.feedback (type, message) select 'general', 'd7 ' || i from generate_series(1, 300) i$$,
  'PT429', 'FEEDBACK_LIMIT_REACHED', 'signed-out senders share one daily limit');
-- 37
select lives_ok(
  $$insert into public.feedback (type, message) values ('general', 'd7 guest')$$,
  'which an ordinary message stays far below');
reset role;
insert into public.feedback (id, type, message, status, created_at) values
  ('d7800000-0000-4000-8000-000000000002', 'bug', 'd7 imported', 'in_progress', now() - interval '3 days');
-- 38
select ok(
  (select f.status = 'in_progress' and f.created_at = now() - interval '3 days'
    from public.feedback f where f.id = 'd7800000-0000-4000-8000-000000000002'),
  'server-side writes keep the values they set');

select * from finish();
rollback;
