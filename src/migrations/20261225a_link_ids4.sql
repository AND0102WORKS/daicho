-- 2026-12-25 業者・顧客を番号でつなぐ 残り：データベースの中で、まだ名前で探していた手続き4つ。関数の置き換えだけ（表・データは変えない）
--  ・案件のメンバー（見るだけ）：その業者の工程があるかを番号で見る
--  ・休みの予定（業者ページ）：その業者の行を番号で読む（書くときの行の見出しは今まで通り 名前と月）
--  ・業者の請求書の番号：同じ業者・同じ月の続き番号を、番号でも数える（名前を変えた月でも番号が重ならない）
CREATE OR REPLACE FUNCTION public.invoice_mark()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pre text; n int;
begin
  if tg_op='INSERT' then
    if coalesce(new.no,'')='' and coalesce(new.month,'') ~ '^\d{4}-\d{2}$' then
      pre := substr(new.month,3,2)||substr(new.month,6,2)||'-';
      perform pg_advisory_xact_lock(hashtext('invoice_no|'||new.who||'|'||new.month));
      select coalesce(max(substr(i.no,6)::int),0)+1 into n from invoices i where (i.who=new.who or i.vendor_id=(select v.id from vendors v where v.name=new.who limit 1)) and i.month=new.month and i.no ~ ('^'||pre||'\d+$');
      new.no := pre||lpad(n::text,2,'0');
    end if;
    return new;
  end if;
  if new.st='取り消し' and old.st is distinct from '取り消し' then new.cancelled_at := now(); new.cancelled_by := me_name();
  elsif old.st='取り消し' then new.st := old.st; new.cancelled_at := old.cancelled_at; new.cancelled_by := old.cancelled_by; end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.my_member_cases(p_token text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('case_id',c.id,'prop',c.prop,'addr',c.addr,'done',c.done,
      'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog) order by q.start_date nulls last, q.id),'[]'::jsonb) from procs q where q.case_id=c.id))
    order by c.done nulls first, m.created_at desc),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and not exists (select 1 from procs p where p.case_id=c.id and p.vendor_id=v.id) $function$
;
CREATE OR REPLACE FUNCTION public.my_plan(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v vendors; td date := (now() at time zone 'Asia/Tokyo')::date; m0 text; m1 text;
begin
  select * into v from vendors where token=p_token and active;
  if v.id is null then return null; end if;
  m0 := to_char(td,'YYYY-MM'); m1 := to_char(date_trunc('month',td)+interval '1 month','YYYY-MM');
  return jsonb_build_object('sched',coalesce(v.sched,false),'today',td,'months',
    (select jsonb_agg(jsonb_build_object('month',mm,'days',coalesce(d.days,'{}'),'note',coalesce(d.note,''),'submitted_at',d.submitted_at,
        'req',coalesce(d.req,'{}'),'req_note',coalesce(d.req_note,'')) order by mm)
     from unnest(array[m0,m1]) mm left join days_off d on d.org=v.org and d.vendor_id=v.id and d.month=mm));
end $function$
;
CREATE OR REPLACE FUNCTION public.submit_plan(p_token text, p_month text, p_days integer[], p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v vendors; td date := (now() at time zone 'Asia/Tokyo')::date; m0 text; m1 text; cur days_off; dd int[]; rq int[]; last int; direct boolean;
begin
  select * into v from vendors where token=p_token and active;
  if v.id is null then return jsonb_build_object('ok',false,'reason','bad_link'); end if;
  if not coalesce(v.sched,false) then return jsonb_build_object('ok',false,'reason','not_sched'); end if;
  m0 := to_char(td,'YYYY-MM'); m1 := to_char(date_trunc('month',td)+interval '1 month','YYYY-MM');
  if p_month is null or p_month not in (m0,m1) then return jsonb_build_object('ok',false,'reason','bad_month'); end if;
  last := extract(day from (to_date(p_month||'-01','YYYY-MM-DD')+interval '1 month'-interval '1 day'))::int;
  select coalesce(array_agg(distinct x order by x),'{}') into dd from unnest(coalesce(p_days,'{}')) x where x between 1 and last;
  select * into cur from days_off where org=v.org and vendor_id=v.id and month=p_month;
  direct := p_month=m1 and (extract(day from td)<=15 or cur.submitted_at is null);
  if direct then
    insert into days_off(org,who,month,days,note,submitted_at,req,req_note,req_at)
      values(v.org,v.name,p_month,dd,left(coalesce(p_note,''),200),now(),'{}','',null)
    on conflict (org,who,month) do update set days=excluded.days, note=excluded.note, submitted_at=now(), req='{}', req_note='', req_at=null;
    return jsonb_build_object('ok',true,'mode','saved','n',cardinality(dd));
  end if;
  -- 希望：いまの休みに無い日だけ。今月は、今日から先の日だけ
  select coalesce(array_agg(x order by x),'{}') into rq from unnest(dd) x
    where not (x = any(coalesce(cur.days,'{}'))) and (p_month<>m0 or x>=extract(day from td)::int);
  insert into days_off(org,who,month,days,req,req_note,req_at)
    values(v.org,v.name,p_month,'{}',rq,left(coalesce(p_note,''),200),now())
  on conflict (org,who,month) do update set req=excluded.req, req_note=excluded.req_note, req_at=now();
  return jsonb_build_object('ok',true,'mode','request','n',cardinality(rq));
end $function$
;
