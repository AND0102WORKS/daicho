-- 2026-12-01 職人が、業者ページから来月の予定（休み）を出す。今月・締切後は「休みの希望」として出し、台帳で認める。追加のみ
--  days_off.days＝決まった休み。note＝ひとこと。submitted_at＝本人が出した日時。req＝休みの希望（まだ認めていない日）。req_note／req_at
alter table days_off add column if not exists note text default '';
alter table days_off add column if not exists submitted_at timestamptz;
alter table days_off add column if not exists req int[] default '{}';
alter table days_off add column if not exists req_note text default '';
alter table days_off add column if not exists req_at timestamptz;
-- 業者ページ：自分の今月・来月の予定。「予定を管理する」印（vendors.sched）のある人だけが出せる
create or replace function my_plan(p_token text) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare v vendors; td date := (now() at time zone 'Asia/Tokyo')::date; m0 text; m1 text;
begin
  select * into v from vendors where token=p_token and active;
  if v.id is null then return null; end if;
  m0 := to_char(td,'YYYY-MM'); m1 := to_char(date_trunc('month',td)+interval '1 month','YYYY-MM');
  return jsonb_build_object('sched',coalesce(v.sched,false),'today',td,'months',
    (select jsonb_agg(jsonb_build_object('month',mm,'days',coalesce(d.days,'{}'),'note',coalesce(d.note,''),'submitted_at',d.submitted_at,
        'req',coalesce(d.req,'{}'),'req_note',coalesce(d.req_note,'')) order by mm)
     from unnest(array[m0,m1]) mm left join days_off d on d.org=v.org and d.who=v.name and d.month=mm));
end $$;
-- 出す。来月の分は、15日まで（または初めて出すとき）はそのまま休みになる。それ以外（今月・締切後の直し）は「希望」になり、台帳で認めるまで休みにはならない
create or replace function submit_plan(p_token text, p_month text, p_days int[], p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v vendors; td date := (now() at time zone 'Asia/Tokyo')::date; m0 text; m1 text; cur days_off; dd int[]; rq int[]; last int; direct boolean;
begin
  select * into v from vendors where token=p_token and active;
  if v.id is null then return jsonb_build_object('ok',false,'reason','bad_link'); end if;
  if not coalesce(v.sched,false) then return jsonb_build_object('ok',false,'reason','not_sched'); end if;
  m0 := to_char(td,'YYYY-MM'); m1 := to_char(date_trunc('month',td)+interval '1 month','YYYY-MM');
  if p_month is null or p_month not in (m0,m1) then return jsonb_build_object('ok',false,'reason','bad_month'); end if;
  last := extract(day from (to_date(p_month||'-01','YYYY-MM-DD')+interval '1 month'-interval '1 day'))::int;
  select coalesce(array_agg(distinct x order by x),'{}') into dd from unnest(coalesce(p_days,'{}')) x where x between 1 and last;
  select * into cur from days_off where org=v.org and who=v.name and month=p_month;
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
end $$;
revoke execute on function my_plan(text) from public;
revoke execute on function submit_plan(text,text,int[],text) from public;
grant execute on function my_plan(text) to anon, authenticated;
grant execute on function submit_plan(text,text,int[],text) to anon, authenticated;
