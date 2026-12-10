-- 2026-12-10 案件ごとのフォルダ（ファイルのタブで、その案件だけのフォルダを作る）。足すだけ
-- cases.folders＝[{n,share}]（その案件だけのフォルダ。share＝業者・職人に見える）。全部の案件のフォルダは今までどおり settings の file_folders
alter table cases add column if not exists folders jsonb;
-- そのファイルが業者・職人に見えるか：案件のフォルダにその名前があれば、それで決める。無ければ全部の案件のフォルダ（設定）で決める
create or replace function case_folder_share(p_case text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select coalesce(
    (select bool_or(coalesce((x->>'share')::boolean,false)) from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x
      where c.id=p_case and jsonb_typeof(c.folders)='array' and x->>'n'=p_kind),
    (select file_folder_share(c.org,p_kind) from cases c where c.id=p_case),
    false) $$;
-- スタッフ：案件のフォルダを保存する。名前を変えたフォルダのファイルも一緒に変え、見えるかどうかを付け直す。直した数を返す（だめなら -1）
create or replace function staff_save_case_folders(p_case text, p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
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
         case_folder_share(c.id,k),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダで決まる
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
create or replace function staff_set_file(p_id text, p_kind text, p_name text, p_share boolean) returns boolean
language plpgsql security definer set search_path=public as $$
declare k text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update case_files f set kind=k, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200),
         share=case_folder_share(f.case_id,k)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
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
