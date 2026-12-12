begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(1);

-- Run with isolated synthetic users. All fixtures and role settings roll back.
do $check$
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  former_id uuid := gen_random_uuid();
  lab uuid := gen_random_uuid();
  shared_id uuid := gen_random_uuid();
  personal_id uuid := gen_random_uuid();
begin
  if has_column_privilege('authenticated', 'public.lab_members', 'lab_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.lab_members', 'user_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.lab_members', 'role', 'UPDATE')
     or has_column_privilege('authenticated', 'public.labs', 'join_password_hash', 'SELECT')
     or has_column_privilege('authenticated', 'public.labs', 'join_password', 'SELECT')
     or has_column_privilege('authenticated', 'public.cabinets', 'lab_id', 'UPDATE')
     or has_function_privilege('authenticated', 'private.visible_cabinet_v1(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_cabinet_audit_logs(uuid,integer)', 'EXECUTE')
  then raise exception 'unexpected client privileges'; end if;

  insert into auth.users(id,email) select id, id::text || '@example.invalid'
    from unnest(array[owner_id, member_id, former_id]) id;
  insert into public.labs(id,name,created_by) values (lab, 'Access test', owner_id);
  insert into public.lab_members(lab_id,user_id,role,nickname) values
    (lab,owner_id,'admin','Owner'), (lab,member_id,'student','Member');
  insert into public.cabinets(id,name,user_id,lab_id) values
    (shared_id,'Shared',former_id,lab), (personal_id,'Personal',owner_id,null);
  insert into public.cabinet_activity_logs(cabinet_id,action_type,item_name,performed_by)
    values (shared_id,'add','Fixture',owner_id);
  insert into public.cabinet_disposal_logs(cabinet_id,item_name,reason,disposed_by)
    values (shared_id,'Fixture','Test',owner_id);
  insert into public.audit_logs(lab_id,actor_user_id,entity_type,entity_id,action) values
    (lab,owner_id,'cabinet',shared_id,'update'), (null,owner_id,'cabinet',personal_id,'update');

  perform set_config('request.jwt.claims', json_build_object('sub', member_id, 'role','authenticated')::text, true);
  set local role authenticated;
  update public.lab_members set nickname = 'Updated' where lab_id = lab and user_id = member_id;
  if not found then raise exception 'member nickname update blocked'; end if;
  if not exists (select 1 from public.get_cabinet_activity_logs(shared_id) where performed_by_nickname='Owner')
    or not exists (select 1 from public.get_cabinet_disposal_logs(shared_id) where disposed_by_nickname='Owner')
    or not exists (select 1 from public.get_cabinet_audit_logs(shared_id) where entity_id=shared_id)
    or exists (select 1 from public.get_cabinet_audit_logs(personal_id))
  then raise exception 'current member history scope mismatch'; end if;
  perform public.get_cabinet_state_v2(shared_id);

  perform set_config('request.jwt.claims', json_build_object('sub', former_id, 'role','authenticated')::text, true);
  if exists (select 1 from public.cabinets where id=shared_id)
    or exists (select 1 from public.get_cabinet_activity_logs(shared_id))
    or exists (select 1 from public.get_cabinet_disposal_logs(shared_id))
    or exists (select 1 from public.get_cabinet_audit_logs(shared_id))
  then raise exception 'former creator still has lab access'; end if;
  begin
    perform public.get_cabinet_state_v2(shared_id);
    raise exception 'former creator still has snapshot access';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role','authenticated')::text, true);
  update public.labs set name = 'Updated' where id = lab;
  if not found then raise exception 'admin profile update blocked'; end if;
  perform public.update_lab_member_role(lab, member_id, 'researcher');
  if not exists (select 1 from public.get_lab_members(lab) where user_id=member_id and role='researcher')
    or not exists (select 1 from public.get_cabinet_audit_logs(personal_id) where entity_id=personal_id)
  then raise exception 'admin or personal access failed'; end if;
  reset role;
end
$check$;

select ok(true, 'research lab membership and cabinet history checks passed');
select * from finish();
rollback;
