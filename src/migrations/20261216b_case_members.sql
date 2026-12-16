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
language sql stable security definer set search_path = public as $$
  select case when my_role() not in ('hq','staff','viewer') then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('vendor_id',m.vendor_id,'name',coalesce(v.name,''),'who',m.who,'at',m.created_at) order by m.created_at)
    from case_members m join cases c on c.id=m.case_id left join vendors v on v.id=m.vendor_id
    where m.case_id=p_case and (my_role()='hq' or c.org=my_org())),'[]'::jsonb) end $$;
-- 台帳：メンバーに足す・外す（管理者・スタッフ）
create or replace function staff_set_case_member(p_case text, p_vendor text, p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare co text; nm text;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  select org into co from cases where id=p_case and (my_role()='hq' or org=my_org()); if co is null then return false; end if;
  if p_on then
    if not exists (select 1 from vendors where id=p_vendor and active) then return false; end if;
    select name into nm from profiles where id=auth.uid();
    insert into case_members(org,case_id,vendor_id,who) values (co,p_case,p_vendor,coalesce(nm,'')) on conflict (case_id,vendor_id) do nothing;
  else
    delete from case_members where case_id=p_case and vendor_id=p_vendor;
  end if;
  return true;
end $$;
-- 業者ページ：メンバーとして見られる現場（その業者の工程がある案件は除く。工程のほうに出るため）
create or replace function my_member_cases(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('case_id',c.id,'prop',c.prop,'addr',c.addr,'done',c.done,
      'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog) order by q.start_date nulls last, q.id),'[]'::jsonb) from procs q where q.case_id=c.id))
    order by c.done nulls first, m.created_at desc),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and not exists (select 1 from procs p where p.case_id=c.id and p.who=v.name) $$;
-- 業者ページ：メンバーとして見る案件の詳細（鍵情報・金額は出さない）。作業の内容は全部の区分
create or replace function my_member_info(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join case_files f on f.case_id=m.case_id and f.share
  where v.token=p_token and v.active and m.case_id=p_case $$;
revoke execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) from public, anon;
grant execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) to authenticated;
revoke execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) from public;
grant execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) to anon, authenticated;
