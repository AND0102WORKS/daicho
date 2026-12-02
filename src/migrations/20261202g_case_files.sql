-- ---------- 案件のファイル（見積書・依頼元の発注書・図面・資料）。1案件に何個でも ----------
-- 置き場は保存領域 reports の staff/<案件>/files/。読み書きは下の関数からだけ（表を直接は触らせない）。
-- フォルダ（kind）ごとに、業者に見えるかどうかが決まる：図面・現場資料＝見える。見積書・依頼元の発注書・その他＝社内だけ。
-- share はその写し（下の check で、ほかのフォルダは見せられないように止める）。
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
  created_at timestamptz default now(),
  constraint case_files_share_ok check (not share or kind in ('図面','現場資料'))
);
create index if not exists case_files_case on case_files(case_id);
alter table case_files enable row level security;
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
         k in ('図面','現場資料'),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダ（種類）で決まる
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
         share=k in ('図面','現場資料')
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
