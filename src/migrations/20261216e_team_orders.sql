-- 2026-12-16 チームどうしの発注（足すだけ）。あるチームの案件の明細を、ほかのチームに頼む。
--  頼む側：ふつうの発注（orders）に to_org（頼んだチーム）が入る。金額は今までどおり工程の発注金額＝この案件の原価
--  受ける側：頼まれたチームの台帳に案件が1件できる（from_order＝元の発注、from_org＝頼んだチーム）。依頼元は頼んだチームの名前。
--            元の顧客の名前・顧客への販売価格・ほかの行は写さない。受ける側の販売単価＝頼む側の原価の単価
alter table orders add column if not exists to_org text default '';
alter table cases add column if not exists from_order text default '';
alter table cases add column if not exists from_org text default '';
create index if not exists cases_from_order on cases(from_order) where coalesce(from_order,'')<>'';

create or replace function team_order_send(p_order text) returns text
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; c cases%rowtype; nid text; amt bigint; fname text;
begin
  if my_role() not in ('hq','staff') then raise exception '台帳を書ける人だけが頼める'; end if;
  select * into o from orders where id=p_order; if not found then raise exception 'その発注は無い'; end if;
  if my_role()<>'hq' and o.org<>my_org() then raise exception '自分のチームの発注だけ頼める'; end if;
  if coalesce(o.to_org,'')='' or o.to_org=o.org then raise exception '頼むチームが決まっていない'; end if;
  if not exists(select 1 from orgs where id=o.to_org and coalesce(active,true)) then raise exception 'そのチームは無い（または止まっている）'; end if;
  select id into nid from cases where from_order=o.id limit 1;
  if nid is not null then return nid; end if;   -- もう頼んである（2回押しても案件は増やさない）
  select * into c from cases where id=o.case_id; if not found then raise exception '元の案件が無い'; end if;
  select name into fname from orgs where id=o.org;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  nid := 'CT'||substr(replace(gen_random_uuid()::text,'-',''),1,10);
  insert into cases(id,org,client,prop,kind,st,live,ord,sales,kisan,want,plan,addr,key_info,madori,keyx,warr,memo,src,from_order,from_org)
    values (nid,o.to_org,coalesce(fname,''),c.prop,c.kind,'受注',true,'未',amt,o.start_date,coalesce(o.end_date,o.start_date),coalesce(o.end_date,o.start_date),
            c.addr,c.key_info,c.madori,c.keyx,c.warr,coalesce(o.memo,''),'チームから',o.id,o.org);
  insert into lines(id,org,case_id,no,name,spec,qty,unit,sell,price,kind,memo,src)
    select 'LT'||substr(replace(gen_random_uuid()::text,'-',''),1,12), o.to_org, nid, row_number() over (order by l.no nulls last, l.id),
           l.name, l.spec, coalesce(l.cost_qty,l.qty), coalesce(nullif(l.cost_unit,''),l.unit), coalesce(l.price,0), 0, coalesce(o.kind,l.kind), '', 'チームから'
    from lines l where l.order_id=o.id and not coalesce(l.cut,false);
  return nid;
end $$;
revoke execute on function team_order_send(text) from public, anon;
grant execute on function team_order_send(text) to authenticated;

-- 受けたチームが完工にしたら、頼んだ側の発注を「完了」にする（完工を取り消したら「送付済」に戻す）
create or replace function team_order_done() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.from_order,'')='' then return new; end if;
  if new.done is not null and old.done is null then
    update orders set st='完了' where id=new.from_order and st<>'完了';
    update procs set prog='完了' where order_id=new.from_order and coalesce(prog,'')<>'完了';
  elsif new.done is null and old.done is not null then
    update orders set st='送付済' where id=new.from_order and st='完了';
    update procs set prog='' where order_id=new.from_order and prog='完了';
  end if;
  return new;
end $$;
drop trigger if exists team_order_done_t on cases;
create trigger team_order_done_t after update of done on cases for each row execute function team_order_done();
