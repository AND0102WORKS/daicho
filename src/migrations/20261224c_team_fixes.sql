-- 2026-12-24 チーム（本部＋A〜D）で使い始める前の直し。足すだけ（列・表・関数・トリガー・行ごとの決まり。消さない・型は変えない）
--  先に 20261222a_vendor_teams.sql と 20261223b_cancel_keep.sql を適用しておく
--  1) 本部の人（管理者と、本部の所属のスタッフ・閲覧だけの人）は全チームを読める。本部のスタッフは全チームを書ける
--  2) 所属（org）は「移す」の関数だけが変える。古い画面からの保存で、案件だけ前のチームへ戻らない
--  3) チームどうしの発注：決めた金額を控える・金額が変わった／追加／受けられない／取り消し を相手に伝える・頼まれた印を守る・消せない
--  4) 精算書：締めた分を控えて、二重に数えない。締めた月に入らなかった分は、次の締めていない月に「前の月の分」として出す
--  5) 「チームが払う」業者の請求書は、そのチームの分にする（本部の支払・振込に出さない）
--  6) チームの人が、自分のチームの完了報告が請求済み・支払済みかを読める
--  7) 写真・ファイルの保存領域を、チームごとに仕切る
--  8) 案件1件を別のチームへ移す

-- ---------- 1) 本部の人 ----------
create or replace function is_hq() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role()='hq' or (my_role()='staff' and my_org()='hq'), false) $$;
create or replace function sees_all() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role()='hq' or (my_role() in ('staff','viewer') and my_org()='hq'), false) $$;
revoke execute on function is_hq(), sees_all() from public, anon;
grant execute on function is_hq(), sees_all() to authenticated;
do $$ declare t text; begin
  foreach t in array array['cases','procs','lines','orders','clients','receipts','reports','invoices','bills','afters','mats','photos','payments','inbox'] loop
    execute format('drop policy if exists sel_%1$s on %1$I; create policy sel_%1$s on %1$I for select using (sees_all() or org=my_org())', t);
    execute format('drop policy if exists ins_%1$s on %1$I; create policy ins_%1$s on %1$I for insert with check (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
    execute format('drop policy if exists upd_%1$s on %1$I; create policy upd_%1$s on %1$I for update using (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
    execute format('drop policy if exists del_%1$s on %1$I; create policy del_%1$s on %1$I for delete using (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
  end loop;
  foreach t in array array['notify_log','vendor_push'] loop
    execute format('drop policy if exists sel_%1$s on %1$I; create policy sel_%1$s on %1$I for select using (sees_all() or org=my_org())', t);
  end loop;
end $$;

-- ---------- 2) 所属は「移す」の関数だけが変える ----------
-- 台帳の画面からの保存（ログインしている人）では、行の所属を変えない。顧客を別のチームへ移したあと、古い画面のまま直しても、案件だけ前のチームへ戻らない
create or replace function team_sys() returns boolean language sql stable as $$ select coalesce(current_setting('app.team_sys', true),'')='1' $$;
create or replace function org_keep() returns trigger language plpgsql set search_path = public as $$
begin
  if new.org is distinct from old.org and auth.uid() is not null and not team_sys() then new.org := old.org; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['cases','procs','lines','orders','clients','reports','invoices','bills','afters','mats','photos'] loop
    execute format('drop trigger if exists org_keep on %1$I; create trigger org_keep before update on %1$I for each row execute function org_keep()', t);
  end loop;
end $$;
create or replace function move_cases_org(p_ids text[], p_org text, p_dry boolean) returns int
language plpgsql security definer set search_path = public as $$
declare t text; n int; tot int := 0;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if not p_dry then perform set_config('app.team_sys','1',true); end if;
  for t in select * from org_case_tables() loop
    execute format('select count(*) from %I where case_id = any($1) and org<>$2', t) into n using p_ids, p_org;
    tot := tot + n;
    if not p_dry and n>0 then execute format('update %I set org=$2 where case_id = any($1) and org<>$2', t) using p_ids, p_org; end if;
  end loop;
  if not p_dry then update cases set org=p_org where id = any(p_ids) and org<>p_org; perform set_config('app.team_sys','',true); end if;
  return tot;
end $$;
create or replace function move_client_org(p_client text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl clients%rowtype; ids text[]; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into cl from clients where id=p_client; if not found then raise exception 'その顧客は無い'; end if;
  if not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  if cl.org=p_org then return jsonb_build_object('cases',0,'live',0,'rows',0,'bills',0,'recv',0); end if;
  if exists(select 1 from clients where org=p_org and name=cl.name) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=cl.org and (client_id=cl.id or (coalesce(client_id,'')='' and client=cl.name));
  select count(*) into nb from bills where org=cl.org and (client_id=cl.id or client=cl.name);
  select count(*) into nr from receipts where org=cl.org and (client_id=cl.id or client=cl.name);
  if not p_dry then perform set_config('app.team_sys','1',true); update clients set org=p_org where id=cl.id; end if;
  rows := move_cases_org(ids, p_org, p_dry);
  if not p_dry then
    perform set_config('app.team_sys','1',true);
    update bills set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name);
    update receipts r set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name)
      and not exists(select 1 from receipts x where x.org=p_org and x.client=r.client and x.month=r.month);
    perform set_config('app.team_sys','',true);
  end if;
  return jsonb_build_object('cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
create or replace function move_org_all(p_from text, p_to text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids text[]; nc int; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if p_from=p_to then raise exception '同じところへは移せない'; end if;
  if not exists(select 1 from orgs where id=p_to) then raise exception 'そのチームは無い'; end if;
  if exists(select 1 from clients a join clients b on b.name=a.name and b.org=p_to where a.org=p_from) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=p_from;
  select count(*) into nc from clients where org=p_from;
  select count(*) into nb from bills where org=p_from;
  select count(*) into nr from receipts where org=p_from;
  if not p_dry then perform set_config('app.team_sys','1',true); update clients set org=p_to where org=p_from; end if;
  rows := move_cases_org(ids, p_to, p_dry);
  if not p_dry then
    perform set_config('app.team_sys','1',true);
    update bills set org=p_to where org=p_from;
    update receipts r set org=p_to where org=p_from and not exists(select 1 from receipts x where x.org=p_to and x.client=r.client and x.month=r.month);
    perform set_config('app.team_sys','',true);
  end if;
  return jsonb_build_object('clients',nc,'cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;

-- ---------- 8) 案件1件を別のチームへ移す（本部の管理者だけ。間違えて本部や別のチームに立てた案件を直す） ----------
--  チームどうしの発注がある案件・請求書に載せた案件・締めた精算に入った案件は移さない。顧客の登録は移さない（移す先に同じ名前の顧客がいれば、そこにつながる）
create or replace function move_case_org(p_case text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cases%rowtype; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into c from cases where id=p_case; if not found then raise exception 'その案件は無い'; end if;
  if not exists(select 1 from orgs where id=p_org and coalesce(active,true)) then raise exception 'そのチームは無い'; end if;
  if c.org=p_org then raise exception 'もうそのチームに入っている'; end if;
  if coalesce(c.from_order,'')<>'' then raise exception 'ほかのチームから頼まれた案件は移せない'; end if;
  if exists(select 1 from orders o where o.case_id=c.id and coalesce(o.to_org,'')<>'' and o.st<>'取り消し') then raise exception 'ほかのチームに頼んである案件は移せない'; end if;
  if exists(select 1 from bills b, jsonb_array_elements(case when jsonb_typeof(b.items)='array' then b.items else '[]'::jsonb end) x where b.org=c.org and x->>'case_id'=c.id) then raise exception '請求書に載せた案件は移せない（顧客ごと移してください）'; end if;
  if exists(select 1 from team_settle_marks k where (k.kind='own' and k.ref=c.id) or (k.kind='vendor' and k.ref in (select id from procs where case_id=c.id))) then raise exception '締めた精算書に入っている案件は移せない'; end if;
  rows := move_cases_org(array[c.id], p_org, p_dry);
  return jsonb_build_object('rows',rows,'client_there',exists(select 1 from clients where org=p_org and name=c.client));
end $$;
revoke execute on function move_case_org(text,text,boolean) from public, anon;
grant execute on function move_case_org(text,text,boolean) to authenticated;

-- ---------- 3) チームどうしの発注 ----------
alter table orders add column if not exists team_amt bigint;                      -- 頼んだときの金額（税抜）。受けたチームが「金額の変更を確かめた」ときに、今の金額に直る。空＝昔の分（工程の発注金額を使う）
alter table orders add column if not exists team_add bigint not null default 0;   -- 受けたチームの追加のうち、頼んだ側が認めた額（税抜）
alter table orders add column if not exists team_note jsonb;                      -- 受けたチームの「受けられない」の返事 {at, by, note}
-- 精算で使う金額＝決めた金額＋認めた追加
create or replace function team_order_amt(p_order text) returns bigint language sql stable security definer set search_path = public as $$
  select (coalesce(o.team_amt,(select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=o.id),0)+coalesce(o.team_add,0))::bigint from orders o where o.id=p_order $$;
revoke execute on function team_order_amt(text) from public, anon, authenticated;

create or replace function team_order_send(p_order text) returns text
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; c cases%rowtype; nid text; amt bigint; fname text;
begin
  if my_role() not in ('hq','staff') then raise exception '台帳を書ける人だけが頼める'; end if;
  select * into o from orders where id=p_order; if not found then raise exception 'その発注は無い'; end if;
  if not is_hq() and o.org<>my_org() then raise exception '自分のチームの発注だけ頼める'; end if;
  if coalesce(o.to_org,'')='' or o.to_org=o.org then raise exception '頼むチームが決まっていない'; end if;
  if not exists(select 1 from orgs where id=o.to_org and coalesce(active,true)) then raise exception 'そのチームは無い（または止まっている）'; end if;
  select id into nid from cases where from_order=o.id limit 1;
  if nid is not null then return nid; end if;   -- もう頼んである（2回押しても案件は増やさない）
  select * into c from cases where id=o.case_id; if not found then raise exception '元の案件が無い'; end if;
  select name into fname from orgs where id=o.org;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  nid := 'N'||next_case_no()||'-t'||substr(replace(gen_random_uuid()::text,'-',''),1,6);   -- ほかの案件と同じ並びの番号（案件No が出る）
  perform set_config('app.team_sys','1',true);
  insert into cases(id,org,client,prop,kind,st,live,ord,sales,work_start,want,plan,addr,key_info,madori,keyx,warr,memo,src,from_order,from_org)
    values (nid,o.to_org,coalesce(fname,''),c.prop,c.kind,'受注',true,'未',amt,o.start_date,coalesce(o.end_date,o.start_date),coalesce(o.end_date,o.start_date),
            c.addr,c.key_info,c.madori,c.keyx,c.warr,coalesce(o.memo,''),'チームから',o.id,o.org);
  perform set_config('app.team_sys','',true);
  insert into lines(id,org,case_id,no,name,spec,qty,unit,sell,price,kind,memo,src)
    select 'LT'||substr(replace(gen_random_uuid()::text,'-',''),1,12), o.to_org, nid, row_number() over (order by l.no nulls last, l.id),
           l.name, l.spec, coalesce(l.cost_qty,l.qty), coalesce(nullif(l.cost_unit,''),l.unit), coalesce(l.price,0), 0, coalesce(o.kind,l.kind), '', 'チームから'
    from lines l where l.order_id=o.id and not coalesce(l.cut,false);
  update orders set team_amt=amt, team_note=null where id=o.id;
  return nid;
end $$;

-- 頼まれた印（どの発注から・どのチームから）と、頼まれた案件の売上は、台帳の画面からは変えられない（本部の人だけ直せる）。売上は「金額の変更を確かめた」で変わる
create or replace function case_team_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() or auth.uid() is null or is_hq() then return new; end if;
  if tg_op='INSERT' then new.from_order := ''; new.from_org := ''; return new; end if;
  new.from_order := old.from_order; new.from_org := old.from_org;
  if coalesce(old.from_order,'')<>'' then new.sales := old.sales; end if;
  return new;
end $$;
drop trigger if exists case_team_guard on cases;
create trigger case_team_guard before insert or update on cases for each row execute function case_team_guard();

-- チームどうしの発注がつながっている案件・発注は消せない（片方だけ消えると、精算から金額が消える）。頼んだ側が発注を取り消す（印で残る）と、受けた側は案件を消せる
create or replace function case_team_del() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() then return old; end if;
  if coalesce(old.from_order,'')<>'' and exists(select 1 from orders o where o.id=old.from_order and o.st<>'取り消し') then
    raise exception 'ほかのチームから頼まれた案件は消せない（頼んだチームが発注を取り消すと、消せるようになる）'; end if;
  if exists(select 1 from orders o join cases rc on rc.from_order=o.id where o.case_id=old.id and coalesce(o.to_org,'')<>'' and o.st<>'取り消し') then
    raise exception 'ほかのチームに頼んである案件は消せない（先に、頼んだ発注を取り消す）'; end if;
  return old;
end $$;
drop trigger if exists case_team_del on cases;
create trigger case_team_del before delete on cases for each row execute function case_team_del();
create or replace function order_team_del() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() or coalesce(old.to_org,'')='' or old.st='取り消し' then return old; end if;
  if exists(select 1 from cases rc where rc.from_order=old.id) then raise exception 'ほかのチームに頼んだ発注は消せない（取り消すと、印を付けて残る）'; end if;
  return old;
end $$;
drop trigger if exists order_team_del on orders;
create trigger order_team_del before delete on orders for each row execute function order_team_del();
revoke execute on function org_keep(), case_team_guard(), case_team_del(), order_team_del() from public, anon, authenticated;

-- つながりの今の状態（頼んだ側・受けた側の両方が読む）：金額が変わった／追加の申請／受けられない／取り消し
create or replace function team_links(p_org text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('order',o.id,'no',o.no,'org',o.org,'to',o.to_org,'st',o.st,'cancelled_at',o.cancelled_at,'case',o.case_id,
        'rcase',rc.id,'rdone',rc.done,'now',x.now,'amt',coalesce(o.team_amt,x.now),'add',coalesce(o.team_add,0),'add_req',coalesce(rc.add_amt,0),'decl',o.team_note))
    from orders o left join cases rc on rc.from_order=o.id
      cross join lateral (select coalesce(sum(coalesce(pr.amt,0)),0)::bigint now from procs pr where pr.order_id=o.id) x
    where coalesce(o.to_org,'')<>'' and ((p_org='*' and sees_all()) or o.org=p_org or o.to_org=p_org)),'[]'::jsonb) end $$;
-- 受けたチーム：頼んだ側が変えた金額を確かめて受ける（決めた金額と、自分の案件の売上が、今の金額になる）
create or replace function team_order_agree(p_order text) returns bigint
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; amt bigint;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.to_org),false) then raise exception '受けたチームの人だけが確かめられる'; end if;
  if o.st='取り消し' then raise exception 'この発注は取り消されている'; end if;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  update orders set team_amt=amt where id=o.id;
  perform set_config('app.team_sys','1',true);
  update cases set sales=amt where from_order=o.id;
  perform set_config('app.team_sys','',true);
  return amt;
