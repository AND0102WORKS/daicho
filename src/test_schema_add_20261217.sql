-- テスト用の棚（schema test）に、12/10 の作り直しの後に本番へ足した分だけを足す（2026-12-17）。消す・型を変える文は無い。
-- もとはsrc/make_test_schema.py が本番の schema.sql から作った（2026-11-21 時点で固定。今後の本番の変更は入れない）
create schema if not exists test;
set search_path = test, extensions;
create or replace view test.profiles with (security_invoker = on) as select * from public.profiles;
-- 新しく作る表だけを画面から使えるように（今ある表の権限は変えない。本文の中の取り上げ（revoke）が後から効く）
alter default privileges in schema test grant all on tables to anon, authenticated, service_role;
alter default privileges in schema test grant all on sequences to anon, authenticated, service_role;

-- 完工にするときの確認（項目ごとにチェックした日・申し送りのメモ）。項目の一覧は settings の done_checks（2026-12-16）
alter table cases add column if not exists done_check jsonb default '{}'::jsonb;

-- 2026-12-15 フランチャイズの仕切りの土台：本部＋チーム（A〜D）。足すだけ（表・列・行を消さない、型を変えない）
--  ・orgs（所属）にチームの情報を足す：種類（本部／直営／別会社）・本部の取り分の率・代表・並び順・色・使うか
--  ・チームの人（role=staff、org=チーム）は自分のチームの案件・顧客だけ。業者と単価表は全チーム共通で読める。業者を足す・直すのは本部だけ
--  ・設定（statuses・kinds など）はチームに無ければ本部のものを使う（org_of）
alter table orgs add column if not exists kind text default '直営';     -- 本部／直営／別会社
alter table orgs add column if not exists rate numeric default 0;       -- 本部の取り分（%）
alter table orgs add column if not exists rep text default '';          -- 代表
alter table orgs add column if not exists sort int default 0;           -- 並び順
alter table orgs add column if not exists color text default '';        -- 切り替えの印の色
alter table orgs add column if not exists active boolean default true;  -- 使うか（止めたチームは切り替えに出ない）
update orgs set kind='本部' where id='hq' and kind='直営';
insert into orgs(id,name,kind,rate,sort,color) values
  ('fc_a','Aチーム','直営',0,1,'#3B6EA8'),('fc_b','Bチーム','別会社',10,2,'#5B8C5A'),
  ('fc_c','Cチーム','別会社',10,3,'#A0763A'),('fc_d','Dチーム','別会社',10,4,'#7A5C99')
on conflict (id) do nothing;
drop policy if exists ins_orgs on orgs; create policy ins_orgs on orgs for insert with check (my_role()='hq');
drop policy if exists upd_orgs on orgs; create policy upd_orgs on orgs for update using (my_role()='hq');
grant select, insert, update on orgs to authenticated;

-- 業者・単価表：全チームで共通に読む。業者を足す・直す・消すのは本部だけ。単価表はチームが自分の分を足せる
drop policy if exists sel_vendors on vendors; create policy sel_vendors on vendors for select using (my_role() in ('hq','staff','viewer'));
drop policy if exists ins_vendors on vendors; create policy ins_vendors on vendors for insert with check (my_role()='hq');
drop policy if exists upd_vendors on vendors; create policy upd_vendors on vendors for update using (my_role()='hq');
drop policy if exists del_vendors on vendors; create policy del_vendors on vendors for delete using (my_role()='hq');
drop policy if exists sel_prices on prices; create policy sel_prices on prices for select using (my_role() in ('hq','staff','viewer'));
-- 設定：チームの人は本部の設定も読める（チームに無い設定は本部のものを使う）
drop policy if exists sel_settings on settings; create policy sel_settings on settings for select using (my_role()='hq' or org=my_org() or (org='hq' and my_role() in ('staff','viewer')));

-- その設定を持っている所属：チームに無ければ本部
create or replace function org_of(p_org text, p_key text) returns text
language sql stable security definer set search_path = test, extensions as $$
  select case when exists(select 1 from settings where org=p_org and key=p_key) then p_org else 'hq' end $$;
revoke execute on function org_of(text,text) from public;
grant execute on function org_of(text,text) to anon, authenticated;

-- チームの設定が無いときは本部の設定を見る（職種の役目・検査の点数・ファイルのフォルダ・アフター対応のステータス）
create or replace function kind_role(p_org text, p_kind text) returns text
language sql stable security definer set search_path = test, extensions as $$
  select coalesce(
    (select nullif(x->>'k','') from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'n'=p_kind limit 1),
    case p_kind when 'AW検査' then 'insp' when '検査' then 'insp' when '自社施工' then 'own' when '現地調査' then 'survey' when '清掃' then 'clean' when '鍵交換' then 'key' else '' end) $$;
create or replace function kind_name(p_org text, p_role text) returns text
language sql stable security definer set search_path = test, extensions as $$
  select coalesce(
    (select x->>'n' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'k'=p_role limit 1),
    case p_role when 'insp' then 'AW検査' when 'own' then '自社施工' when 'survey' then '現地調査' when 'clean' then '清掃' when 'key' then '鍵交換' else '' end) $$;
