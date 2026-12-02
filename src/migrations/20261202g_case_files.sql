-- ---------- 案件のファイル（見積書・依頼元の発注書・図面・資料）。1案件に何個でも ----------
-- 置き場は保存領域 reports の staff/<案件>/files/。読み書きは下の関数からだけ（表を直接は触らせない）。
-- フォルダ（kind）ごとに、業者に見えるかどうかが決まる：図面・現場資料＝見える。見積書・依頼元の発注書・その他＝社内だけ。
-- share はその写し。フォルダは設定で足す・消す・名前を変えられる（下の file_folder_share が、見えるかどうかを決める）。
create table if not exists case_files (
  id text primary key default ('CF'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  kind text not null default 'その他',
  name text not null default '',
  path text not null unique,
  size bigint default 0,
  mime text default '',
  share boolean not null default false,
  who text default '',
  created_at timestamptz default now()
);
create index if not exists case_files_case on case_files(case_id);
alter table case_files enable row level security;
-- ---------- フォルダ（ファイル）と写真の区分を、設定で足す・消す・名前を変える ----------
-- settings の file_folders＝[{n,share}]（share＝業者・職人に見えるフォルダ）、photo_cats＝[{n,ph,k}]（ph＝施工前・施工後を分ける、k＝台帳が中で使う役目）
-- そのフォルダが、業者・職人に見えるか。設定が無ければ 図面・現場資料 だけ
create or replace function file_folder_share(p_org text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select case when exists(select 1 from settings s where s.org=p_org and s.key='file_folders' and jsonb_typeof(s.value)='array')
    then coalesce((select bool_or(coalesce((x->>'share')::boolean,false)) from settings s, jsonb_array_elements(s.value) x where s.org=p_org and s.key='file_folders' and x->>'n'=p_kind),false)
    else p_kind in ('図面','現場資料') end $$;
-- スタッフ：案件のファイルの一覧
create or replace function case_files(p_case text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share,'who',f.who,'created_at',f.created_at) order by f.created_at),'[]'::jsonb)
  from case_files f where f.case_id=p_case and my_role() in ('hq','staff','viewer') and (my_role()='hq' or f.org=my_org()) $$;
-- スタッフ：ファイルを足す（本体は先に保存領域に置く）。足した行の id を返す
create or replace function staff_add_file(p_case text, p_kind text, p_name text, p_path text, p_size bigint, p_share boolean, p_mime text) returns text
language plpgsql security definer set search_path=public as $$
declare c cases; w text; k text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into c from cases where id=p_case; if not found then return null; end if;
  if my_role()<>'hq' and c.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/'||p_case||'/files/%' then return null; end if;
  k := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from profiles where id=auth.uid();
  insert into case_files(org,case_id,kind,name,path,size,mime,share,who)
  values(c.org,c.id,k,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),
         file_folder_share(c.org,k),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダ（種類）で決まる
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
-- スタッフ：種類・名前・業者に見せるか を直す
create or replace function staff_set_file(p_id text, p_kind text, p_name text, p_share boolean) returns boolean
language plpgsql security definer set search_path=public as $$
declare k text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update case_files f set kind=k, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200),
         share=file_folder_share(f.org,k)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
-- スタッフ：ファイルを外す。外したファイルの場所を返す（本体は画面から保存領域で消す）
create or replace function staff_del_file(p_id text) returns text
language sql security definer set search_path=public as $$
  delete from case_files f where f.id=p_id and my_role() in ('hq','staff') and (my_role()='hq' or f.org=my_org()) returning f.path $$;
-- 業者ページ：その工程の案件の、「業者に見せる」ファイルの一覧。場所（path）は返さない（本体は Edge Function case-photos を通して渡す）
create or replace function my_case_files(p_token text, p_proc text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join procs p on p.who=v.name and p.id=p_proc join case_files f on f.case_id=p.case_id and f.share
  where v.token=p_token and v.active $$;
revoke execute on function case_files(text), staff_add_file(text,text,text,text,bigint,boolean,text), staff_set_file(text,text,text,boolean), staff_del_file(text) from public, anon;
grant execute on function case_files(text), staff_add_file(text,text,text,text,bigint,boolean,text), staff_set_file(text,text,text,boolean), staff_del_file(text) to authenticated;
revoke execute on function my_case_files(text,text) from public;
grant execute on function my_case_files(text,text) to anon, authenticated;

-- 管理者：フォルダの一覧を保存する。名前を変えたフォルダのファイルも一緒に変え、見えるかどうかを付け直す
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  update case_files f set kind=p_renames->>f.kind where f.org=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update case_files f set share=file_folder_share(f.org,f.kind) where f.org=o and f.share is distinct from file_folder_share(f.org,f.kind);
  get diagnostics n = row_count; return n;
end $$;
-- 管理者：写真の区分の一覧を保存する。名前を変えた区分の写真も一緒に変える
create or replace function staff_save_photo_cats(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'photo_cats',p_list) on conflict (org,key) do update set value=excluded.value;
  update photos f set cat=p_renames->>f.cat where f.org=o and jsonb_typeof(p_renames)='object' and p_renames ? f.cat;
  get diagnostics n = row_count; return n;
end $$;
-- 業者ページ：写真の区分の一覧（設定が無ければ null → 画面の既定）
create or replace function my_photo_cats(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select (select s.value from settings s where s.org=v.org and s.key='photo_cats' and jsonb_typeof(s.value)='array') from vendors v where v.token=p_token and v.active $$;
revoke execute on function file_folder_share(text,text), staff_save_folders(jsonb,jsonb), staff_save_photo_cats(jsonb,jsonb) from public, anon;
grant execute on function file_folder_share(text,text), staff_save_folders(jsonb,jsonb), staff_save_photo_cats(jsonb,jsonb) to authenticated;
revoke execute on function my_photo_cats(text) from public;
grant execute on function my_photo_cats(text) to anon, authenticated;
