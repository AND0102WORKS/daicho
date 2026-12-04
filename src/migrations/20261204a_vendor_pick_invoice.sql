-- 2026-12-04 業者ページの請求：完了した物件の一覧から選んで請求書を出す（1件ずつも）。期間はカレンダーで選ぶ（開始日〜締日）。追加のみ
--  vendors.bill_whole＝true の業者は「月まとめだけ」：締日までの承認済みを全部載せないと出せない（1件ずつ・一部だけは不可）
alter table vendors add column if not exists bill_whole boolean default false;
-- 業者ページの「請求」：完了報告に id、業者に「月まとめだけ」を足す（今までの項目はそのまま）
create or replace function my_billing(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id where r.who=v.name and r.invoice_id=''),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i where i.who=v.name))
  from vendors v where v.token=p_token and v.active $$;
-- 業者が、選んだ完了報告（承認済み・まだ請求書に載っていない・開始日〜締日の中）で請求書を出す。発行した ID を返す
--  請求書の「何月分」は締日で決まる（業者の締日を過ぎていれば翌月分）。支払予定日はそこから会社の決まりで出る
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
    where r.who=v.name and r.st='承認' and r.invoice_id='' and r.done_date between p_from and p_to and r.id=any(p_reports);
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
revoke execute on function issue_invoice_pick(text,date,date,text[]) from public;
grant execute on function issue_invoice_pick(text,date,date,text[]) to anon, authenticated;
revoke execute on function my_billing(text) from public;
grant execute on function my_billing(text) to anon, authenticated;