create or replace function my_inspections(p_token text, p_from date, p_to date)
returns table(proc_id text, madori text, madori_guess boolean, self_lines int, works jsonb, photos int, cfg jsonb)
language sql security definer stable set search_path = test, extensions as $$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from test.lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from test.lines l where l.case_id=c.id and l.kind=test.kind_name(c.org,'own') and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from test.reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from test.procs q where q.case_id=c.id and q.id<>p.id and test.kind_role(q.org,q.kind) not in ('insp','survey')),
    (select count(*)::int from test.photos f where f.case_id=c.id),
    (select value from test.settings s where s.org=test.org_of(c.org,'cfg') and s.key='cfg')
  from test.vendors v join test.procs p on p.who=v.name join test.cases c on c.id=p.case_id
  where v.token=p_token and v.active and test.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $$;
create or replace function file_folder_share(p_org text, p_kind text) returns boolean
language sql security definer stable set search_path = test, extensions as $$
  select case when exists(select 1 from settings s where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and jsonb_typeof(s.value)='array')
    then coalesce((select bool_or(coalesce((x->>'share')::boolean,false)) from settings s, jsonb_array_elements(s.value) x where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and x->>'n'=p_kind),false)
    else p_kind in ('図面','現場資料') end $$;
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path = test, extensions as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,''),
    'after',exists(select 1 from afters a where a.case_id=o.case_id
       and coalesce((select x->>'k' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x where s.org=org_of(o.org,'after_sts') and s.key='after_sts' and x->>'n'=a.st limit 1), case when a.st='見送り' then 'drop' else '' end)<>'drop'
       and (a.kind='入居中修繕' or a.recv_date is null or a.recv_date <= (o.created_at at time zone 'Asia/Tokyo')::date)))
  from orders o join cases c on c.id=o.case_id where o.token=p_token $$;

