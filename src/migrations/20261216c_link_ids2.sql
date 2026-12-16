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

create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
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
create or replace function link_client_id() returns trigger language plpgsql security definer set search_path = public as $$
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

create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = public as $$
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
create or replace function client_renamed() returns trigger language plpgsql security definer set search_path = public as $$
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
CREATE OR REPLACE FUNCTION public.add_photos(p_token text, p_proc text, p_cat text, p_phase text, p_paths jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
CREATE OR REPLACE FUNCTION public.cancel_report(p_token text, p_proc text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
CREATE OR REPLACE FUNCTION public.confirm_statement(p_token text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update invoices i set st='確認済', confirmed_at=now() from vendors v
  where v.token=p_token and v.active and i.vendor_id=v.id and i.id=p_id and i.kind='支払明細書' and i.st='発行' returning true $function$;
CREATE OR REPLACE FUNCTION public.del_my_photo(p_token text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from photos f using vendors v where v.token=p_token and v.active and f.vendor_id=v.id and f.id=p_id
    and not exists (select 1 from reports r where r.proc_id=f.proc_id and r.st='承認') returning true $function$;
CREATE OR REPLACE FUNCTION public.issue_invoice(p_token text, p_month text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
CREATE OR REPLACE FUNCTION public.issue_invoice_pick(p_token text, p_from date, p_to date, p_reports text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
      and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org);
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
CREATE OR REPLACE FUNCTION public.my_ask_items(p_token text)
 RETURNS TABLE(proc_id text, items jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''
        and (case when public.kind_role(p.org,p.kind)='insp' then public.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end))
  from public.procs p join public.vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and p.ask='打診中' $function$;
CREATE OR REPLACE FUNCTION public.my_asks(p_token text)
 RETURNS TABLE(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and p.ask='打診中'
    and coalesce((p.ask_at at time zone 'Asia/Tokyo')::date, p.start_date, current_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION public.my_billing(p_token text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.vendor_id=v.id and r.invoice_id='' and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i
              where i.vendor_id=v.id and (i.issued_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $function$;
CREATE OR REPLACE FUNCTION public.my_case_files(p_token text, p_proc text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join procs p on p.vendor_id=v.id and p.id=p_proc join case_files f on f.case_id=p.case_id and f.share
  where v.token=p_token and v.active $function$;
CREATE OR REPLACE FUNCTION public.my_case_info(p_token text, p_proc text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from public.lines l where l.case_id=c.id and not l.cut and l.qty>0
        and (case when public.kind_role(p.org,p.kind)='insp' then public.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end)),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from public.procs q where q.case_id=c.id),
    'photos',(select count(*) from public.photos f where f.case_id=c.id))
  from public.vendors v join public.procs p on p.vendor_id=v.id join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $function$;
CREATE OR REPLACE FUNCTION public.my_inspections(p_token text, p_from date, p_to date)
 RETURNS TABLE(proc_id text, madori text, madori_guess boolean, self_lines integer, works jsonb, photos integer, cfg jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from public.lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from public.lines l where l.case_id=c.id and l.kind=public.kind_name(c.org,'own') and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from public.reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from public.procs q where q.case_id=c.id and q.id<>p.id and public.kind_role(q.org,q.kind) not in ('insp','survey')),
    (select count(*)::int from public.photos f where f.case_id=c.id),
    (select value from public.settings s where s.org=public.org_of(c.org,'cfg') and s.key='cfg')
  from public.vendors v join public.procs p on p.vendor_id=v.id join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and public.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $function$;
CREATE OR REPLACE FUNCTION public.my_job_orders(p_token text)
 RETURNS TABLE(proc_id text, order_no text, order_token text, order_st text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.vendor_id=v.id join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.vendor_id=v.id and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org) $function$;
CREATE OR REPLACE FUNCTION public.my_orders(p_token text)
 RETURNS TABLE(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamp with time zone, amount numeric, taxable boolean, sent timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.vendor_id=v.id join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $function$;
CREATE OR REPLACE FUNCTION public.my_photos(p_token text, p_proc text)
 RETURNS TABLE(id text, cat text, phase text, path text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select f.id, f.cat, f.phase, f.path, f.created_at from vendors v join procs p on p.vendor_id=v.id and p.id=p_proc
    join photos f on f.case_id=p.case_id and f.vendor_id=v.id
  where v.token=p_token and v.active order by f.created_at $function$;
CREATE OR REPLACE FUNCTION public.my_schedule(p_token text, p_from date, p_to date)
 RETURNS TABLE(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, c.client,
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from
    and coalesce(p.end_date,p.start_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION public.order_accept(p_token text, p_by text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active) returning true $function$;
CREATE OR REPLACE FUNCTION public.order_view(p_token text)
 RETURNS TABLE(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamp with time zone, prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  from orders o join cases c on c.id=o.case_id where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active) $function$;
CREATE OR REPLACE FUNCTION public.proc_done(p_token text, p_proc text, p_done boolean)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update procs p set prog = case when p_done then '完了' else '' end
  from vendors v where v.token=p_token and v.active and v.id=p.vendor_id and p.id=p_proc returning true $function$;
CREATE OR REPLACE FUNCTION public.submit_report(p_token text, p_proc text, p_done date, p_note text, p_extra integer, p_extra_note text, p_photos jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
