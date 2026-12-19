-- テスト用の棚（schema test）に、12/17 の作り直しの後に本番へ足した分だけを足す（2026-12-19）。消す・型を変える文は無い。
-- 中身：施工の開始日（cases.work_start）・発注元とチーム（order_issuer・my_issuer）・顧客の共通ファイル（client_files と関数）
-- もとは src/make_test_schema.py が本番の schema.sql から作ったもの（差分だけ）
create schema if not exists test;
set search_path = test, extensions;

-- 施工の開始日（工事に入る予定の日。新しい案件の窓で入れる。工程を組むときの目安。完工予定は今までどおり最後の工程の日）（2026-12-18）
alter table cases add column if not exists work_start date;


-- ---------- 発注元の会社の名前と、どのチームからの発注か（2026-12-18） ----------
-- 発注書のページ（order.html）：その発注書の発注元
create or replace function order_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = test, extensions as $$
  select jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'addr', coalesce((select s.value->>'addr' from settings s where s.org='hq' and s.key='co'),''),
    'tel',  coalesce((select s.value->>'tel'  from settings s where s.org='hq' and s.key='co'),''),
    'team', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then g.name end,
    'rep',  case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then nullif(g.rep,'') end)
  from orders o join orgs g on g.id=o.org
  where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=test.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active)
$$;
revoke execute on function order_issuer(text) from public;
grant execute on function order_issuer(text) to anon, authenticated;

-- 業者ページ（me.html）：会社の名前と、発注書ごとのチームの名前 {name, teams:{発注書のトークン: チーム名}}
create or replace function my_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = test, extensions as $$
  select case when v.id is null then null else jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'teams', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 then
      coalesce((select jsonb_object_agg(o.token, g.name) from orders o join orgs g on g.id=o.org
        where o.vendor_id=v.id and coalesce(g.kind,'')<>'本部' and o.st in ('送付済','承諾','完了','請求済')),'{}'::jsonb)
      else '{}'::jsonb end) end
  from (select id from vendors where token=p_token and active) v
$$;
revoke execute on function my_issuer(text) from public;
grant execute on function my_issuer(text) to anon, authenticated;

-- ---------- 顧客（管理会社）ごとの共通ファイル（2026-12-18）。足すだけ（表1つ・関数6つ） ----------
-- 顧客のページの「ファイル」のタブに置く。フォルダは案件のファイルと同じ一覧（設定 → ファイル・写真）で、
-- 業者・職人に見えるかどうかもフォルダで決まる（file_folder_share）。見えるフォルダのファイルは、その顧客の全部の案件で、
-- 業者ページの案件の詳細に出る。置き場は保存領域 reports の staff/client/<顧客 id>/files/。本体は Edge Function case-photos を通して渡す。
create table if not exists client_files (
  id text primary key default ('KF'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  client_id text not null references clients(id) on delete cascade,
  kind text not null default 'その他',
  name text not null default '',
  path text not null unique,
  size bigint default 0,
  mime text default '',
  share boolean not null default false,
  who text default '',
  created_at timestamptz default now()
);
create index if not exists client_files_client on client_files(client_id);
alter table client_files enable row level security;   -- 表は直接触らせない（下の関数からだけ）

-- スタッフ：顧客の共通ファイルの一覧
create or replace function client_files_list(p_client text) returns jsonb
language sql security definer stable set search_path = test, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share,'who',f.who,'created_at',f.created_at) order by f.created_at),'[]'::jsonb)
  from client_files f where f.client_id=p_client and my_role() in ('hq','staff','viewer') and (my_role()='hq' or f.org=my_org()) $$;
-- スタッフ：足す（本体は先に保存領域に置く）。足した行の id を返す
create or replace function staff_add_client_file(p_client text, p_kind text, p_name text, p_path text, p_size bigint, p_mime text) returns text
language plpgsql security definer set search_path = test, extensions as $$
declare k clients; w text; kd text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into k from clients where id=p_client; if not found then return null; end if;
  if my_role()<>'hq' and k.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/client/'||p_client||'/files/%' then return null; end if;
  kd := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from public.profiles where id=auth.uid();
  insert into client_files(org,client_id,kind,name,path,size,mime,share,who)
  values(k.org,k.id,kd,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),file_folder_share(org_of(k.org,'file_folders'),kd),coalesce(w,'スタッフ'))
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
-- スタッフ：フォルダ・名前を直す（見えるかどうかはフォルダで付け直す）
create or replace function staff_set_client_file(p_id text, p_kind text, p_name text) returns boolean
language plpgsql security definer set search_path = test, extensions as $$
declare kd text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update client_files f set kind=kd, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200), share=file_folder_share(org_of(f.org,'file_folders'),kd)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
-- スタッフ：外す。外したファイルの場所を返す（本体は画面から保存領域で消す）
create or replace function staff_del_client_file(p_id text) returns text
language sql security definer set search_path = test, extensions as $$
  delete from client_files f where f.id=p_id and my_role() in ('hq','staff') and (my_role()='hq' or f.org=my_org()) returning f.path $$;
-- スタッフ：案件のファイルのタブに「顧客の共通ファイル」として並べる（その案件の顧客の分）
create or replace function case_client_files(p_case text) returns jsonb
language sql security definer stable set search_path = test, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share) order by f.created_at),'[]'::jsonb)
  from cases c join client_files f on f.client_id=c.client_id
  where c.id=p_case and my_role() in ('hq','staff','viewer') and (my_role()='hq' or c.org=my_org()) $$;
-- 業者ページ：その工程（または "M:<案件 id>"＝メンバーとして見る案件）の顧客の、業者に見せる共通ファイル。場所（path）は返さない
create or replace function my_client_files(p_token text, p_ref text) returns jsonb
language sql security definer stable set search_path = test, extensions as $$
  with v as (select id from vendors where token=p_token and active),
  c as (
    select p.case_id from v join procs p on p.vendor_id=v.id and p.id=p_ref where p_ref not like 'M:%'
    union
    select m.case_id from v join case_members m on m.vendor_id=v.id and m.case_id=substr(p_ref,3) where p_ref like 'M:%')
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from c join cases cs on cs.id=c.case_id join client_files f on f.client_id=cs.client_id and f.share $$;
revoke execute on function client_files_list(text), staff_add_client_file(text,text,text,text,bigint,text), staff_set_client_file(text,text,text), staff_del_client_file(text), case_client_files(text) from public, anon;
grant execute on function client_files_list(text), staff_add_client_file(text,text,text,text,bigint,text), staff_set_client_file(text,text,text), staff_del_client_file(text), case_client_files(text) to authenticated;
revoke execute on function my_client_files(text,text) from public;
grant execute on function my_client_files(text,text) to anon, authenticated;

-- 管理者：フォルダの一覧を保存する（設定 → ファイル・写真）。名前を変えたフォルダは、顧客の共通ファイルも一緒に変え、見えるかどうかを付け直す
--（今までの案件のファイルの分はそのまま。顧客の共通ファイルの2行を足しただけ）
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path = test, extensions as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  update case_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind
     and not exists(select 1 from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x where c.id=f.case_id and jsonb_typeof(c.folders)='array' and x->>'n'=f.kind);
  update case_files f set share=case_folder_share(f.case_id,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count;
  update client_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update client_files f set share=file_folder_share(o,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from file_folder_share(o,f.kind);
  return n;
end $$;