-- 利用者：所属（チーム）も返す・所属を決めて保存する（本部の管理者だけ）。管理者（hq）は本部の所属にする
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = test, extensions as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid(),'org',p.org,
        'invited',(select r.invited_at from public.role_presets r where lower(r.email)=lower(p.email))) x from public.profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false,'org',r.org,'invited',r.invited_at) from public.role_presets r
        where not exists (select 1 from public.profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
create or replace function staff_user_save_org(p_email text, p_name text, p_role text, p_fin boolean, p_org text) returns text
language plpgsql security definer set search_path = test, extensions as $$
declare em text := lower(trim(coalesce(p_email,''))); v_org text := case when p_role='hq' then 'hq' else coalesce(nullif(p_org,''),'hq') end;
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  if not exists (select 1 from orgs where id=v_org) then raise exception 'そのチームは無い'; end if;
  perform staff_user_save(p_email,p_name,p_role,p_fin);
  update profiles set org=v_org where lower(email)=em;
  update public.role_presets set org=v_org where lower(email)=em;
  return 'ok';
end $$;
revoke execute on function staff_users() from public, anon;
revoke execute on function staff_user_save_org(text,text,text,boolean,text) from public, anon;
grant execute on function staff_users() to authenticated;
grant execute on function staff_user_save_org(text,text,text,boolean,text) to authenticated;

-- 業者は全チーム共通（名前は会社で1つ）：チームの工程・発注にも業者の番号を付ける（所属で絞らない）
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = test, extensions as $$
begin
  if coalesce(new.who,'')='' then new.vendor_id := null;
  else new.vendor_id := (select v.id from vendors v where v.name=new.who limit 1); end if;
  return new;
end $$;
create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = test, extensions as $$
declare t text;
begin
  if tg_op='UPDATE' and new.name is distinct from old.name then
    foreach t in array array['procs','lines','orders','reports','invoices','photos','prices'] loop
      execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
    end loop;
    foreach t in array array['payments','days_off'] loop   -- 名前が主キーに入っている表：同じ月の行が既にあれば、そのままにする
      begin execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
      exception when unique_violation then null; end;
    end loop;
  end if;
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('update %I set vendor_id=$2 where who=$1 and vendor_id is distinct from $2', t) using new.name, new.id;
  end loop;
  return null;
end $$;

-- 2026-12-15 顧客ごとにチームを決める：顧客と、その顧客の案件・案件につながる記録（工程・明細・発注・完了報告・写真・ファイル・アフター対応・材料）・
--  顧客への請求書・入金の記録を、まとめて別のチームへ移す。本部の管理者だけ。p_dry=true は件数を数えるだけで何も変えない。足すだけ（関数を足す）
--  移す順：顧客 → 案件（案件の client_id は「同じチームの同じ名前の顧客」で付くので、顧客を先に移す）→ 案件につながる表
create or replace function org_case_tables() returns setof text language sql stable security definer set search_path = test, extensions as $$
  select c.table_name::text from information_schema.columns c
    join information_schema.columns k on k.table_schema=c.table_schema and k.table_name=c.table_name and k.column_name='case_id'
    join information_schema.tables tt on tt.table_schema=c.table_schema and tt.table_name=c.table_name and tt.table_type='BASE TABLE'
  where c.table_schema=current_schema() and c.column_name='org' and c.table_name<>'cases' order by 1 $$;
revoke execute on function org_case_tables() from public, anon;

create or replace function move_cases_org(p_ids text[], p_org text, p_dry boolean) returns int
language plpgsql security definer set search_path = test, extensions as $$
declare t text; n int; tot int := 0;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  for t in select * from org_case_tables() loop
    execute format('select count(*) from %I where case_id = any($1) and org<>$2', t) into n using p_ids, p_org;
    tot := tot + n;
    if not p_dry and n>0 then execute format('update %I set org=$2 where case_id = any($1) and org<>$2', t) using p_ids, p_org; end if;
  end loop;
  if not p_dry then update cases set org=p_org where id = any(p_ids) and org<>p_org; end if;
  return tot;
end $$;
revoke execute on function move_cases_org(text[],text,boolean) from public, anon;

-- 顧客1件を移す
create or replace function move_client_org(p_client text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = test, extensions as $$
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
  if not p_dry then update clients set org=p_org where id=cl.id; end if;
  rows := move_cases_org(ids, p_org, p_dry);
  if not p_dry then
    update bills set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name);
    update receipts r set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name)
      and not exists(select 1 from receipts x where x.org=p_org and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_client_org(text,text,boolean) from public, anon;
grant execute on function move_client_org(text,text,boolean) to authenticated;

-- ある所属（ふつうは本部）に入っている顧客と案件を、全部まとめて別のチームへ移す（登録の無い顧客名の案件も）
create or replace function move_org_all(p_from text, p_to text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = test, extensions as $$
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
  if not p_dry then update clients set org=p_to where org=p_from; end if;
  rows := move_cases_org(ids, p_to, p_dry);
  if not p_dry then
    update bills set org=p_to where org=p_from;
    update receipts r set org=p_to where org=p_from and not exists(select 1 from receipts x where x.org=p_to and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('clients',nc,'cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_org_all(text,text,boolean) from public, anon;
grant execute on function move_org_all(text,text,boolean) to authenticated;

-- 2026-12-16 守りの見直し
--  ① 利用を止めた人（役割 none など）には所属を返さない。所属が同じでも読めないように（データは変えない）
create or replace function my_org() returns text language sql stable security definer set search_path = test, extensions as $$
  select coalesce((select org from public.profiles where id = auth.uid() and role in ('hq','staff','viewer')), '') $$;
--  ② 業者ページは写真の保存領域を直接は見ない・消さない（自分の写真を見る・外すは Edge Function case-photos を通す）。上げる（足す）だけはそのまま
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    drop policy if exists reportstest_vendor_select on storage.objects;
    drop policy if exists reportstest_vendor_delete on storage.objects;
  end if; end $$;

-- 2026-12-16 案件のメンバー（見るだけ）：発注していない業者にも、案件の住所・作業の内容・写真・「業者に見せる」ファイルを見せる。
--  鍵情報と金額は出さない。写真を入れる・完了報告は出さない。足すだけ（表と関数を足す）
--  表は直接触らせない（RLS を有効にして決まりを置かない）。読み書きは下の関数からだけ
create table if not exists case_members (
  id text primary key default ('CM'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  vendor_id text not null,
  who text default '',            -- 足した人（利用者の名前）
  created_at timestamptz default now(),
  unique (case_id, vendor_id)
);
create index if not exists case_members_vendor_idx on case_members(vendor_id);
alter table case_members enable row level security;

-- 台帳：その案件のメンバー（足した業者）
create or replace function staff_case_members(p_case text) returns jsonb
language sql stable security definer set search_path = test, extensions as $$
  select case when my_role() not in ('hq','staff','viewer') then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('vendor_id',m.vendor_id,'name',coalesce(v.name,''),'who',m.who,'at',m.created_at) order by m.created_at)
    from case_members m join cases c on c.id=m.case_id left join vendors v on v.id=m.vendor_id
    where m.case_id=p_case and (my_role()='hq' or c.org=my_org())),'[]'::jsonb) end $$;
-- 台帳：メンバーに足す・外す（管理者・スタッフ）
create or replace function staff_set_case_member(p_case text, p_vendor text, p_on boolean) returns boolean
language plpgsql security definer set search_path = test, extensions as $$
declare co text; nm text;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  select org into co from cases where id=p_case and (my_role()='hq' or org=my_org()); if co is null then return false; end if;
  if p_on then
    if not exists (select 1 from vendors where id=p_vendor and active) then return false; end if;
    select name into nm from public.profiles where id=auth.uid();
    insert into case_members(org,case_id,vendor_id,who) values (co,p_case,p_vendor,coalesce(nm,'')) on conflict (case_id,vendor_id) do nothing;
  else
    delete from case_members where case_id=p_case and vendor_id=p_vendor;
  end if;
  return true;
end $$;
-- 業者ページ：メンバーとして見られる現場（その業者の工程がある案件は除く。工程のほうに出るため）
create or replace function my_member_cases(p_token text) returns jsonb
language sql stable security definer set search_path = test, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('case_id',c.id,'prop',c.prop,'addr',c.addr,'done',c.done,
      'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog) order by q.start_date nulls last, q.id),'[]'::jsonb) from procs q where q.case_id=c.id))
    order by c.done nulls first, m.created_at desc),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and not exists (select 1 from procs p where p.case_id=c.id and p.who=v.name) $$;
-- 業者ページ：メンバーとして見る案件の詳細（鍵情報・金額は出さない）。作業の内容は全部の区分
create or replace function my_member_info(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = test, extensions as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'member',true,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo,'kind',l.kind) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=c.id and not l.cut and l.qty>0),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',false) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from procs q where q.case_id=c.id),
    'photos',(select count(*) from photos f where f.case_id=c.id))
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and m.case_id=p_case $$;
-- 業者ページ：メンバーとして見る案件の「業者に見せる」ファイル
create or replace function my_member_files(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = test, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join case_files f on f.case_id=m.case_id and f.share
  where v.token=p_token and v.active and m.case_id=p_case $$;
revoke execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) from public, anon;
grant execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) to authenticated;
revoke execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) from public;
grant execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) to anon, authenticated;
-- 2026-12-10 案件ごとのフォルダ（ファイルのタブで、その案件だけのフォルダを作る）。足すだけ
-- cases.folders＝[{n,share}]（その案件だけのフォルダ。share＝業者・職人に見える）。全部の案件のフォルダは今までどおり settings の file_folders
alter table cases add column if not exists folders jsonb;
-- そのファイルが業者・職人に見えるか：案件のフォルダにその名前があれば、それで決める。無ければ全部の案件のフォルダ（設定）で決める
create or replace function case_folder_share(p_case text, p_kind text) returns boolean
language sql security definer stable set search_path = test, extensions as $$
  select coalesce(
    (select bool_or(coalesce((x->>'share')::boolean,false)) from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x
      where c.id=p_case and jsonb_typeof(c.folders)='array' and x->>'n'=p_kind),
    (select file_folder_share(c.org,p_kind) from cases c where c.id=p_case),
    false) $$;
