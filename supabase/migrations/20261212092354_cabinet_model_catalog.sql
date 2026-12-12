-- Model dimensions in world units at base_width. Kept in sync with
-- src/utils/reagentModels.json by cabinetModelDatabase.test.ts.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function private.cabinet_model_factor_v3(p_template text, p_axis text)
returns numeric language sql immutable strict set search_path = pg_catalog as $$
  select (case p_axis when 'x' then m.x when 'y' then m.y when 'z' then m.z end) / m.base_width
  from (values
      ('A', 8, 0.37088, 0.87685, 0.37934),
      ('B', 10, 0.44455, 0.99359, 0.4456),
      ('C', 8, 0.48773, 0.99768, 0.48572),
      ('D', 10, 0.40191, 0.99735, 0.4069),
      ('F', 7, 0.315, 0.79, 0.315),
      ('G', 11, 0.61, 1.2, 0.385),
      ('H', 18, 0.9, 1.49, 0.62),
      ('I', 6, 0.28, 0.554, 0.28),
      ('J', 16, 0.81, 0.685, 0.49),
      ('K', 15, 0.77, 0.505, 0.55)
  ) as m(code, base_width, x, y, z)
  where m.code = case when p_template = 'E' then 'C' else p_template end
$$;
revoke all on function private.cabinet_model_factor_v3(text,text) from public, anon, authenticated, service_role;

create or replace function private.cabinet_depth_pct_v2(p_template text, p_width numeric, p_cabinet_depth numeric)
returns numeric language sql immutable strict set search_path = pg_catalog as $$
  select private.cabinet_model_factor_v3(p_template,'z') * p_width / p_cabinet_depth * 100
$$;
create or replace function private.cabinet_visual_width_pct_v2(p_template text, p_width numeric, p_cabinet_width numeric)
returns numeric language sql immutable strict set search_path = pg_catalog as $$
  select private.cabinet_model_factor_v3(p_template,'x') * p_width / p_cabinet_width * 100
$$;

-- Preserve the existing signatures, permissions, audit, revision and idempotency
-- checks. Fail the transaction if a reviewed fragment has changed upstream.
do $migration$
declare
  def text;
  patch record;
  axis record;
  old_case text;
begin
  def := pg_get_functiondef('public.save_cabinet_state_atomic(uuid,jsonb,integer,integer,integer)'::regprocedure);
  if strpos(def, $old$if v_template is null or v_template <> all(array['A', 'B', 'C', 'D']::text[]) then$old$) = 0
    then raise exception 'Unexpected cabinet save validator'; end if;
  -- Older clients serialize unknown models as A. Require an explicit catalog
  -- version when changing a stored new model to a legacy type.
  execute replace(def, $old$if v_template is null or v_template <> all(array['A', 'B', 'C', 'D']::text[]) then$old$,
    $new$if (v_item->>'model_catalog') is distinct from '2' and v_template in ('A','B','C','D')
               and exists (select 1 from public.cabinet_items ci where ci.cabinet_id=p_cabinet_id
                 and ci.id=v_item_id and ci.template in ('F','G','H','I','J','K')) then
                raise exception 'CABINET_CLIENT_UPDATE_REQUIRED';
            end if;
            if v_template is null or v_template not in ('A','B','C','D','F','G','H','I','J','K') then$new$);

  def := pg_get_functiondef('public.move_inventory_records_v2(jsonb,jsonb,uuid)'::regprocedure);
  if strpos(def, $old$v_template not in ('A', 'B', 'C', 'D')$old$) = 0
    or strpos(def, 'v_moved_items := v_moved_items ||') = 0
    or strpos(def, 'v_receipt := jsonb_build_object(') = 0
    then raise exception 'Unexpected inventory move validator'; end if;
  def := replace(def, $old$v_template not in ('A', 'B', 'C', 'D')$old$,
    $new$v_template is null or v_template not in ('A','B','C','D','F','G','H','I','J','K')$new$);
  def := replace(def, 'v_moved_items := v_moved_items ||', $new$if v_destination_type = 'cabinet'
           and v_cabinet_item_before->>'template' in ('F','G','H','I','J','K')
           and v_template is distinct from (v_cabinet_item_before->>'template') then
            raise exception 'CABINET_CLIENT_UPDATE_REQUIRED';
        end if;
        v_moved_items := v_moved_items ||$new$);
  execute replace(def, 'v_receipt := jsonb_build_object(', $new$if v_destination_type = 'cabinet' then
        perform private.validate_cabinet_geometry_v2(v_destination_cabinet_id);
    end if;
    v_receipt := jsonb_build_object($new$);

  for patch in select * from (values
    ('private.validate_cabinet_geometry_v2(uuid)'::regprocedure, 'i.template', 'xyz'),
    ('private.find_cabinet_restore_position_v3(uuid,jsonb)'::regprocedure, 'template', 'xyz'),
    ('private.find_cabinet_restore_position_v3(uuid,jsonb)'::regprocedure, 'ci.template', 'xz'),
    ('public.restore_cabinet_trash_v2(uuid,uuid,bigint)'::regprocedure, 'a.template', 'y')
  ) as t(fn, field, axes) loop
    def := pg_get_functiondef(patch.fn);
    if patch.field = 'template' then
      if strpos(def, $old$template not in ('A','B','C','D')$old$) = 0
        then raise exception 'Unexpected restore validator'; end if;
      def := replace(def, $old$template not in ('A','B','C','D')$old$,
        $new$private.cabinet_model_factor_v3(template,'x') is null$new$);
    end if;
    for axis in select * from (values
      ('x', $x$when 'A' then .37088/8 when 'B' then .44455/10 when 'C' then .48773/8 else .40191/10 end$x$),
      ('y', $y$when 'A' then .87685/8 when 'B' then .99359/10 when 'C' then .99768/8 else .99735/10 end$y$),
      ('z', $z$when 'A' then .37934/8 when 'B' then .44560/10 when 'C' then .48572/8 else .40690/10 end$z$)
    ) as dims(k, expr) where strpos(patch.axes,k)>0 loop
      old_case := 'case ' || patch.field || ' ' || axis.expr;
      if strpos(def,old_case)=0 then raise exception 'Unexpected dimensions for % %',patch.fn,axis.k; end if;
      def := replace(def,old_case,format('private.cabinet_model_factor_v3(%s,%L)',patch.field,axis.k));
    end loop;
    execute def;
  end loop;
end $migration$;

commit;
