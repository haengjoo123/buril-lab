-- Synthetic accounts only. Exercise the same RPCs and row permissions as the UI.
begin;
do $test$
declare
  uid uuid:=gen_random_uuid(); src uuid:=gen_random_uuid(); dest uuid:=gen_random_uuid();
  s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); dst uuid:=gen_random_uuid();
  tid uuid; revision bigint; request uuid:=gen_random_uuid();
  codes text[]:=array['A','B','C','D','F','G','H','I','J','K'];
  widths int[]:=array[8,10,8,10,7,11,18,6,16,15];
  items jsonb:='[]'; targets jsonb:='[]'; shelves jsonb; payload jsonb;
  iid uuid; inv uuid; item jsonb; response jsonb;
begin
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.cabinets(id,name,user_id,width,height,depth)
    values(src,'Original',uid,6,6,3),(dest,'Destination',uid,6,6,3);
  insert into public.cabinet_shelves(id,cabinet_id,level,dividers)
    values(s1,src,0,'[]'),(s2,src,1,'[]'),(dst,dest,0,'[]');
  for k in 1..10 loop
    iid:=gen_random_uuid(); inv:=gen_random_uuid();
    insert into public.inventory(id,user_id,name,storage_type,cabinet_id) values(inv,uid,codes[k],'cabinet',src);
    item:=jsonb_build_object('id',iid,'inventory_item_id',inv,'name',codes[k],'template',codes[k],
      'width',widths[k],'position',10+20*((k-1)%5)-widths[k]/2.0,'depth_position',case when k>5 then 75 else 25 end);
    items:=items||jsonb_build_array(item);
    targets:=targets||jsonb_build_array(jsonb_build_object('item_source','inventory','item_id',inv,
      'placement',(item-'id'-'inventory_item_id'-'name')||jsonb_build_object('shelf_id',dst)));
  end loop;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  shelves:=jsonb_build_array(jsonb_build_object('id',s1,'level',0,'dividers','[]'::jsonb,'items','[]'::jsonb),
    jsonb_build_object('id',s2,'level',1,'dividers','[]'::jsonb,'items','[]'::jsonb));
  select layout_revision into revision from public.cabinets where id=src;
  payload:=jsonb_set(shelves,'{0,items}',items);
  revision:=public.save_cabinet_state_v2(src,payload,6,6,3,revision,'{}','{}');
  if (select count(*) from public.cabinet_items where cabinet_id=src and template=name)<>10 then
    raise exception 'Save lost model codes'; end if;
  begin
    perform public.save_cabinet_state_v2(src,jsonb_set(payload,'{0,items,7,template}','"A"'),6,6,3,revision,'{}','{}');
    raise exception 'Stale catalog allowed to overwrite a vial';
  exception when others then if sqlerrm<>'CABINET_CLIENT_UPDATE_REQUIRED' then raise; end if; end;
  begin
    perform public.save_cabinet_state_v2(src,jsonb_set(payload,'{0,dividers}','[30]'),6,6,3,revision,'{}','{}');
    raise exception 'Divider intersects carboy';
  exception when others then if sqlerrm not like 'CABINET_SPACE_REQUIRED%' then raise; end if; end;
  begin
    perform public.save_cabinet_state_v2(src,payload,6,3,3,revision,'{}','{}');
    raise exception 'Carboy exceeds clearance';
  exception when others then if sqlerrm not like 'CABINET_SPACE_REQUIRED%' then raise; end if; end;
  revision:=public.save_cabinet_state_v2(src,jsonb_set(shelves,'{1,items}',items),6,6,3,revision,'{}','{}');
  revision:=public.save_cabinet_state_v2(src,shelves,6,6,3,revision,'{}',
    array(select (value->>'id')::uuid from jsonb_array_elements(items)));
  select id into tid from public.cabinet_trash where cabinet_id=src;
  perform public.restore_cabinet_trash_v2(src,tid,revision);
  if (select count(*) from public.cabinet_items i join jsonb_array_elements(items) j on (j->>'id')::uuid=i.id
      where i.shelf_id=s2 and i.template=j->>'template' and i.inventory_item_id=(j->>'inventory_item_id')::uuid
        and i.position=(j->>'position')::numeric and i.depth_position=(j->>'depth_position')::numeric)<>10
    then raise exception 'Restore changed models, links or placement'; end if;
  payload:=jsonb_build_object('storage_type','cabinet','cabinet_id',dest);
  response:=public.move_inventory_records_v2(targets,payload,request);
  if response->>'moved_count'<>'10' then raise exception 'Incomplete move'; end if;
  response:=public.move_inventory_records_v2(targets,payload,request);
  if response->>'idempotent'<>'true' or (select count(*) from public.cabinet_items i
      join public.inventory inv on inv.id=i.inventory_item_id where inv.cabinet_id=dest and i.shelf_id=dst
      and i.template=inv.name)<>10 or (select count(*) from public.inventory where user_id=uid)<>10
    then raise exception 'Repeated move changed models or inventory'; end if;
end $test$;
rollback;