-- スタッフ：案件のフォルダを保存する。名前を変えたフォルダのファイルも一緒に変え、見えるかどうかを付け直す。直した数を返す（だめなら -1）
create or replace function staff_save_case_folders(p_case text, p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path = test, extensions as $$
declare c cases; n int;
begin
  if my_role() not in ('hq','staff') or jsonb_typeof(p_list)<>'array' then return -1; end if;
  select * into c from cases where id=p_case; if not found then return -1; end if;
  if my_role()<>'hq' and c.org<>my_org() then return -1; end if;
  update cases set folders=p_list where id=p_case;
  update case_files f set kind=p_renames->>f.kind where f.case_id=p_case and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update case_files f set share=case_folder_share(f.case_id,f.kind) where f.case_id=p_case and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function case_folder_share(text,text), staff_save_case_folders(text,jsonb,jsonb) from public, anon;
grant execute on function staff_save_case_folders(text,jsonb,jsonb) to authenticated;
-- ファイルを足す・直す・全部の案件のフォルダを保存するときも、案件のフォルダを見て決める
create or replace function staff_add_file(p_case text, p_kind text, p_name text, p_path text, p_size bigint, p_share boolean, p_mime text) returns text
language plpgsql security definer set search_path = test, extensions as $$
declare c cases; w text; k text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into c from cases where id=p_case; if not found then return null; end if;
  if my_role()<>'hq' and c.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/'||p_case||'/files/%' then return null; end if;
  k := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from public.profiles where id=auth.uid();
  insert into case_files(org,case_id,kind,name,path,size,mime,share,who)
  values(c.org,c.id,k,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),
         case_folder_share(c.id,k),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダで決まる
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
create or replace function staff_set_file(p_id text, p_kind text, p_name text, p_share boolean) returns boolean
language plpgsql security definer set search_path = test, extensions as $$
declare k text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update case_files f set kind=k, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200),
         share=case_folder_share(f.case_id,k)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path = test, extensions as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  -- 対象は、この設定を使っているチームの案件のファイル（チームの設定が無いチームは本部の設定を使う）
  -- 名前を変えたのは全部の案件のフォルダ。同じ名前の「案件だけのフォルダ」のファイルは動かさない
  update case_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind
     and not exists(select 1 from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x where c.id=f.case_id and jsonb_typeof(c.folders)='array' and x->>'n'=f.kind);
  update case_files f set share=case_folder_share(f.case_id,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count; return n;
end $$;
-- 2026-12-16 金額の計算をデータベース側の1か所に置く（足すだけ：見るだけの表＝view を2つ）。精算書・集計はここの数字を使う
--  決まり：売上＝売上＋追加受注（税抜）／原価＝工程の発注金額の合計＋注文済みの材料・経費（数量×単価）／粗利＝売上−原価
--  下書きの発注書（まだ業者に出していない）の分は原価に入れず、予定（cost_plan）に出す。発注書の無い工程の発注金額は原価に入れる（昔からの案件）
--  計上する月：完工の月（完工日、無ければ完了予定日）と、請求の月。security_invoker＝見る人の行ごとの決まり（チーム）がそのまま効く
create or replace view case_money with (security_invoker = true) as
select c.id, c.org, c.client, c.client_id, c.prop, c.st, c.live,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0))::bigint as sales,
  coalesce(p.amt,0)::bigint as cost_order,
  coalesce(m.amt,0)::bigint as cost_mat,
  (coalesce(p.amt,0)+coalesce(m.amt,0))::bigint as cost,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0)-coalesce(p.amt,0)-coalesce(m.amt,0))::bigint as gross,
  c.done, c.plan,
  coalesce(to_char(coalesce(c.done,c.plan),'YYYY-MM'),'') as month_done,
  coalesce(c.bill,'') as month_bill,
  coalesce(p.plan,0)::bigint as cost_plan
