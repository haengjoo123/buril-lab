-- Keep the existing app calls. Privileged changes (including lab joins,
-- password changes, transfers and role changes) go through their checked RPCs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

revoke all on table public.labs, public.lab_members from public, anon, authenticated;
grant select (id, name, created_by, created_at, institution_name, institution_type,
              research_field, join_password_needs_change),
      update (name, institution_name, institution_type, research_field)
  on public.labs to authenticated;
-- The guest feedback policy references lab_members. Its SELECT policy only
-- matches the caller's own rows, so a guest still cannot read a membership.
grant select on public.lab_members to anon, authenticated;
grant delete, update (nickname) on public.lab_members to authenticated;
alter policy consolidated_lab_members_update_access on public.lab_members
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- In a shared cabinet user_id records who created it, not a second owner.
-- Child-table policies also check cabinets via RLS. Preserve the read grant
-- they require, but never allow a browser to move a cabinet between scopes.
revoke all on table public.cabinets from public, anon, authenticated;
grant select on public.cabinets to anon, authenticated;
grant delete, update (name, location, width, height, depth, locked)
  on public.cabinets to authenticated;
create policy cabinet_current_scope on public.cabinets as restrictive for all
  using (
    (lab_id is null and user_id = (select auth.uid()))
    or lab_id in (select m.lab_id from public.lab_members m where m.user_id = (select auth.uid()))
  )
  with check (
    (lab_id is null and user_id = (select auth.uid()))
    or lab_id in (select m.lab_id from public.lab_members m where m.user_id = (select auth.uid()))
  );

-- Activity is written atomically by record_cabinet_activity_v2. Disposals
-- still use the existing insert, with the actor bound to the caller.
revoke all on table public.cabinet_activity_logs, public.cabinet_disposal_logs
  from public, anon, authenticated;
grant select on public.cabinet_activity_logs, public.cabinet_disposal_logs to authenticated;
grant insert (cabinet_id, item_name, reason, memo, disposed_by)
  on public.cabinet_disposal_logs to authenticated;
alter policy "Users can insert disposal logs for accessible cabinets" on public.cabinet_disposal_logs
  with check (
    disposed_by = (select auth.uid())
    and exists (select 1 from public.cabinets c where c.id = cabinet_disposal_logs.cabinet_id)
  );

-- The definer RPCs below cannot rely on RLS. Resolve the cabinet and current
-- membership in the same snapshot as each history read. A missing or deleted
-- cabinet has no scope and cannot be used to look up historical audit rows.
create function private.visible_cabinet_v1(p_id uuid)
returns table (id uuid, lab_id uuid, user_id uuid)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.lab_id, c.user_id
  from public.cabinets c
  where c.id = p_id and (
    (c.lab_id is null and c.user_id = (select auth.uid()))
    or exists (
      select 1 from public.lab_members m
      where m.lab_id = c.lab_id and m.user_id = (select auth.uid())
    )
  )
$$;
revoke all on function private.visible_cabinet_v1(uuid) from public, anon, authenticated, service_role;

create or replace function private.require_cabinet_access_v2(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.visible_cabinet_v1(p_id)) then
    raise exception 'CABINET_ACCESS_DENIED' using errcode = '42501';
  end if;
end
$$;
revoke all on function private.require_cabinet_access_v2(uuid) from public, anon, authenticated, service_role;

-- Preserve result shapes and grants. Only resolve an identity if the actor
-- belongs to this lab or owns the personal cabinet. Never use another lab's
-- nickname, even when the actor has memberships in multiple labs.
create or replace function public.get_cabinet_activity_logs(target_cabinet_id uuid)
returns table (id uuid, cabinet_id uuid, action_type text, item_name text, reason text, memo text,
               performed_by uuid, performed_by_nickname text, performed_by_email text, performed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, a.cabinet_id, a.action_type, a.item_name, a.reason, a.memo, a.performed_by,
         coalesce(m.nickname, u.email::text, '알 수 없음'), u.email::text, a.performed_at
  from private.visible_cabinet_v1(target_cabinet_id) c
  join public.cabinet_activity_logs a on a.cabinet_id = c.id
  left join public.lab_members m on m.lab_id = c.lab_id and m.user_id = a.performed_by
  left join auth.users u on u.id = a.performed_by
    and (m.user_id is not null or (c.lab_id is null and c.user_id = a.performed_by))
  order by a.performed_at desc
  limit 200
$$;

create or replace function public.get_cabinet_disposal_logs(target_cabinet_id uuid)
returns table (id uuid, cabinet_id uuid, item_name text, reason text, memo text,
               disposed_by uuid, disposed_at timestamptz, disposed_by_email varchar, disposed_by_nickname text)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
  select d.id, d.cabinet_id, d.item_name, d.reason, d.memo, d.disposed_by,
         d.disposed_at, u.email::varchar, m.nickname
  from private.visible_cabinet_v1(target_cabinet_id) c
  join public.cabinet_disposal_logs d on d.cabinet_id = c.id
  left join public.lab_members m on m.lab_id = c.lab_id and m.user_id = d.disposed_by
  left join auth.users u on u.id = d.disposed_by
    and (m.user_id is not null or (c.lab_id is null and c.user_id = d.disposed_by))
  order by d.disposed_at desc;
end
$$;

create or replace function public.get_cabinet_audit_logs(p_cabinet_id uuid, p_limit integer default 50)
returns table (id uuid, created_at timestamptz, actor_user_id uuid, actor_name text, lab_id uuid,
               entity_type text, entity_id uuid, action text, location_context text,
               before_data jsonb, after_data jsonb, diff_data jsonb, source text, request_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
  select a.id, a.created_at, a.actor_user_id, a.actor_name, a.lab_id, a.entity_type, a.entity_id,
         a.action, a.location_context, a.before_data, a.after_data, a.diff_data, a.source, a.request_id
  from private.visible_cabinet_v1(p_cabinet_id) c
  join public.audit_logs a on a.lab_id is not distinct from c.lab_id
    and (c.lab_id is not null or a.actor_user_id = c.user_id)
  where (a.entity_type = 'cabinet' and a.entity_id = c.id)
    or (a.entity_type in ('cabinet_item', 'inventory') and (
      a.before_data->>'cabinet_id' = c.id::text or a.after_data->>'cabinet_id' = c.id::text
    ))
  order by a.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 0), 1000);
end
$$;

commit;
