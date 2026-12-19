-- 2026-12-18 請求書を「支払に使う口座」ごとに分ける（足すだけ）
--  ・決まり：請求書1枚＝口座1つ＝振込1回
--  ・チームごとに「支払に使う口座」（名前だけ。番号は入れない）を設定で入れる。同じ名前のチームの分は1枚にまとまる
--  ・業者は今までどおり1回押すだけ。案件のチームの口座が違えば、台帳が請求書を分けて作る
--  ・もう出してある請求書・支払明細書は分け直さない
alter table orgs     add column if not exists pay_acct text default '';   -- 支払に使う口座の名前（空＝分けない）
alter table invoices add column if not exists acct text default '';       -- この請求書・支払明細書を払う口座の名前

create or replace function org_acct(p_org text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select btrim(coalesce(pay_acct,'')) from orgs where id=p_org),'') $$;
revoke execute on function org_acct(text) from public, anon;
grant execute on function org_acct(text) to authenticated;

-- 月まとめの請求書（業者ページ）：口座ごとに1枚
create or replace function issue_invoice(p_token text, p_month text) returns text
language plpgsql security definer set search_path = public as $$
declare v vendors; pf date; pt date; its jsonb; sub int; tx int; nid text; first_id text; a text;
begin
  select * into v from vendors where token=p_token and active; if not found then raise exception 'link'; end if;
  select pfrom,pto into pf,pt from close_period(p_month,v.close_day);
  for a in select distinct org_acct(c.org) from reports r join cases c on c.id=r.case_id
            where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt order by 1 loop
    select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
             'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'org',c.org) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0)
      into its, sub
      from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
      where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt and org_acct(c.org)=a;
    tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
    insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv,acct)
    values(v.org,v.name,'請求書',p_month,pf,pt,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,''),a) returning id into nid;
    update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
    if first_id is null then first_id := nid; end if;
  end loop;
  if first_id is null then raise exception 'empty'; end if;
  return first_id;
end $$;

-- 選んで出す請求書（業者ページ）：確かめは今までどおり、作るときに口座ごとに分ける
create or replace function issue_invoice_pick(p_token text, p_from date, p_to date, p_reports text[]) returns text
language plpgsql security definer set search_path = public as $$
declare v vendors; its jsonb; sub int; tx int; n int; nid text; first_id text; mon text; cl int; a text;
begin
  select * into v from vendors where token=p_token and active; if not found then raise exception 'link'; end if;
  if p_from is null or p_to is null or p_from>p_to then raise exception 'range'; end if;
  if coalesce(cardinality(p_reports),0)=0 then raise exception 'empty'; end if;
  perform 1 from reports where id=any(p_reports) for update;   -- 同時に2回押されても二重にならないように
  select count(*) into n
    from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
    where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date between p_from and p_to and r.id=any(p_reports)
      and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org);
  if n=0 then raise exception 'empty'; end if;
  if n<>(select count(distinct x) from unnest(p_reports) x) then raise exception 'changed'; end if;   -- 選んだ物件が、もう請求できない（取り消し・請求済みなど）
  if coalesce(v.bill_whole,false) and exists(select 1 from reports r where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.done_date<=p_to and not (r.id=any(p_reports))) then
    raise exception 'whole'; end if;
  cl := coalesce(v.close_day,31);
  mon := case when cl>=28 or extract(day from p_to)<=cl then to_char(p_to,'YYYY-MM') else to_char(p_to+interval '1 month','YYYY-MM') end;
  for a in select distinct org_acct(c.org) from reports r join cases c on c.id=r.case_id where r.id=any(p_reports) order by 1 loop
    select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
             'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'org',c.org) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0)
      into its, sub
      from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
      where r.vendor_id=v.id and r.st='承認' and r.invoice_id='' and r.id=any(p_reports) and org_acct(c.org)=a;
    tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
    insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv,acct)
    values(v.org,v.name,'請求書',mon,p_from,p_to,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,''),a) returning id into nid;
    update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
    if first_id is null then first_id := nid; end if;
  end loop;
  return first_id;
end $$;

-- 業者ページの請求：物件ごとに、払う口座の名前も返す（出す前に「2枚に分かれます」と見せるため）
create or replace function my_billing(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply,'acct',org_acct(c.org)) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.vendor_id=v.id and r.invoice_id='' and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc, i.acct),'[]'::jsonb) from invoices i
              where i.vendor_id=v.id and (i.issued_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $$;

-- 会社が出す支払明細書：全チームの分をまとめ、口座ごとに1枚（本部の人だけ）。作った枚数を返す
create or replace function make_statement(p_who text, p_month text) returns int
language plpgsql security definer set search_path = public as $$
declare v vendors; pf date; pt date; its jsonb; sub int; tx int; nid text; k int := 0; a text; txb boolean;
begin
  if not (my_role()='hq' or (my_role()='staff' and my_org()='hq')) then raise exception '本部の人だけが作れる'; end if;
  select * into v from vendors where name=p_who order by active desc limit 1;
  txb := coalesce(v.taxable,true);
  select pfrom,pto into pf,pt from close_period(p_month,coalesce(v.close_day,31));
  perform 1 from reports r where r.who=p_who and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt for update;
  for a in select distinct org_acct(c.org) from reports r join cases c on c.id=r.case_id
            where r.who=p_who and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt order by 1 loop
    select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',coalesce(p.kind,''),'done_date',r.done_date,
             'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'org',c.org) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0)
      into its, sub
      from reports r join cases c on c.id=r.case_id left join procs p on p.id=r.proc_id
      where r.who=p_who and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt and org_acct(c.org)=a;
    tx := case when txb then round(sub*0.1) else 0 end;
    insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv,acct)
    values(coalesce(v.org,'hq'),p_who,'支払明細書',p_month,pf,pt,its,sub,tx,sub+tx,txb,coalesce(v.inv,''),a) returning id into nid;
    update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
    k := k+1;
  end loop;
  return k;
end $$;
revoke execute on function make_statement(text,text) from public, anon;
grant execute on function make_statement(text,text) to authenticated;
