-- Close gaps found in the December 2026 security review. Nothing here changes
-- what the apps show or ask for: every rule below already holds for the calls
-- they make, and only direct Data API calls that skip the apps are affected.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- 1. Safety centers --------------------------------------------------------------
-- A lab shares its records with a center that the operators approved. When that
-- approval is withdrawn, the link to the lab stays, so each read and write on
-- the center side has to look at the center's own status as well. The lab side
-- keeps its access to requests it already received.
create function private.is_approved_safety_center_v1(p_center_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.safety_centers c where c.id = p_center_id and c.status = 'approved'
  )
$$;
revoke all on function private.is_approved_safety_center_v1(uuid) from public, anon, authenticated, service_role;
-- The two SELECT policies below run as the caller.
grant execute on function private.is_approved_safety_center_v1(uuid) to authenticated, service_role;

alter policy safety_center_requests_select_accessible on public.safety_center_requests
  using (
    (public.is_safety_center_member(center_id) and private.is_approved_safety_center_v1(center_id))
    or exists (
      select 1 from public.lab_members lm
      where lm.lab_id = safety_center_requests.lab_id and lm.user_id = (select auth.uid())
    )
  );
alter policy safety_center_request_events_select_accessible on public.safety_center_request_events
  using (
    exists (
      select 1 from public.safety_center_requests r
      where r.id = safety_center_request_events.request_id and (
        (public.is_safety_center_member(r.center_id) and private.is_approved_safety_center_v1(r.center_id))
        or exists (
          select 1 from public.lab_members lm
          where lm.lab_id = r.lab_id and lm.user_id = (select auth.uid())
        )
      )
    )
  );