end $$;
-- 頼んだチーム：受けたチームの追加を認める（精算と、自分の案件の原価に入る）
create or replace function team_order_add_ok(p_order text) returns bigint
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; a bigint;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.org),false) then raise exception '頼んだチームの人だけが認められる'; end if;
  if o.st='取り消し' then raise exception 'この発注は取り消されている'; end if;
  select coalesce(rc.add_amt,0) into a from cases rc where rc.from_order=o.id; if not found then raise exception '受けたチームの案件が無い'; end if;
  update orders set team_add=a where id=o.id;
  return a;
end $$;
-- 受けたチーム：受けられないと返事をする（p_on=false で取り下げる）。発注は取り消さない。頼んだ側が見て、取り消すか決める
create or replace function team_order_decline(p_order text, p_note text, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.to_org),false) then raise exception '受けたチームの人だけが返事できる'; end if;
  if exists(select 1 from cases rc where rc.from_order=o.id and rc.done is not null) then raise exception '完工にした案件は、受けられないにできない'; end if;
  update orders set team_note=case when p_on then jsonb_build_object('at',now(),'by',me_name(),'note',left(btrim(coalesce(p_note,'')),300)) end where id=o.id;
  return true;
end $$;
revoke execute on function team_links(text), team_order_agree(text), team_order_add_ok(text), team_order_decline(text,text,boolean) from public, anon;
grant execute on function team_links(text), team_order_agree(text), team_order_add_ok(text), team_order_decline(text,text,boolean) to authenticated;

