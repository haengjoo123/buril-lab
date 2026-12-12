-- Local synthetic records. Keep save and restore in the authenticated RPC path.
begin;
do $test$
declare
  uid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); iid uuid:=gen_random_uuid();
  lo uuid:=gen_random_uuid(); hi uuid:=gen_random_uuid(); tid uuid; rev bigint;
  rows jsonb; item jsonb; legacy jsonb;
begin
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.cabinets(id,name,user_id,width,height,depth) values(cid,'Adjustable',uid,6,3,3);
  insert into public.cabinet_shelves(id,cabinet_id,level,dividers) values(lo,cid,0,'[]'),(hi,cid,1,'[]');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  select layout_revision into rev from public.cabinets where id=cid;
  if public.get_cabinet_state_v2(cid)#>>'{shelves,0,height_weight}' is distinct from '100'
    then raise exception 'Missing equal default'; end if;

  item:=jsonb_build_object('id',iid,'name','Tall','template','H','width',18,'position',41,'depth_position',50);
  legacy:=jsonb_build_array(
    jsonb_build_object('id',lo,'level',0,'dividers','[]'::jsonb,'items',jsonb_build_array(item)),
    jsonb_build_object('id',hi,'level',1,'dividers','[]'::jsonb,'items','[]'::jsonb));
  rows:=jsonb_set(jsonb_set(legacy,'{0,height_weight}','120'),'{1,height_weight}','80');
  rev:=public.save_cabinet_state_v2(cid,rows,6,3,3,rev,'{}','{}');
  rev:=public.save_cabinet_state_v2(cid,legacy,6,3,3,rev,'{}','{}');
  if public.get_cabinet_state_v2(cid)#>>'{shelves,0,height_weight}' is distinct from '120'
    then raise exception 'Legacy client reset existing weights'; end if;

  begin
    perform public.save_cabinet_state_v2(cid,jsonb_set(rows,'{0,height_weight}','80'),6,3,3,rev,'{}','{}');
    raise exception 'Height-only change crushed a container';
  exception when others then if sqlerrm not like 'CABINET_SPACE_REQUIRED%' then raise; end if; end;
  begin
    perform public.save_cabinet_state_v2(cid,jsonb_set(rows,'{1,height_weight}','1'),6,3,3,rev,'{}','{}');
    raise exception 'Empty shelf below minimum accepted';
  exception when others then if sqlerrm<>'CABINET_SHELF_LIMIT' then raise; end if; end;

  rows:=jsonb_set(jsonb_set(jsonb_set(rows,'{0,items}','[]'),'{0,height_weight}','80'),'{1,height_weight}','120');
  rev:=public.save_cabinet_state_v2(cid,rows,6,3,3,rev,'{}',array[iid]);
  select id into tid from public.cabinet_trash where cabinet_id=cid;
  perform public.restore_cabinet_trash_v2(cid,tid,rev);
  if not exists(select 1 from public.cabinet_items where id=iid and shelf_id=hi)
    then raise exception 'Restore must skip the short shelf'; end if;

  -- A shelf removed together with its contents must retain its old allocation.
  select layout_revision into rev from public.cabinets where id=cid;
  rev:=public.save_cabinet_state_v2(cid,rows-1,6,3,3,rev,array[hi],array[iid]);
  select id into tid from public.cabinet_trash where cabinet_id=cid;
  perform public.restore_cabinet_trash_v2(cid,tid,rev);
  if not exists(select 1 from public.cabinet_shelves where id=hi and height_weight=120)
      or not exists(select 1 from public.cabinet_items where id=iid and shelf_id=hi)
    then raise exception 'Shelf restore changed height or contents'; end if;
end $test$;
rollback;
