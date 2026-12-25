-- ====================================================================
-- 2026-12-25 全画面の洗い出しの「中」の2回目（migration 20261225a_chu2）。足すだけ（列・表・関数。消さない・型を変えない）
--  ・業者に見せるもの（設定 settings の key='vendor_view'：{client:依頼元の名前を出すか（初めは出さない）, tel:現場の担当の電話を出すか（初めは出す）}）
--  ・担当者の電話（設定 settings の key='staff_tel'：{名前: 電話}）→ 業者ページの案件の詳細に、施工管理の名前と電話（空なら会社の電話）
--  ・承諾したあとの発注書にも相談（order_talk）
--  ・業者の登録の内容の変更の申請（vendor_changes）。振込先は口座番号の下4桁だけ見せ、口座番号は受け取らない
--  ・要確認の「あとで」と「もう一度知らせる」の記録（check_marks）
--  ・案件の中止（cases.stop_at・stop_why・stop_by）
-- ====================================================================
alter table cases add column if not exists stop_at timestamptz;
alter table cases add column if not exists stop_why text;
alter table cases add column if not exists stop_by text;

create or replace function vendor_view(p_org text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select s.value from settings s where s.org=public.org_of(p_org,'vendor_view') and s.key='vendor_view' and jsonb_typeof(s.value)='object'),'{}'::jsonb) $$;
create or replace function shown_client(p_org text, p_client text) returns text
language sql stable security definer set search_path = public as $$
  select case when public.vendor_view(p_org)->>'client'='true' then p_client else '' end $$;