from cases c
left join lateral (select sum(coalesce(pr.amt,0)) filter (where o.id is null) as amt, sum(coalesce(pr.amt,0)) filter (where o.id is not null) as plan
    from procs pr left join orders o on o.id=pr.order_id and coalesce(pr.order_id,'')<>'' and o.st='下書き' where pr.case_id=c.id) p on true
left join lateral (select sum(floor(coalesce(qty,0)*coalesce(price,0)+0.5)) as amt from mats where case_id=c.id and bought_date is not null) m on true;
revoke all on case_money from anon, public;   -- ログインしていない人には出さない
grant select on case_money to authenticated;

-- 点検：発注に載っている明細の合計（＋承認済みの完了報告の追加金額）と、工程に入っている発注金額が合っているか。合わない行だけ出る（ふつうは0行）
create or replace view order_money_check with (security_invoker = true) as
select p.id as proc_id, p.org, p.case_id, p.order_id, p.who, coalesce(p.amt,0)::bigint as amt, x.calc::bigint as calc
from procs p
join lateral (select
    (select sum(floor(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0)+0.5)) from lines l where l.order_id=p.order_id)
    + coalesce((select sum(coalesce(r.extra,0)) from reports r where r.proc_id=p.id and r.st='承認'),0) as calc) x on true
where coalesce(p.order_id,'')<>'' and x.calc is not null and x.calc<>coalesce(p.amt,0);
revoke all on order_money_check from anon, public;   -- ログインしていない人には出さない
grant select on order_money_check to authenticated;

-- 2026-12-16 業者の追加の申請（足すだけ）。協力業者の登録は本部の管理者が持つ。ほかの人は申請を出し、管理者が確かめて承認すると業者の名簿に入る
--  vendors.pay_by：''＝本部が払う（いつもの）／チームの id＝そのチームが払う（チーム専属の職人。本部の支払・精算の業者代に入れない）
alter table vendors add column if not exists pay_by text not null default '';
create table if not exists vendor_requests (
  id text primary key default ('VR'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  name text not null,
  kind text default '',
  contact text default '',
  phone text default '',
  email text default '',
  note text default '',            -- 申請した人から本部へのひとこと
  by_name text default '',
  by_id uuid default auth.uid(),
  st text not null default '申請中',   -- 申請中／承認／差し戻し
  reply text default '',           -- 差し戻しの理由
  vendor_id text default '',       -- 承認して作った業者
  decided_by text default '',
  decided_at timestamptz,
  created_at timestamptz default now()
);
alter table vendor_requests enable row level security;
drop policy if exists sel_vendor_requests on vendor_requests; create policy sel_vendor_requests on vendor_requests for select using (my_role()='hq' or (my_role() in ('staff','viewer') and org=my_org()));
drop policy if exists ins_vendor_requests on vendor_requests; create policy ins_vendor_requests on vendor_requests for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org() and st='申請中' and coalesce(vendor_id,'')=''));
drop policy if exists upd_vendor_requests on vendor_requests; create policy upd_vendor_requests on vendor_requests for update using (my_role()='hq');
drop policy if exists del_vendor_requests on vendor_requests; create policy del_vendor_requests on vendor_requests for delete using (my_role()='hq' or (my_role()='staff' and org=my_org() and st<>'承認'));
revoke all on vendor_requests from anon, public;
grant select, insert, update, delete on vendor_requests to authenticated;
-- ====================================================================
-- 2026-12-16 業者・顧客を番号でつなぐ（後半の1・2段目）。足すだけ。今あるデータは変えない
--  1) 名前を変える前の名前を覚えておく表。古い画面のままの人が前の名前で保存しても、番号が外れず、今の名前に直る
--  2) 業者ページの読み取り（発注・工程・完了報告・請求・写真）を、名前でなく業者の番号で探す