-- 頼んだ側の案件の原価：認めた追加も入れる（計算は今までどおり case_money の1か所）
create or replace view case_money with (security_invoker = true) as
select c.id, c.org, c.client, c.client_id, c.prop, c.st, c.live,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0))::bigint as sales,
  (coalesce(p.amt,0)+coalesce(ta.amt,0))::bigint as cost_order,
  coalesce(m.amt,0)::bigint as cost_mat,
  (coalesce(p.amt,0)+coalesce(ta.amt,0)+coalesce(m.amt,0))::bigint as cost,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0)-coalesce(p.amt,0)-coalesce(ta.amt,0)-coalesce(m.amt,0))::bigint as gross,
  c.done, c.plan,
  coalesce(to_char(coalesce(c.done,c.plan),'YYYY-MM'),'') as month_done,
  coalesce(c.bill,'') as month_bill,
  coalesce(p.plan,0)::bigint as cost_plan
from cases c
left join lateral (select sum(coalesce(pr.amt,0)) filter (where o.id is null) as amt, sum(coalesce(pr.amt,0)) filter (where o.id is not null) as plan
    from procs pr left join orders o on o.id=pr.order_id and coalesce(pr.order_id,'')<>'' and o.st='下書き' where pr.case_id=c.id) p on true
left join lateral (select sum(coalesce(o2.team_add,0)) as amt from orders o2 where o2.case_id=c.id and coalesce(o2.to_org,'')<>'' and o2.st<>'取り消し') ta on true
left join lateral (select sum(floor(coalesce(qty,0)*coalesce(price,0)+0.5)) as amt from mats where case_id=c.id and bought_date is not null) m on true;
revoke all on case_money from anon, public;
grant select on case_money to authenticated;

