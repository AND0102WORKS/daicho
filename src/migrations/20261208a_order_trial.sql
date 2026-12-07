-- 試しの発注（テスト運用の前に試しで出した発注）：印を付けると、業者ページから外れる（発注・工程・完了報告・請求・発注書のリンク）
-- 消さない。印を外せば元どおり見える。台帳では灰色の「試し」で残る。お金の計算（原価・支払）は変えない
alter table orders add column if not exists trial boolean default false;
-- 発注の無い工程（打診だけ・予定だけ）にも付けられる
alter table procs add column if not exists trial boolean default false;

-- 工程が「試し」か（工程に印がある、または「試し」の発注に付いている）
create or replace function is_trial_proc(p_id text) returns boolean
language sql stable set search_path=public as $$
  select exists(select 1 from procs p where p.id=p_id and coalesce(p.trial,false))
      or exists(select 1 from procs p join orders o on (o.id=p.order_id and p.order_id<>'') or o.proc_id=p.id
                where p.id=p_id and coalesce(o.trial,false)) $$;

-- 業者ページの打診：試しの工程は出さない
create or replace function my_asks(p_token text)
returns table(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamptz)
language sql stable security definer set search_path=public as $$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中' and not public.is_trial_proc(p.id)
  order by p.start_date, c.prop $$;

create or replace function my_orders(p_token text)
returns table(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamptz, amount numeric, taxable boolean, sent timestamptz)
language sql stable security definer set search_path=public as $$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.who=v.name join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済') and not coalesce(o.trial,false)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $$;

create or replace function my_job_orders(p_token text)
returns table(proc_id text, order_no text, order_token text, order_st text)
language sql stable security definer set search_path=public as $$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.who=v.name join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.who=v.name and not coalesce(o.trial,false) $$;

create or replace function my_schedule(p_token text, p_from date, p_to date)
returns table(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
language sql stable security definer set search_path=public as $$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, c.client,
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from
    and not public.is_trial_proc(p.id)
  order by p.start_date, c.prop $$;

create or replace function my_billing(p_token text) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.who=v.name and r.invoice_id='' and not public.is_trial_proc(r.proc_id)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i
              where i.who=v.name and not exists(select 1 from reports r2 where r2.invoice_id=i.id and public.is_trial_proc(r2.proc_id))))
  from vendors v where v.token=p_token and v.active $$;

-- 発注書のページ（業者用）：試しの発注は開けない（見つからない、と出る）
create or replace function order_view(p_token text)
returns table(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamptz, prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
language sql stable security definer set search_path=public as $$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, c.client,
    nullif(
      coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'price',l.price,'memo',l.memo) order by l.no) from lines l where l.order_id=o.id),'[]'::jsonb)
      || case when public.kind_role(o.org,o.kind)='insp' then
        coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',l.qty,'unit',l.unit,'memo',l.memo,'kind',l.kind,'np',true,
            'who',coalesce(nullif(l.who,''),(select string_agg(distinct p.who,'・') from procs p where p.case_id=l.case_id and p.kind=l.kind and l.kind<>'' and coalesce(p.who,'')<>''))) order by l.no, l.id)
           from lines l where l.case_id=o.case_id and l.order_id is distinct from o.id and not l.cut and coalesce(l.qty,0)>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''),'[]'::jsonb)
        else '[]'::jsonb end,
      '[]'::jsonb),
    c.plan,
    (select jsonb_agg(jsonb_build_object('kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'prog',p.prog,
        'who',case when public.kind_role(o.org,o.kind)='insp' then nullif(p.who,'') end,
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    coalesce(c.key_info,''),
    coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token and not coalesce(o.trial,false)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;

create or replace function order_accept(p_token text, p_by text) returns boolean
language sql security definer set search_path=public as $$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and not coalesce(o.trial,false)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) returning true $$;

-- 業者の請求：試しの発注の完了報告は選べない
create or replace function issue_invoice_pick(p_token text, p_from date, p_to date, p_reports text[]) returns text
language plpgsql security definer set search_path=public as $$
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
    where r.who=v.name and r.st='承認' and r.invoice_id='' and r.done_date between p_from and p_to and r.id=any(p_reports)
      and not public.is_trial_proc(r.proc_id);   -- 試しの発注の完了報告は請求できない
  if n=0 then raise exception 'empty'; end if;
  if n<>(select count(distinct x) from unnest(p_reports) x) then raise exception 'changed'; end if;   -- 選んだ物件が、もう請求できない（取り消し・請求済みなど）
  if coalesce(v.bill_whole,false) and exists(select 1 from reports r where r.who=v.name and r.st='承認' and r.invoice_id='' and r.done_date<=p_to and not (r.id=any(p_reports))) then
    raise exception 'whole'; end if;
  cl := coalesce(v.close_day,31);
  mon := case when cl>=28 or extract(day from p_to)<=cl then to_char(p_to,'YYYY-MM') else to_char(p_to+interval '1 month','YYYY-MM') end;
  tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
  insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv)
  values(v.org,v.name,'請求書',mon,p_from,p_to,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,'')) returning id into nid;
  update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
  return nid;
end $$;