-- ---------- 1) 前の名前を覚える ----------
create table if not exists vendor_names (
  name text primary key,                 -- 前の名前（業者の名前は会社で1つ）
  vendor_id text not null references vendors(id) on delete cascade,
  changed_at timestamptz not null default now()
);
create table if not exists client_names (
  client_id text not null references clients(id) on delete cascade,
  name text not null,                    -- 前の名前（顧客の名前はチームで1つ。チームは顧客の行から読む）
  changed_at timestamptz not null default now(),
  primary key (client_id, name)
);
alter table vendor_names enable row level security;   -- 画面からは読まない・書かない（データベースの中の仕組みだけが使う）
alter table client_names enable row level security;
revoke all on vendor_names, client_names from public, anon, authenticated;

create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = test, extensions as $$
declare vid text; vnm text;
begin
  if coalesce(new.who,'')='' then new.vendor_id := null; return new; end if;
  select v.id into vid from vendors v where v.name=new.who limit 1;
  -- 今の名前に無い：前の名前なら、その業者の番号を付けて、名前を今の名前に直す
  -- （支払済み・休みの予定は、名前が行の見出しに入っていて、画面が前の名前の行を自分で片付けるので、ここでは直さない）
  if vid is null and tg_table_name not in ('payments','days_off') then
    select v.id, v.name into vid, vnm from vendor_names a join vendors v on v.id=a.vendor_id where a.name=new.who limit 1;
    if vid is not null then new.who := vnm; end if;
  end if;
  new.vendor_id := vid;
  return new;
end $$;
create or replace function link_client_id() returns trigger language plpgsql security definer set search_path = test, extensions as $$
declare cid text; cnm text;
begin
  if coalesce(new.client,'')='' then new.client_id := null; return new; end if;
  select c.id into cid from clients c where c.name=new.client and c.org=new.org limit 1;
  if cid is null and tg_table_name<>'receipts' then   -- 入金の記録は、名前が行の見出しに入っているので、ここでは直さない
    select c.id, c.name into cid, cnm from client_names a join clients c on c.id=a.client_id where a.name=new.client and c.org=new.org limit 1;
    if cid is not null then new.client := cnm; end if;
  end if;
  new.client_id := cid;
  return new;
end $$;

create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = test, extensions as $$
declare t text;
begin
  delete from vendor_names where name=new.name;   -- 今だれかが使っている名前は「前の名前」ではない
  if tg_op='UPDATE' and new.name is distinct from old.name then
    if coalesce(old.name,'')<>'' then
      insert into vendor_names(name,vendor_id) values(old.name,new.id) on conflict (name) do update set vendor_id=excluded.vendor_id, changed_at=now();
    end if;
    foreach t in array array['procs','lines','orders','reports','invoices','photos','prices'] loop
      execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
    end loop;
    foreach t in array array['payments','days_off'] loop   -- 名前が主キーに入っている表：同じ月の行が既にあれば、そのままにする
      begin execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
      exception when unique_violation then null; end;
    end loop;
  end if;
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('update %I set vendor_id=$2 where who=$1 and vendor_id is distinct from $2', t) using new.name, new.id;
  end loop;
  return null;
end $$;
create or replace function client_renamed() returns trigger language plpgsql security definer set search_path = test, extensions as $$
declare t text;
begin
  delete from client_names a using clients c where c.id=a.client_id and a.name=new.name and c.org=new.org;
  if tg_op='UPDATE' and new.name is distinct from old.name then
    if coalesce(old.name,'')<>'' then
      insert into client_names(client_id,name) values(new.id,old.name) on conflict (client_id,name) do update set changed_at=now();
    end if;
    foreach t in array array['cases','prices','inbox'] loop
      execute format('update %I set client=$1 where client_id=$2 and client is distinct from $1', t) using new.name, new.id;
    end loop;
    begin update receipts set client=new.name where client_id=new.id and client is distinct from new.name;
    exception when unique_violation then null; end;
  end if;
  foreach t in array array['cases','prices','receipts','inbox'] loop
    execute format('update %I set client_id=$2 where client=$1 and org=$3 and client_id is distinct from $2', t) using new.name, new.id, new.org;
  end loop;
  return null;
end $$;
revoke execute on function link_vendor_id(), link_client_id(), vendor_renamed(), client_renamed() from public, anon, authenticated;

