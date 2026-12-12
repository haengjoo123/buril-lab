-- Keep existing cabinets evenly spaced, and old clients' saves lossless.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.cabinet_shelves add column height_weight integer not null default 100
  check (height_weight between 1 and 10000);

-- Mirror reagentPlacementMetrics.ts. Only the free space is shared proportionally.
create function private.cabinet_shelf_clearances(p_cabinet_id uuid)
returns table(shelf_id uuid, clearance numeric)
language sql stable security invoker set search_path = '' as $$
  select s.id, (c.height - .02 - (count(*) over () - 1) * .2)
               * s.height_weight / sum(s.height_weight) over ()
  from public.cabinet_shelves s join public.cabinets c on c.id = s.cabinet_id
  where s.cabinet_id = p_cabinet_id;
$$;
revoke all on function private.cabinet_shelf_clearances(uuid) from public, anon, authenticated, service_role;

-- Keep the existing RPC signatures, grants, revision checks and trash handling.
-- Abort on unexpected definitions rather than leaving any path on equal spacing.
do $migration$
declare
  patch record;
  def text;
  edit text[];
begin
  for patch in select * from (values
    ('public.save_cabinet_state_atomic(uuid,jsonb,integer,integer,integer)'::regprocedure, array[
      ['(id, cabinet_id, level, dividers)', '(id, cabinet_id, level, dividers, height_weight)'],
      [$old$v_level, v_shelf->'dividers')$old$,
       $new$v_level, v_shelf->'dividers', coalesce((v_shelf->>'height_weight')::integer, 100))$new$],
      ['dividers = excluded.dividers;',
       $new$dividers = excluded.dividers,
            height_weight = coalesce((v_shelf->>'height_weight')::integer, cabinet_shelves.height_weight);$new$]
    ]),
    ('public.save_cabinet_state_v2(uuid,jsonb,integer,integer,integer,bigint,uuid[],uuid[])'::regprocedure, array[
      ['jsonb_build_array(s.id,s.level,s.dividers)', 'jsonb_build_array(s.id,s.level,s.dividers,s.height_weight)']
    ]),
    ('private.validate_cabinet_geometry_v2(uuid)'::regprocedure, array[
      ['(c.height-.02-(sc.n-1)*.2)/sc.n as clearance', 'sc.clearance'],
      ['select 1 from public.cabinets c cross join lateral (select count(*)::numeric n from public.cabinet_shelves where cabinet_id=c.id) sc where c.id=p_cabinet_id and (c.height-.02-(sc.n-1)*.2)/sc.n<.2',
       'select 1 from private.cabinet_shelf_clearances(p_cabinet_id) sc where sc.clearance<.2'],
      ['cross join lateral (select count(*)::numeric n from public.cabinet_shelves where cabinet_id=c.id) sc',
       'join private.cabinet_shelf_clearances(p_cabinet_id) sc on sc.shelf_id=s.id']
    ]),
    ('private.find_cabinet_restore_position_v3(uuid,jsonb)'::regprocedure, array[
      ['if physical_height+.05>(c.height-.02-(shelf_count-1)*.2)/shelf_count then return; end if;', ''],
      ['for shelf in select s.* from public.cabinet_shelves s where s.cabinet_id=p_cabinet_id',
       'for shelf in select s.* from public.cabinet_shelves s
    join private.cabinet_shelf_clearances(p_cabinet_id) sc on sc.shelf_id=s.id
    where s.cabinet_id=p_cabinet_id and physical_height+.05<=sc.clearance']
    ]),
    ('public.restore_cabinet_trash_v2(uuid,uuid,bigint)'::regprocedure, array[
      ['cabinet_shelves(id,cabinet_id,level,dividers,created_at)',
       'cabinet_shelves(id,cabinet_id,level,dividers,created_at,height_weight)'],
      [$old$slot,s->'dividers',(s->>'created_at')::timestamptz);$old$,
       $new$slot,s->'dividers',(s->>'created_at')::timestamptz,coalesce((s->>'height_weight')::integer,100));$new$],
      ['(c.height-.02-(shelf_count-1)*.2)/shelf_count<.2',
       'exists(select 1 from private.cabinet_shelf_clearances(p_cabinet_id) sc where sc.clearance<.2)'],
      ['from public.cabinet_items a where a.cabinet_id=p_cabinet_id',
       'from public.cabinet_items a join private.cabinet_shelf_clearances(p_cabinet_id) sc on sc.shelf_id=a.shelf_id where a.cabinet_id=p_cabinet_id'],
      ['>(c.height-.02-(shelf_count-1)*.2)/shelf_count', '>sc.clearance']
    ])
  ) as t(fn, edits) loop
    def := pg_get_functiondef(patch.fn);
    foreach edit slice 1 in array patch.edits loop
      if strpos(def, edit[1]) = 0 then raise exception 'Unexpected definition for %: %', patch.fn, edit[1]; end if;
      def := replace(def, edit[1], edit[2]);
    end loop;
    execute def;
  end loop;
end $migration$;

commit;
