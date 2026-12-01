-- 2026-12-02 職種（工程の区分）を、会社ごとに設定で変えられるようにする（settings の kinds＝[{n:名前,k:役目,c:色}]）。追加のみ
--  業者ページ用の関数は、区分を「名前」ではなく「役目」で見る（insp＝検査・own＝自社施工・survey＝現地調査）。
--  設定がまだ無い会社は、今までの名前（AW検査・検査・自社施工・現地調査）のまま動く
create or replace function kind_role(p_org text, p_kind text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(x->>'k','') from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=p_org and s.key='kinds' and x->>'n'=p_kind limit 1),
    case p_kind when 'AW検査' then 'insp' when '検査' then 'insp' when '自社施工' then 'own' when '現地調査' then 'survey' when '清掃' then 'clean' when '鍵交換' then 'key' else '' end) $$;
create or replace function kind_name(p_org text, p_role text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x->>'n' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=p_org and s.key='kinds' and x->>'k'=p_role limit 1),
    case p_role when 'insp' then 'AW検査' when 'own' then '自社施工' when 'survey' then '現地調査' when 'clean' then '清掃' when 'key' then '鍵交換' else '' end) $$;
revoke execute on function kind_role(text,text) from public, anon;
revoke execute on function kind_name(text,text) from public, anon;
grant execute on function kind_role(text,text) to authenticated;
grant execute on function kind_name(text,text) to authenticated;
-- 業者ページ：その会社の職種の一覧（名前と役目）。検査の表示・写真の区分の初期値に使う
create or replace function my_kinds(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(s.value)='array' then s.value end from settings s where s.org=v.org and s.key='kinds'),'[]'::jsonb)
  from vendors v where v.token=p_token and v.active $$;
revoke execute on function my_kinds(text) from public;
grant execute on function my_kinds(text) to anon, authenticated;
create or replace function my_ask_items(p_token text)
returns table(proc_id text, items jsonb)
language sql security definer stable set search_path = public as $$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''
        and l.kind = case when public.kind_role(p.org,p.kind)='insp' then public.kind_name(p.org,'own') else p.kind end)
  from public.procs p join public.vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中' $$;
create or replace function my_case_info(p_token text, p_proc text) returns jsonb
language sql security definer stable set search_path = public as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from public.lines l where l.case_id=c.id and not l.cut and l.qty>0
        and l.kind = case when public.kind_role(p.org,p.kind)='insp' then public.kind_name(p.org,'own') else p.kind end),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from public.procs q where q.case_id=c.id),
    'photos',(select count(*) from public.photos f where f.case_id=c.id))
  from public.vendors v join public.procs p on p.who=v.name join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $$;
create or replace function my_inspections(p_token text, p_from date, p_to date)
returns table(proc_id text, madori text, madori_guess boolean, self_lines int, works jsonb, photos int, cfg jsonb)
language sql security definer stable set search_path = public as $$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from public.lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from public.lines l where l.case_id=c.id and l.kind=public.kind_name(c.org,'own') and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from public.reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from public.procs q where q.case_id=c.id and q.id<>p.id and public.kind_role(q.org,q.kind) not in ('insp','survey')),
    (select count(*)::int from public.photos f where f.case_id=c.id),
    (select value from public.settings s where s.org=c.org and s.key='cfg')
  from public.vendors v join public.procs p on p.who=v.name join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and public.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $$;