-- ---------- 2) 業者ページの読み取りを、業者の番号で探す（中身は今までと同じ。名前の比べを番号の比べに替えただけ） ----------
CREATE OR REPLACE FUNCTION test.add_photos(p_token text, p_proc text, p_cat text, p_phase text, p_paths jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
declare v vendors; p procs; n int;
begin
  select * into v from vendors where token=p_token and active; if not found then return 0; end if;
  select * into p from procs where id=p_proc and vendor_id=v.id; if not found then return 0; end if;
  insert into photos(org,case_id,proc_id,who,cat,phase,path)
  select p.org, p.case_id, p.id, v.name, coalesce(nullif(p_cat,''),'その他'), coalesce(p_phase,''), x
  from jsonb_array_elements_text(coalesce(p_paths,'[]'::jsonb)) x where x like p_token||'/%'
  on conflict (path) do nothing;
  get diagnostics n = row_count; return n;
end $function$;
CREATE OR REPLACE FUNCTION test.cancel_report(p_token text, p_proc text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
declare v vendors;
begin
  select * into v from vendors where token=p_token and active; if not found then return false; end if;
  if not exists(select 1 from procs where id=p_proc and vendor_id=v.id) then return false; end if;
  if exists(select 1 from reports where proc_id=p_proc and (st='承認' or invoice_id<>'')) then return false; end if;
  delete from reports where proc_id=p_proc;
  update procs set prog='' where id=p_proc;
  return true;
end $function$;
CREATE OR REPLACE FUNCTION test.confirm_statement(p_token text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  update invoices i set st='確認済', confirmed_at=now() from vendors v
  where v.token=p_token and v.active and i.vendor_id=v.id and i.id=p_id and i.kind='支払明細書' and i.st='発行' returning true $function$;
CREATE OR REPLACE FUNCTION test.del_my_photo(p_token text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  delete from photos f using vendors v where v.token=p_token and v.active and f.vendor_id=v.id and f.id=p_id
    and not exists (select 1 from reports r where r.proc_id=f.proc_id and r.st='承認') returning true $function$;
CREATE OR REPLACE FUNCTION test.issue_invoice(p_token text, p_month text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
declare v vendors; pf date; pt date; its jsonb; sub int; tx int; nid text;
begin
  select * into v from vendors where token=p_token and active; if not found then raise exception 'link'; end if;
  select pfrom,pto into pf,pt from close_period(p_month,v.close_day);
  select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
           'base',r.base,'extra',r.extra,'extra_note',r.extra_note) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0)
    into its, sub
    from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
    where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt;
  if jsonb_array_length(its)=0 then raise exception 'empty'; end if;
  tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
  insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv)
  values(v.org,v.name,'請求書',p_month,pf,pt,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,'')) returning id into nid;
  update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
  return nid;
end $function$;
CREATE OR REPLACE FUNCTION test.issue_invoice_pick(p_token text, p_from date, p_to date, p_reports text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
declare v vendors; its jsonb; sub int; tx int; n int; nid text; mon text; cl int;
begin
  select * into v from vendors where token=p_token and active; if not found then raise exception 'link'; end if;
  if p_from is null or p_to is null or p_from>p_to then raise exception 'range'; end if;
  if coalesce(cardinality(p_reports),0)=0 then raise exception 'empty'; end if;
  perform 1 from reports where id=any(p_reports) for update;   -- 同時に2回押されても二重にならないように
  select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
           'base',r.base,'extra',r.extra,'extra_note',r.extra_note) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0), count(*)
    into its, sub, n
    from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
    where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date between p_from and p_to and r.id=any(p_reports)
      and (r.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(r.org);
  if n=0 then raise exception 'empty'; end if;
  if n<>(select count(distinct x) from unnest(p_reports) x) then raise exception 'changed'; end if;   -- 選んだ物件が、もう請求できない（取り消し・請求済みなど）
  if coalesce(v.bill_whole,false) and exists(select 1 from reports r where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date<=p_to and not (r.id=any(p_reports))) then
    raise exception 'whole'; end if;
  cl := coalesce(v.close_day,31);
  mon := case when cl>=28 or extract(day from p_to)<=cl then to_char(p_to,'YYYY-MM') else to_char(p_to+interval '1 month','YYYY-MM') end;
  tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
  insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv)
  values(v.org,v.name,'請求書',mon,p_from,p_to,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,'')) returning id into nid;
  update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
  return nid;
end $function$;
CREATE OR REPLACE FUNCTION test.my_ask_items(p_token text)
 RETURNS TABLE(proc_id text, items jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''
        and (case when test.kind_role(p.org,p.kind)='insp' then test.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end))
  from test.procs p join test.vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and p.ask='打診中' $function$;
