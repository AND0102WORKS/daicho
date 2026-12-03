-- 検査の打診・案件の詳細で業者ページに出す明細：自社施工の行ではなく、職種が検査の行にする（ほかの職種と同じ決まり）。
-- 全体の工事は、検査の発注書のほうに載る（金額なし）。表・データは変えない
create or replace function my_ask_items(p_token text)
returns table(proc_id text, items jsonb)
language sql security definer stable set search_path = public as $$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''
        and (case when public.kind_role(p.org,p.kind)='insp' then public.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end))
  from public.procs p join public.vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中' $$;
create or replace function my_case_info(p_token text, p_proc text) returns jsonb
language sql security definer stable set search_path = public as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from public.lines l where l.case_id=c.id and not l.cut and l.qty>0
        and (case when public.kind_role(p.org,p.kind)='insp' then public.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end)),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from public.procs q where q.case_id=c.id),
    'photos',(select count(*) from public.photos f where f.case_id=c.id))
  from public.vendors v join public.procs p on p.who=v.name join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $$;