-- ---------- 4) 精算書 ----------
-- 締めたときに「どの案件・発注・工程を、いくらで数えたか」を控える。一度数えた分は、完了日を直しても・顧客を別のチームへ移しても、もう一度数えない
create table if not exists team_settle_marks (
  org text not null, month text not null, kind text not null, ref text not null, amt bigint not null default 0,
  primary key (org, month, kind, ref));
alter table team_settle_marks add column if not exists created_at timestamptz not null default now();
create index if not exists team_settle_marks_ref on team_settle_marks(kind, ref);
alter table team_settle_marks enable row level security;
revoke all on team_settle_marks from anon, public, authenticated;
-- その月から数えて、まだ締めていない最初の月
create or replace function settle_month(p_org text, p_month text) returns text language plpgsql stable security definer set search_path = public as $$
declare m text := p_month; i int := 0;
begin
  while i<120 and exists(select 1 from team_settles where org=p_org and month=m) loop
    m := to_char(to_date(m||'-01','YYYY-MM-DD')+interval '1 month','YYYY-MM'); i := i+1;
  end loop;
  return m;
end $$;
-- 数える元（チームの全部の月）。kind：own＝自分の顧客の売上／from＝頼まれた仕事／to＝頼んだ仕事／vendor＝本部が払う業者代。nat＝完工にした月
create or replace function team_settle_items(p_org text) returns table(kind text, ref text, nat text, amt bigint, info jsonb)
language sql stable security definer set search_path = public as $$
  select 'own', cs.id, to_char(cs.done,'YYYY-MM'), (coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint,
         jsonb_build_object('case',cs.id,'client',cs.client,'prop',cs.prop,'done',cs.done)
    from cases cs where cs.org=p_org and coalesce(cs.from_order,'')='' and cs.done is not null and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'from', cs.id, to_char(cs.done,'YYYY-MM'), team_order_amt(od.id),
         jsonb_build_object('case',cs.id,'from',cs.from_org,'no',od.no,'prop',cs.prop,'naiyo',coalesce(od.kind,''),'done',cs.done)
    from cases cs join orders od on od.id=cs.from_order
    where cs.org=p_org and coalesce(cs.from_order,'')<>'' and cs.done is not null and od.st<>'取り消し' and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'to', od.id, to_char(rc.done,'YYYY-MM'), team_order_amt(od.id),
         jsonb_build_object('to',od.to_org,'no',od.no,'prop',mine.prop,'naiyo',coalesce(od.kind,''),'done',rc.done)
    from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
    where od.org=p_org and coalesce(od.to_org,'')<>'' and od.st<>'取り消し' and rc.done is not null and (mine.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'vendor', pr.id, to_char(cs.done,'YYYY-MM'), coalesce(pr.amt,0)::bigint,
         jsonb_build_object('who',pr.who,'no',coalesce(od.no,''),'prop',cs.prop,'kind',pr.kind,'done',cs.done,'nt',not coalesce(od.taxable,v.taxable,true))
    from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
      left join lateral (select v2.pay_by, v2.taxable from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
    where cs.org=p_org and cs.done is not null and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org) and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
      and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='' and coalesce(v.pay_by,'')='' $$;
-- その月の精算書に載せる行。まだ数えていない分＝完工にした月（その月を締めてあれば、次の締めていない月に「前の月の分」late）。
-- 数えたあとで金額が変わった分＝差額だけを、次の締めていない月に（締めたあとの直し adj）。ほかのチームの精算でもう数えた分は載せない
create or replace function team_settle_rows(p_org text, p_month text) returns table(kind text, ref text, amt bigint, info jsonb)
language sql stable security definer set search_path = public as $$
  select i.kind, i.ref, (i.amt-coalesce(m.amt,0))::bigint,
         i.info || jsonb_build_object('ref',i.ref,'amt',i.amt-coalesce(m.amt,0)) ||
           case when m.n is not null then jsonb_build_object('adj',true,'was',m.last) when i.nat<p_month then jsonb_build_object('late',true) else '{}'::jsonb end
  from team_settle_items(p_org) i
    left join lateral (select sum(k.amt) amt, max(k.month) last, count(*) n from team_settle_marks k where k.org=p_org and k.kind=i.kind and k.ref=i.ref having count(*)>0) m on true
  where i.nat<=p_month
    and (m.n is not null or not exists(select 1 from team_settle_marks k2 where k2.org<>p_org and k2.kind=i.kind and k2.ref=i.ref))
    and (m.n is null or i.amt<>m.amt)
    and settle_month(p_org, greatest(i.nat, coalesce(m.last,i.nat)))=p_month $$;
revoke execute on function settle_month(text,text), team_settle_items(text), team_settle_rows(text,text) from public, anon, authenticated;

create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint; s5nt bigint; tot bigint; tax bigint;
  vf date := vendor_from(p_org);
begin
  if not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  select coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='own'),'[]'), coalesce(sum(x.amt) filter (where x.kind='own'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='from' and x.info->>'from'='hq'),'[]'), coalesce(sum(x.amt) filter (where x.kind='from' and x.info->>'from'='hq'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='from' and x.info->>'from'<>'hq'),'[]'), coalesce(sum(x.amt) filter (where x.kind='from' and x.info->>'from'<>'hq'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.info->>'no') filter (where x.kind='to'),'[]'), coalesce(sum(x.amt) filter (where x.kind='to'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.info->>'no', x.info->>'who') filter (where x.kind='vendor'),'[]'), coalesce(sum(x.amt) filter (where x.kind='vendor'),0),
         coalesce(sum(x.amt) filter (where x.kind='vendor' and coalesce((x.info->>'nt')::boolean,false)),0)
    into a, s1, b, s2, c, s3, d, s4, e, s5, s5nt from team_settle_rows(p_org,p_month) x;
  -- 参考：チームが払う業者への発注（差し引きには入れない）
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who),'[]')
    into r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on coalesce(v.pay_by,'')<>''
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  tot := s1+s2+s3-s4-s5-s6;
  -- 消費税（10%）：①〜⑥は税抜。本部が免税の業者（インボイス登録の無い職人）に払った分 s5nt には、消費税を付けて払っていないので掛けない
  tax := round((tot+s5nt)*0.1);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',tot,'s5nt',s5nt,'tax',tax,'pay',tot+tax);