CREATE OR REPLACE FUNCTION test.my_asks(p_token text)
 RETURNS TABLE(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and p.ask='打診中'
    and coalesce((p.ask_at at time zone 'Asia/Tokyo')::date, p.start_date, current_date)>=test.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION test.my_billing(p_token text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.vendor_id=v.id and r.invoice_id='' and (r.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i
              where i.vendor_id=v.id and (i.issued_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $function$;
CREATE OR REPLACE FUNCTION test.my_case_files(p_token text, p_proc text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join procs p on p.vendor_id=v.id and p.id=p_proc join case_files f on f.case_id=p.case_id and f.share
  where v.token=p_token and v.active $function$;
CREATE OR REPLACE FUNCTION test.my_case_info(p_token text, p_proc text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from test.lines l where l.case_id=c.id and not l.cut and l.qty>0
        and (case when test.kind_role(p.org,p.kind)='insp' then test.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end)),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from test.procs q where q.case_id=c.id),
    'photos',(select count(*) from test.photos f where f.case_id=c.id))
  from test.vendors v join test.procs p on p.vendor_id=v.id join test.cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $function$;
CREATE OR REPLACE FUNCTION test.my_inspections(p_token text, p_from date, p_to date)
 RETURNS TABLE(proc_id text, madori text, madori_guess boolean, self_lines integer, works jsonb, photos integer, cfg jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from test.lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from test.lines l where l.case_id=c.id and l.kind=test.kind_name(c.org,'own') and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from test.reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from test.procs q where q.case_id=c.id and q.id<>p.id and test.kind_role(q.org,q.kind) not in ('insp','survey')),
    (select count(*)::int from test.photos f where f.case_id=c.id),
    (select value from test.settings s where s.org=test.org_of(c.org,'cfg') and s.key='cfg')
  from test.vendors v join test.procs p on p.vendor_id=v.id join test.cases c on c.id=p.case_id
  where v.token=p_token and v.active and test.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $function$;
CREATE OR REPLACE FUNCTION test.my_job_orders(p_token text)
 RETURNS TABLE(proc_id text, order_no text, order_token text, order_st text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.vendor_id=v.id join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.vendor_id=v.id and (o.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(o.org) $function$;
CREATE OR REPLACE FUNCTION test.my_orders(p_token text)
 RETURNS TABLE(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamp with time zone, amount numeric, taxable boolean, sent timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.vendor_id=v.id join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(o.org)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $function$;
CREATE OR REPLACE FUNCTION test.my_photos(p_token text, p_proc text)
 RETURNS TABLE(id text, cat text, phase text, path text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select f.id, f.cat, f.phase, f.path, f.created_at from vendors v join procs p on p.vendor_id=v.id and p.id=p_proc
    join photos f on f.case_id=p.case_id and f.vendor_id=v.id
  where v.token=p_token and v.active order by f.created_at $function$;
CREATE OR REPLACE FUNCTION test.my_schedule(p_token text, p_from date, p_to date)
 RETURNS TABLE(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, c.client,
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from
    and coalesce(p.end_date,p.start_date)>=test.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION test.order_accept(p_token text, p_by text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active) returning true $function$;
CREATE OR REPLACE FUNCTION test.order_view(p_token text)
 RETURNS TABLE(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamp with time zone, prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, c.client,
    nullif(
      coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'price',l.price,'memo',l.memo) order by l.no) from lines l where l.order_id=o.id),'[]'::jsonb)
      || case when test.kind_role(o.org,o.kind)='insp' then
        coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',l.qty,'unit',l.unit,'memo',l.memo,'kind',l.kind,'np',true,
            'who',coalesce(nullif(l.who,''),(select string_agg(distinct p.who,'・') from procs p where p.case_id=l.case_id and p.kind=l.kind and l.kind<>'' and coalesce(p.who,'')<>''))) order by l.no, l.id)
           from lines l where l.case_id=o.case_id and l.order_id is distinct from o.id and not l.cut and coalesce(l.qty,0)>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''),'[]'::jsonb)
        else '[]'::jsonb end,
      '[]'::jsonb),
    c.plan,
    (select jsonb_agg(jsonb_build_object('kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'prog',p.prog,
        'who',case when test.kind_role(o.org,o.kind)='insp' then nullif(p.who,'') end,
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    coalesce(c.key_info,''),
    coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active) $function$;
CREATE OR REPLACE FUNCTION test.proc_done(p_token text, p_proc text, p_done boolean)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
  update procs p set prog = case when p_done then '完了' else '' end
  from vendors v where v.token=p_token and v.active and v.id=p.vendor_id and p.id=p_proc returning true $function$;
CREATE OR REPLACE FUNCTION test.submit_report(p_token text, p_proc text, p_done date, p_note text, p_extra integer, p_extra_note text, p_photos jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO test, extensions
AS $function$
declare v vendors; p procs;
begin
  select * into v from vendors where token=p_token and active; if not found then return false; end if;
  select * into p from procs where id=p_proc and vendor_id=v.id; if not found then return false; end if;
  if exists(select 1 from reports where proc_id=p_proc and (st='承認' or invoice_id<>'')) then return false; end if;
  insert into reports(org,proc_id,case_id,who,done_date,note,base,extra,extra_note,photos,st,reply)
  values(p.org,p.id,p.case_id,v.name,coalesce(p_done,(now() at time zone 'Asia/Tokyo')::date),coalesce(p_note,''),coalesce(p.amt,0),
         greatest(coalesce(p_extra,0),0),coalesce(p_extra_note,''),coalesce(p_photos,'[]'::jsonb),'報告済','')
  on conflict (proc_id) do update set done_date=excluded.done_date, note=excluded.note, base=excluded.base, extra=excluded.extra,
    extra_note=excluded.extra_note, photos=excluded.photos, st='報告済', reply='';
  update procs set prog='完了' where id=p.id;
  return true;
end $function$;

-- 所属（hq ほか）は本番と同じ行を入れておく（中身のデータは空）
insert into test.orgs select * from public.orgs on conflict do nothing;
reset search_path;