-- The bodies below are the live ones plus the approval check; grants are kept.
CREATE OR REPLACE FUNCTION public.get_safety_center_audit_logs(p_center_id uuid, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, lab_id uuid, lab_name text, created_at timestamp with time zone, actor_name text, entity_type text, entity_id uuid, action text, location_context text, before_data jsonb, after_data jsonb, diff_data jsonb, source text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if auth.uid() is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    if not public.is_safety_center_member(p_center_id) then
        raise exception 'Access denied for safety center %', p_center_id using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        return;
    end if;

    return query
    select
        a.id,
        a.lab_id,
        l.name,
        a.created_at,
        a.actor_name,
        a.entity_type,
        a.entity_id,
        a.action,
        a.location_context,
        a.before_data,
        a.after_data,
        a.diff_data,
        a.source
    from public.safety_center_lab_links scl
    join public.labs l on l.id = scl.lab_id
    join public.audit_logs a on a.lab_id = scl.lab_id
    where scl.center_id = p_center_id
      and scl.status = 'approved'
      and 'summary' = any(scl.scope)
      and a.entity_type <> 'lab_member'
      and (a.entity_type <> 'safety_center_link' or a.entity_id = scl.id)
    order by a.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_safety_center_risk_items(p_center_id uuid)
 RETURNS TABLE(source_type text, item_id uuid, lab_id uuid, lab_name text, inventory_name text, brand text, product_number text, cas_number text, quantity integer, capacity text, storage_type text, cabinet_name text, storage_location_name text, expiry_date date, manufacturer_date_type text, received_date date, opened_date date, remaining_percent integer, ghs_h_codes text[], ghs_data_status text, ghs_fetched_at timestamp with time zone, ghs_expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if auth.uid() is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;
    if not public.is_safety_center_member(p_center_id) then
        raise exception 'Access denied for safety center %', p_center_id using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        return;
    end if;

    return query
    select
        'inventory'::text, i.id, i.lab_id, l.name, i.name, i.brand,
        i.product_number, i.cas_number, i.quantity, i.capacity, i.storage_type,
        c.name, sl.name,
        case when i.manufacturer_date_type in ('expiry', 'minimum_shelf_life') then i.expiry_date else null end,
        i.manufacturer_date_type, i.received_date, i.opened_date,
        i.remaining_percent,
        coalesce(array(select jsonb_array_elements_text(coalesce(ghs.result -> 'hCodes', '[]'::jsonb))), array[]::text[]),
        ghs.cache_status, ghs.fetched_at, ghs.expires_at, i.created_at, i.updated_at
    from public.safety_center_lab_links scl
    join public.labs l on l.id = scl.lab_id
    join public.inventory i on i.lab_id = scl.lab_id and not private.inventory_in_cabinet_trash_v2(i.id)
    left join public.cabinets c on c.id = i.cabinet_id
    left join public.storage_locations sl on sl.id = i.storage_location_id
    left join lateral (
        select gc.result, gc.cache_status, gc.fetched_at, gc.expires_at, gc.updated_at
        from public.ghs_cas_cache gc
        where gc.scope_type = 'lab'
          and gc.scope_id = i.lab_id
          and gc.cas_number = regexp_replace(coalesce(i.cas_number, ''), '\s+', '', 'g')
          and gc.expires_at > now()
        order by gc.updated_at desc
        limit 1
    ) ghs on true
    where scl.center_id = p_center_id
      and scl.status = 'approved'
      and 'risk_detail' = any(scl.scope)

    union all

    select
        'cabinet_item'::text, ci.id, c.lab_id, l.name, ci.name, ci.brand,
        ci.product_number, ci.cas_no, 1, ci.capacity, 'cabinet'::text,
        c.name, null::text,
        case when ci.manufacturer_date_type in ('expiry', 'minimum_shelf_life') then ci.expiry_date else null end,
        ci.manufacturer_date_type, ci.received_date, ci.opened_date,
        ci.remaining_percent,
        coalesce(array(select jsonb_array_elements_text(coalesce(ghs.result -> 'hCodes', '[]'::jsonb))), array[]::text[]),
        ghs.cache_status, ghs.fetched_at, ghs.expires_at, ci.created_at, ci.created_at
    from public.safety_center_lab_links scl
    join public.labs l on l.id = scl.lab_id
    join public.cabinets c on c.lab_id = scl.lab_id
    join public.cabinet_items ci on ci.cabinet_id = c.id
    left join lateral (
        select gc.result, gc.cache_status, gc.fetched_at, gc.expires_at, gc.updated_at
        from public.ghs_cas_cache gc
        where gc.scope_type = 'lab'
          and gc.scope_id = c.lab_id
          and gc.cas_number = regexp_replace(coalesce(ci.cas_no, ''), '\s+', '', 'g')
          and gc.expires_at > now()
        order by gc.updated_at desc
        limit 1
    ) ghs on true
    where scl.center_id = p_center_id
      and scl.status = 'approved'
      and 'risk_detail' = any(scl.scope)
      and ci.inventory_item_id is null
    order by updated_at desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_safety_center_waste_logs(p_center_id uuid, p_created_after timestamp with time zone DEFAULT NULL::timestamp with time zone, p_created_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, lab_id uuid, lab_name text, created_at timestamp with time zone, disposal_category text, total_volume_ml numeric, handler_name text, memo text, chemicals jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if auth.uid() is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    if not public.is_safety_center_member(p_center_id) then
        raise exception 'Access denied for safety center %', p_center_id using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        return;
    end if;

    return query
    select
        wl.id,
        wl.lab_id,
        l.name,
        wl.created_at,
        wl.disposal_category,
        wl.total_volume_ml,
        wl.handler_name,
        wl.memo,
        wl.chemicals
    from public.safety_center_lab_links scl
    join public.labs l on l.id = scl.lab_id
    join public.waste_logs wl on wl.lab_id = scl.lab_id
    where scl.center_id = p_center_id
      and scl.status = 'approved'
      and 'summary' = any(scl.scope)
      and wl.voided_at is null
      and (p_created_after is null or wl.created_at >= p_created_after)
      and (p_created_before is null or wl.created_at <= p_created_before)
    order by wl.created_at desc
    limit 5000;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_safety_center_requests(p_center_id uuid)
 RETURNS TABLE(id uuid, center_id uuid, lab_id uuid, lab_name text, target_type text, target_id uuid, title text, description text, priority text, status text, due_date date, created_by uuid, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if auth.uid() is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    if not public.is_safety_center_member(p_center_id) then
        raise exception 'Access denied for safety center %', p_center_id using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        return;
    end if;

    return query
    select
        r.id,
        r.center_id,
        r.lab_id,
        l.name,
        r.target_type,
        r.target_id,
        r.title,
        r.description,
        r.priority,
        r.status,
        r.due_date,
        r.created_by,
        r.created_at,
        r.updated_at
    from public.safety_center_requests r
    join public.labs l on l.id = r.lab_id
    join public.safety_center_lab_links scl
      on scl.center_id = r.center_id
     and scl.lab_id = r.lab_id
     and scl.status = 'approved'
    where r.center_id = p_center_id
    order by
        case r.status
            when 'open' then 0
            when 'in_progress' then 1
            when 'submitted' then 2
            else 3
        end,
        r.created_at desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_safety_center_request(p_center_id uuid, p_lab_id uuid, p_title text, p_description text DEFAULT NULL::text, p_priority text DEFAULT 'normal'::text, p_due_date date DEFAULT NULL::date, p_target_type text DEFAULT NULL::text, p_target_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_user_id uuid := auth.uid();
    v_request_id uuid;
begin
    if v_user_id is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    if not public.is_safety_center_member(p_center_id, array['owner', 'manager']) then
        raise exception 'Only center owners and managers can create requests' using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        raise exception 'SAFETY_CENTER_NOT_APPROVED' using errcode = '42501';
    end if;

    if not exists (
        select 1
        from public.safety_center_lab_links scl
        where scl.center_id = p_center_id
          and scl.lab_id = p_lab_id
          and scl.status = 'approved'
    ) then
        raise exception 'Request target lab is not approved for this center' using errcode = '42501';
    end if;

    insert into public.safety_center_requests (
        center_id,
        lab_id,
        target_type,
        target_id,
        title,
        description,
        priority,
        due_date,
        created_by
    ) values (
        p_center_id,
        p_lab_id,
        nullif(p_target_type, ''),
        p_target_id,
        p_title,
        nullif(p_description, ''),
        coalesce(nullif(p_priority, ''), 'normal'),
        p_due_date,
        v_user_id
    )
    returning id into v_request_id;

    insert into public.safety_center_request_events (
        request_id,
        actor_user_id,
        actor_scope,
        event_type,
        to_status,
        body
    ) values (
        v_request_id,
        v_user_id,
        'center',
        'created',
        'open',
        nullif(p_description, '')
    );

    return v_request_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_safety_center_export(p_center_id uuid, p_format text, p_datasets text[], p_lab_ids uuid[] DEFAULT ARRAY[]::uuid[], p_filters jsonb DEFAULT '{}'::jsonb, p_row_count integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_user_id uuid := auth.uid();
    v_export_id uuid;
begin
    if v_user_id is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    if not public.is_safety_center_member(p_center_id, array['owner', 'manager']) then
        raise exception 'Only center owners and managers can export data' using errcode = '42501';
    end if;
    if not private.is_approved_safety_center_v1(p_center_id) then
        raise exception 'SAFETY_CENTER_NOT_APPROVED' using errcode = '42501';
    end if;

    if p_format not in ('xlsx', 'pdf') then
        raise exception 'Unsupported export format: %', p_format using errcode = '22023';
    end if;

    if exists (
        select 1
        from unnest(coalesce(p_datasets, array[]::text[])) as selected_dataset(dataset_name)
        where selected_dataset.dataset_name not in ('risks', 'waste', 'audit')
    ) then
        raise exception 'Unsupported export dataset' using errcode = '22023';
    end if;

    if coalesce(array_length(p_lab_ids, 1), 0) > 0 and exists (
        select 1
        from unnest(p_lab_ids) requested_lab_id
        where not exists (
            select 1
            from public.safety_center_lab_links scl
            where scl.center_id = p_center_id
              and scl.lab_id = requested_lab_id
              and scl.status = 'approved'
              and 'exports' = any(scl.scope)
        )
    ) then
        raise exception 'Export includes a lab that is not approved for this center' using errcode = '42501';
    end if;

    insert into public.safety_center_exports (
        center_id,
        user_id,
        format,
        datasets,
        lab_ids,
        filters,
        row_count
    ) values (
        p_center_id,
        v_user_id,
        p_format,
        coalesce(p_datasets, array[]::text[]),
        coalesce(p_lab_ids, array[]::uuid[]),
        coalesce(p_filters, '{}'::jsonb),
        greatest(coalesce(p_row_count, 0), 0)
    )
    returning id into v_export_id;

    return v_export_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_safety_center_request_event(p_request_id uuid, p_body text DEFAULT NULL::text, p_to_status text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_user_id uuid := auth.uid();
    v_center_id uuid;
    v_lab_id uuid;
    v_from_status text;
    v_actor_scope text;
begin
    if v_user_id is null then
        raise exception 'Authentication is required' using errcode = '28000';
    end if;

    select r.center_id, r.lab_id, r.status
    into v_center_id, v_lab_id, v_from_status
    from public.safety_center_requests r
    where r.id = p_request_id;

    if not found then
        raise exception 'Safety center request not found' using errcode = 'P0002';
    end if;

    if public.is_safety_center_member(v_center_id, array['owner', 'manager'])
       and private.is_approved_safety_center_v1(v_center_id) then
        v_actor_scope := 'center';
    elsif exists (
        select 1
        from public.lab_members lm
        where lm.lab_id = v_lab_id
          and lm.user_id = v_user_id
    ) then
        v_actor_scope := 'lab';
    else
        raise exception 'Access denied for request %', p_request_id using errcode = '42501';
    end if;

    if p_to_status is not null and p_to_status not in ('open', 'in_progress', 'submitted', 'resolved') then
        raise exception 'Unsupported request status: %', p_to_status using errcode = '22023';
    end if;

    if v_actor_scope = 'lab' and p_to_status = 'resolved' and v_from_status is distinct from 'resolved'
       and exists (
         select 1
         from public.safety_center_lab_links scl
         join public.safety_centers sc on sc.id = scl.center_id
         where scl.center_id = v_center_id
           and scl.lab_id = v_lab_id
           and scl.status = 'approved'
           and sc.status = 'approved'
       ) then
        raise exception 'LAB_CANNOT_RESOLVE_REQUEST' using errcode = '42501';
    end if;

    if v_actor_scope = 'lab' and v_from_status = 'resolved' and p_to_status is not null and p_to_status <> 'resolved' then
        raise exception 'LAB_CANNOT_REOPEN_REQUEST' using errcode = '42501';
    end if;

    if p_to_status is not null and p_to_status is distinct from v_from_status then
        update public.safety_center_requests
        set status = p_to_status
        where id = p_request_id;
    end if;

    insert into public.safety_center_request_events (
        request_id,
        actor_user_id,
        actor_scope,
        event_type,
        from_status,
        to_status,
        body
    ) values (
        p_request_id,
        v_user_id,
        v_actor_scope,
        case when p_to_status is not null and p_to_status is distinct from v_from_status then 'status_change' else 'comment' end,
        v_from_status,
        p_to_status,
        nullif(p_body, '')
    );
end;
$function$;

-- 2. Shared AI answers -----------------------------------------------------------
-- Only the server reads and writes this cache. The client stopped in May 2026.
drop policy "Allow authenticated read access to ai_api_cache" on public.ai_api_cache;
revoke all on table public.ai_api_cache from public, anon, authenticated;

-- 3. Account deletion ------------------------------------------------------------
-- Accounts are deleted through the deletion job, which also removes the files.
-- This older shortcut skipped it and no released app calls it any more.
revoke execute on function public.delete_user() from public, anon, authenticated;

-- 4. Last lab admin --------------------------------------------------------------
-- leave_lab keeps the last admin in the lab. Apply the same rule to the two
-- other ways of ending one's own membership, so no lab is left without an admin.
alter policy "Users can delete own membership" on public.lab_members
  using (user_id = (select auth.uid()) and role <> 'admin');
CREATE OR REPLACE FUNCTION public.remove_lab_member(target_lab_id uuid, target_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    -- Check if caller is an admin OR the user is removing themselves
    IF auth.uid() != target_user_id AND NOT EXISTS (
        SELECT 1 FROM public.lab_members
        WHERE lab_id = target_lab_id
        AND user_id = auth.uid()
        AND role = 'admin'
    ) THEN
        RAISE EXCEPTION 'Only admins can remove other members';
    END IF;

    -- Removing oneself is leaving, with the same check for the last admin
    IF auth.uid() = target_user_id THEN
        RETURN public.leave_lab(target_lab_id);
    END IF;

    -- Remove member
    DELETE FROM public.lab_members
    WHERE lab_id = target_lab_id
    AND user_id = target_user_id;

    RETURN jsonb_build_object('success', true);
END;
$function$;

-- 5. SDS files -------------------------------------------------------------------
-- A registered file belongs to its record, which only the uploader or a lab
-- admin may delete. The app deletes the record first and then the file, and
-- cleans up an upload that could not be registered; both still work.
create function private.can_delete_sds_object_v1(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_sds_object_v1(p_name)
    and not exists (select 1 from public.inventory_sds_documents d where d.object_path = p_name)
$$;
revoke all on function private.can_delete_sds_object_v1(text) from public, anon, authenticated, service_role;
grant execute on function private.can_delete_sds_object_v1(text) to authenticated;
drop policy inventory_sds_objects_delete_v1 on storage.objects;
create policy inventory_sds_objects_delete_v1 on storage.objects for delete to authenticated
  using (bucket_id = 'inventory-sds' and private.can_delete_sds_object_v1(name));

-- 6. Where a bottle is kept ------------------------------------------------------
-- The inventory functions only accept a cabinet or storage location of the same
-- lab (or the same person). Older apps write the table directly; hold them to
-- the same rule, or a removal would be logged in another lab's cabinet history.
create function private.guard_inventory_links_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cabinet_id is not null and not exists (
    select 1 from public.cabinets c
    where c.id = new.cabinet_id
      and c.lab_id is not distinct from new.lab_id
      and (new.lab_id is not null or c.user_id = new.user_id)
  ) then
    raise exception 'Cabinet is outside the item scope' using errcode = '42501';
  end if;
  if new.storage_location_id is not null and not exists (
    select 1 from public.storage_locations sl
    where sl.id = new.storage_location_id
      and sl.lab_id is not distinct from new.lab_id
      and (new.lab_id is not null or sl.user_id = new.user_id)
  ) then
    raise exception 'Storage location is outside the item scope' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function private.guard_inventory_links_v1() from public, anon, authenticated, service_role;
create trigger inventory_links_in_scope_v1
  before insert or update of cabinet_id, storage_location_id, lab_id, user_id on public.inventory
  for each row when (current_user in ('anon', 'authenticated'))
  execute function private.guard_inventory_links_v1();

-- 7. Feedback --------------------------------------------------------------------
-- The only table a signed-out caller may write. Keep the fields the operators
-- fill in out of the sender's hands, and bound how much one day can add: 100
-- messages per account and 300 from signed-out senders, where the service has
-- received three in total so far.
create function private.guard_feedback_insert_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := case when new.user_id is null then 300 else 100 end;
begin
  if (
    select count(*) from (
      select 1 from public.feedback f
      where f.created_at > now() - interval '24 hours' and f.user_id is not distinct from new.user_id
      limit v_limit
    ) recent
  ) >= v_limit then
    -- The Data API answers 429 for this code.
    raise exception 'FEEDBACK_LIMIT_REACHED' using errcode = 'PT429';
  end if;
  new.created_at := now();
  new.updated_at := now();
  new.status := 'new';
  new.resolved := false;
  new.resolved_at := null;
  new.resolved_by := null;
  new.developer_note := null;
  new.message := left(new.message, 20000);
  new.contact := left(new.contact, 500);
  new.user_agent := left(new.user_agent, 1000);
  return new;
end
$$;
revoke all on function private.guard_feedback_insert_v1() from public, anon, authenticated, service_role;
create trigger feedback_guard_insert_v1
  before insert on public.feedback
  for each row when (current_user in ('anon', 'authenticated'))
  execute function private.guard_feedback_insert_v1();

commit;