end $$;
create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then
    if exists(select 1 from team_settles where org=p_org and month=p_month and paid_date is not null) then raise exception '振込済みの印を先に取り消してください'; end if;
    if exists(select 1 from team_settles where org=p_org and month>p_month) then raise exception 'あとの月を締めてあります。あとの月の締めを先に取り消してください'; end if;
    delete from team_settle_marks where org=p_org and month=p_month;
    delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settle_marks(org,month,kind,ref,amt) select p_org,p_month,x.kind,x.ref,x.amt from team_settle_rows(p_org,p_month) x on conflict do nothing;
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;
create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'paid_date',t.paid_date,'paid_by',coalesce(t.paid_by,''),'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;
drop policy if exists sel_team_settles on team_settles; create policy sel_team_settles on team_settles for select using (sees_all() or (my_role() in ('staff','viewer') and org=my_org()));

-- ---------- 5) 「チームが払う」業者の請求書・支払明細書は、そのチームの分にする ----------
create or replace function invoice_payby() returns trigger language plpgsql security definer set search_path = public as $$
declare pb text;
begin
  select coalesce(v.pay_by,'') into pb from vendors v where v.name=new.who order by v.active desc nulls last limit 1;
  if coalesce(pb,'')<>'' and exists(select 1 from orgs where id=pb) then new.org := pb; end if;
  return new;