revoke execute on function vendor_view(text), shown_client(text,text) from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.my_asks(p_token text)
 RETURNS TABLE(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, c.prop, c.addr, public.shown_client(c.org,c.client), p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and p.ask='打診中'
    and coalesce((p.ask_at at time zone 'Asia/Tokyo')::date, p.start_date, current_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION public.my_orders(p_token text)
 RETURNS TABLE(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamp with time zone, amount numeric, taxable boolean, sent timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.no, o.token, c.prop, public.shown_client(c.org,c.client), o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.vendor_id=v.id join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $function$;
CREATE OR REPLACE FUNCTION public.my_schedule(p_token text, p_from date, p_to date)
 RETURNS TABLE(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, public.shown_client(c.org,c.client),
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.id=p.vendor_id
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from
    and coalesce(p.end_date,p.start_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $function$;
CREATE OR REPLACE FUNCTION public.order_view(p_token text)
 RETURNS TABLE(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamp with time zone, prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, public.shown_client(c.org,c.client),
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
create or replace function my_member_info(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',public.shown_client(c.org,c.client),
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'member',true,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo,'kind',l.kind) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=c.id and not l.cut and l.qty>0),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',false) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from procs q where q.case_id=c.id),
    'photos',(select count(*) from photos f where f.case_id=c.id))
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and m.case_id=p_case $$;
CREATE OR REPLACE FUNCTION public.my_case_info(p_token text, p_proc text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',public.shown_client(c.org,c.client),
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from public.lines l where l.case_id=c.id and not l.cut and l.qty>0
        and (case when public.kind_role(p.org,p.kind)='insp' then public.kind_role(p.org,l.kind)='insp' else l.kind=p.kind end)),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from public.procs q where q.case_id=c.id),
    'photos',(select count(*) from public.photos f where f.case_id=c.id),
    'mgr',case when coalesce(public.vendor_view(c.org)->>'tel','true')<>'false' then nullif(btrim(c.site_mgr),'') end,
    'mgr_tel',case when coalesce(public.vendor_view(c.org)->>'tel','true')<>'false' then coalesce(
        (select nullif(btrim(s.value->>btrim(c.site_mgr)),'') from public.settings s where s.org='hq' and s.key='staff_tel' and btrim(coalesce(c.site_mgr,''))<>''),
        (select nullif(btrim(s.value->>'tel'),'') from public.settings s where s.org='hq' and s.key='co')) end)
  from public.vendors v join public.procs p on p.vendor_id=v.id join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $function$;

-- 承諾したあとも相談できる（発注の状態は変えない。日程を変えるかどうかは会社が決める）
create or replace function order_state(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('st',o.st,'cancelled_at',case when o.st='取り消し' then o.cancelled_at end,
      'talk',case when o.st in ('送付済','承諾') and o.talk is not null and (o.talk_done_at is null or o.talk_done_at<(o.talk->>'at')::timestamptz) then o.talk end)
  from orders o where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org) $$;
create or replace function order_talk(p_token text, p_note text, p_days jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update orders o set talk=jsonb_build_object('note',left(btrim(coalesce(p_note,'')),500),'days',coalesce(clean_days(p_days),'[]'::jsonb),'at',now(),'after',o.st='承諾')
    where o.token=p_token and o.st in ('送付済','承諾') and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
      and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active);
  return found;
end $$;

-- 業者の登録の内容の変更の申請。業者は申請だけ（vendors は書き換えない）。会社が確かめて反映する
create table if not exists vendor_changes (
  id text primary key default ('VQ'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  vendor_id text not null references vendors(id) on delete cascade,
  body jsonb not null default '{}'::jsonb,       -- {phone,email,addr,inv,bank_note}（変えたい所だけ。口座番号は受け取らない）
  st text not null default '申請中',              -- 申請中／反映／差し戻し
  note text default '',
  created_at timestamptz default now(),
  done_by text, done_at timestamptz
);
create index if not exists vendor_changes_vendor on vendor_changes(vendor_id);
alter table vendor_changes enable row level security;
drop policy if exists sel_vendor_changes on vendor_changes; create policy sel_vendor_changes on vendor_changes for select using (sees_all() or (my_role() in ('staff','viewer') and vendor_mine((select v.name from vendors v where v.id=vendor_id))));
revoke all on vendor_changes from anon;
grant select on vendor_changes to authenticated;

create or replace function my_profile(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('name',v.name,'full',v.full_name,'type',v.type,'contact',v.contact,'phone',v.phone,'email',v.email,'addr',v.addr,
    'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,'whole',coalesce(v.bill_whole,false),
    'bank',(select nullif(regexp_replace(translate(b.bank,'０１２３４５６７８９','0123456789'),'[0-9]+([0-9]{4})','・・・\1','g'),'') from vendor_bank b where b.vendor_id=v.id limit 1),
    'req',(select jsonb_build_object('body',r.body,'at',r.created_at) from vendor_changes r where r.vendor_id=v.id and r.st='申請中' order by r.created_at desc limit 1),
    'req_back',(select jsonb_build_object('note',r.note,'at',r.done_at) from vendor_changes r where r.vendor_id=v.id and r.st='差し戻し' and r.done_at>now()-interval '14 days'
                 and not exists (select 1 from vendor_changes n where n.vendor_id=v.id and n.created_at>r.created_at) order by r.done_at desc limit 1))
  from vendors v where v.token=p_token and v.active $$;
create or replace function my_profile_request(p_token text, p_body jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare v vendors%rowtype; b jsonb := '{}'::jsonb; k text; x text;
begin
  select * into v from vendors where token=p_token and active; if not found then return false; end if;
  foreach k in array array['phone','email','addr','inv','bank_note'] loop
    x := left(btrim(coalesce(p_body->>k,'')),300);
    if k='bank_note' then x := regexp_replace(translate(x,'０１２３４５６７８９','0123456789'),'[0-9]{5,}','（数字は消しました）','g'); end if;   -- 口座番号はここでは受け取らない
    if x<>'' then b := b || jsonb_build_object(k,x); end if;
  end loop;
  if b='{}'::jsonb then return false; end if;
  if (select count(*) from vendor_changes r where r.vendor_id=v.id and r.created_at>now()-interval '1 day')>=10 then return false; end if;
  update vendor_changes set st='差し戻し', note='新しい申請に置き換え', done_at=now() where vendor_id=v.id and st='申請中';
  insert into vendor_changes(org,vendor_id,body) values (v.org,v.id,b);
  return true;
end $$;
revoke execute on function my_profile(text), my_profile_request(text,jsonb) from public;
grant execute on function my_profile(text), my_profile_request(text,jsonb) to anon, authenticated;

-- 要確認の「あとで」（kind='later'：until まで出さない。until が空＝状態が変わるまで）と、「もう一度知らせる」の記録（kind='nudge'）
create table if not exists check_marks (
  org text not null default 'hq' references orgs(id),
  key text not null,
  kind text not null default 'later',
  until date,
  sig text default '',
  by text default '',
  at timestamptz default now(),
  primary key (org,key,kind)
);
alter table check_marks enable row level security;
drop policy if exists sel_check_marks on check_marks; create policy sel_check_marks on check_marks for select using (sees_all() or org=my_org());
drop policy if exists ins_check_marks on check_marks; create policy ins_check_marks on check_marks for insert with check (is_hq() or (my_role()='staff' and org=my_org()));
drop policy if exists upd_check_marks on check_marks; create policy upd_check_marks on check_marks for update using (is_hq() or (my_role()='staff' and org=my_org()));
drop policy if exists del_check_marks on check_marks; create policy del_check_marks on check_marks for delete using (is_hq() or (my_role()='staff' and org=my_org()));
revoke all on check_marks from anon;
grant select, insert, update, delete on check_marks to authenticated;

-- 業者の変更の申請を、会社が確かめて反映／差し戻し（管理者だけ）。反映では、電話・メール・住所・登録番号を vendors に写す（振込先は人が確かめて台帳で直す）
create or replace function vendor_change_done(p_id text, p_st text, p_note text) returns boolean
language plpgsql security definer set search_path = public as $$
declare r vendor_changes%rowtype; me text;
begin
  if not is_hq() then raise exception '管理者だけができる'; end if;
  if p_st not in ('反映','差し戻し') then return false; end if;
  select * into r from vendor_changes where id=p_id and st='申請中' for update; if not found then return false; end if;
  select coalesce(name,email,'') into me from profiles where id=auth.uid();
  if p_st='反映' then
    update vendors v set phone=coalesce(nullif(r.body->>'phone',''),v.phone), email=coalesce(nullif(r.body->>'email',''),v.email),
      addr=coalesce(nullif(r.body->>'addr',''),v.addr), inv=coalesce(nullif(r.body->>'inv',''),v.inv) where v.id=r.vendor_id;
  end if;
  update vendor_changes set st=p_st, note=left(coalesce(p_note,''),300), done_by=coalesce(me,''), done_at=now() where id=p_id;
  return true;
end $$;
revoke execute on function vendor_change_done(text,text,text) from public, anon;
grant execute on function vendor_change_done(text,text,text) to authenticated;