end $$;
drop trigger if exists invoice_payby on invoices;
create trigger invoice_payby before insert on invoices for each row execute function invoice_payby();
revoke execute on function invoice_payby() from public, anon, authenticated;

-- ---------- 6) チームの人が読む：自分のチームの完了報告が、請求済みか・支払済みか（請求書そのものは本部の分なので読めない） ----------
create or replace function team_pay_state(p_org text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then '{}'::jsonb else coalesce((
    select jsonb_object_agg(r.id, jsonb_build_object('id',i.id,'kind',i.kind,'st',i.st,'month',i.month,'paid',i.paid_date))
    from reports r join invoices i on i.id=r.invoice_id where r.org=p_org and coalesce(r.invoice_id,'')<>'' and i.st<>'取り消し'),'{}'::jsonb) end $$;
revoke execute on function team_pay_state(text) from public, anon;
grant execute on function team_pay_state(text) to authenticated;

-- ---------- 7) 写真・ファイルの保存領域：チームの人は、自分のチームの案件・顧客の分だけ ----------
--  置き場所の形：staff/<案件の番号>/…、staff/client/<顧客の番号>/…、<業者のリンク>/…（業者が上げた写真。写真台帳 photos に載っている）
create or replace function storage_mine(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when split_part(p_name,'/',1)='staff' and split_part(p_name,'/',2)='client'
      then exists(select 1 from clients c where c.id=split_part(p_name,'/',3) and c.org=my_org()) or not exists(select 1 from clients c where c.id=split_part(p_name,'/',3))
    when split_part(p_name,'/',1)='staff'
      then exists(select 1 from cases c where c.id=split_part(p_name,'/',2) and c.org=my_org()) or not exists(select 1 from cases c where c.id=split_part(p_name,'/',2))
    else exists(select 1 from photos p where p.path=p_name and p.org=my_org()) end $$;
revoke execute on function storage_mine(text) from public, anon;
grant execute on function storage_mine(text) to authenticated;
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    drop policy if exists reports_staff_select on storage.objects;
    create policy reports_staff_select on storage.objects for select to authenticated
      using (bucket_id='reports' and (public.sees_all() or (public.my_role() in ('staff','viewer') and public.storage_mine(name))));
    drop policy if exists reports_staff_delete on storage.objects;
    create policy reports_staff_delete on storage.objects for delete to authenticated
      using (bucket_id='reports' and (public.is_hq() or (public.my_role()='staff' and public.storage_mine(name))));
  end if;
end $$;
