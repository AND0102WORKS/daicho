-- 2026-12-23 取り消しは「消さずに、取り消しの印を付けて残す」／業者との行き違いを減らす（足すだけ：列・関数・トリガー。消さない・型は変えない）
--  1) 発注・業者の請求書（支払明細書）の取り消し：行は残し、状態を「取り消し」にする。だれが・いつは、データベースが入れる
--  2) 業者ページ：取り消された発注のお知らせ（「確認しました」を押すまで残る）・日程の変更（前と後）・「都合が悪い」のときの行ける日とひとこと・承諾する前の相談
--  3) 請求書の番号（業者ごと・締めの月ごとの連番。例 2612-01）

-- ---------- 発注 ----------
alter table orders add column if not exists cancelled_at timestamptz;             -- 取り消した日時（データベースが入れる）
alter table orders add column if not exists cancelled_by text default '';         -- 取り消した人の名前（データベースが入れる）
alter table orders add column if not exists cancel_ack_at timestamptz;            -- 業者が「確認しました」を押した日時
alter table orders add column if not exists cancel_info jsonb;                    -- 取り消したときの控え {amt:発注金額, st:取り消す前の状態, procs:残した工程の番号}
alter table orders add column if not exists talk jsonb;                           -- 承諾する前の業者からの相談 {note, days:[行ける日], at}
alter table orders add column if not exists talk_done_at timestamptz;             -- 相談に返事をした日時（台帳で「返事をした」を押したとき）

-- ---------- 請求書・支払明細書 ----------
alter table invoices add column if not exists cancelled_at timestamptz;
alter table invoices add column if not exists cancelled_by text default '';
alter table invoices add column if not exists no text default '';                 -- 請求書の番号。今までの分は空のまま

-- ---------- 工程（打診） ----------
alter table procs add column if not exists ask_prev jsonb;                        -- 日程を変えて打診し直したときの、前の日程 {who, s, e, amt}
alter table procs add column if not exists ask_note text default '';              -- 「都合が悪い」のときの業者のひとこと
alter table procs add column if not exists ask_days jsonb;                        -- 「都合が悪い」のときの、業者が行ける日 ["2027-01-06", …]

-- だれが取り消したか
create or replace function me_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(name,''),'スタッフ') from profiles where id=auth.uid()),'') $$;
revoke execute on function me_name() from public, anon;
grant execute on function me_name() to authenticated;

-- 状態が「取り消し」になったら日時と人を入れる。戻したら（「元に戻す」）消す。
-- 取り消した発注は、ほかの動き（受けたチームの完工など）で「完了」や「請求済」に生き返らない
create or replace function order_cancel_mark() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.st='取り消し' and old.st is distinct from '取り消し' then
    new.cancelled_at := now(); new.cancelled_by := me_name(); new.cancel_ack_at := null;
  elsif old.st='取り消し' and new.st in ('完了','請求済') then new.st := old.st;
  elsif old.st='取り消し' and new.st is distinct from '取り消し' then
    new.cancelled_at := null; new.cancelled_by := ''; new.cancel_ack_at := null; new.cancel_info := null;
  end if;
  return new;
end $$;
drop trigger if exists order_cancel_mark on orders;
create trigger order_cancel_mark before update on orders for each row execute function order_cancel_mark();

-- 請求書：番号を付ける（業者ごと・締めの月ごとの連番。取り消した分の番号は使い回さない）。取り消した請求書は、ほかの状態に戻らない
create or replace function invoice_mark() returns trigger language plpgsql security definer set search_path = public as $$
declare pre text; n int;
begin
  if tg_op='INSERT' then
    if coalesce(new.no,'')='' and coalesce(new.month,'') ~ '^\d{4}-\d{2}$' then
      pre := substr(new.month,3,2)||substr(new.month,6,2)||'-';
      perform pg_advisory_xact_lock(hashtext('invoice_no|'||new.who||'|'||new.month));
      select coalesce(max(substr(i.no,6)::int),0)+1 into n from invoices i where i.who=new.who and i.month=new.month and i.no ~ ('^'||pre||'\d+$');
      new.no := pre||lpad(n::text,2,'0');
    end if;
    return new;
  end if;
  if new.st='取り消し' and old.st is distinct from '取り消し' then new.cancelled_at := now(); new.cancelled_by := me_name();
  elsif old.st='取り消し' then new.st := old.st; new.cancelled_at := old.cancelled_at; new.cancelled_by := old.cancelled_by; end if;
  return new;
end $$;
drop trigger if exists invoice_mark on invoices;
create trigger invoice_mark before insert or update on invoices for each row execute function invoice_mark();

-- 打診の返事のひとこと・行ける日は、次の打診を始めたら空に戻す
create or replace function proc_ask_reset() returns trigger language plpgsql set search_path = public as $$
begin
  if new.ask is distinct from old.ask and coalesce(new.ask,'') not like '辞退%' then new.ask_note := ''; new.ask_days := null; end if;
  return new;
end $$;
drop trigger if exists proc_ask_reset on procs;
create trigger proc_ask_reset before update on procs for each row execute function proc_ask_reset();
revoke execute on function order_cancel_mark(), invoice_mark(), proc_ask_reset() from public, anon, authenticated;

-- 請求書・支払明細書の取り消し（支払済みになる前だけ・本部の人だけ、は今までどおり）。行を消さずに印を付け、載っていた完了報告を「まだ請求していない」に戻す
create or replace function cancel_invoice(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare i invoices%rowtype; k int;
begin
  if not coalesce(my_role()='hq' or (my_role()='staff' and my_org()='hq'),false) then raise exception '本部の人だけが取り消せる'; end if;
  select * into i from invoices where id=p_id for update;
  if not found then raise exception 'この請求書は、もう無い'; end if;
  if i.st='取り消し' then raise exception 'もう取り消してある'; end if;
  if i.st='支払済' then raise exception '支払済みのものは取り消せない'; end if;
  update reports set invoice_id='' where invoice_id=p_id; get diagnostics k = row_count;
  update invoices set st='取り消し' where id=p_id;
  return k;
end $$;
revoke execute on function cancel_invoice(text) from public, anon;
grant execute on function cancel_invoice(text) to authenticated;

-- 業者ページの請求：取り消した分は別に返す（履歴に薄く出す。金額の合計には入れない）
create or replace function my_billing(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply,'acct',org_acct(c.org)) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.vendor_id=v.id and r.invoice_id='' and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org'-'cancelled_by' order by i.issued_at desc, i.acct),'[]'::jsonb) from invoices i
              where i.vendor_id=v.id and i.st<>'取り消し' and (i.issued_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(i.org)),
    'cancelled', (select coalesce(jsonb_agg(to_jsonb(i)-'org'-'cancelled_by' order by i.issued_at desc, i.acct),'[]'::jsonb) from invoices i
              where i.vendor_id=v.id and i.st='取り消し' and (i.issued_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $$;

-- 業者ページ：取り消された発注（「確認しました」を押すまで）
create or replace function my_cancels(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('token',o.token,'no',o.no,'prop',c.prop,'kind',o.kind,'start_date',o.start_date,'end_date',o.end_date,'at',o.cancelled_at) order by o.cancelled_at desc),'[]'::jsonb)
  from vendors v join orders o on o.vendor_id=v.id join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st='取り消し' and o.cancel_ack_at is null and coalesce(o.to_org,'')=''
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org) $$;
create or replace function ack_cancel(p_token text, p_order text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update orders o set cancel_ack_at=now() from vendors v
    where v.token=p_token and v.active and o.vendor_id=v.id and o.token=p_order and o.st='取り消し' and o.cancel_ack_at is null;
  return found;
end $$;

-- 業者ページ：発注を取り消したあとも台帳に残っている工程（次に何も決めていないもの）。「行かないでください」と出した現場が予定に残らないように隠す。
-- もう一度打診する・承諾済みで入れる・発注書を出すと、また出る
create or replace function my_hidden_procs(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct p.id),'[]'::jsonb)
  from vendors v join procs p on p.vendor_id=v.id join orders o on o.case_id=p.case_id and o.vendor_id=v.id and o.st='取り消し'
  where v.token=p_token and v.active and coalesce(p.order_id,'')='' and coalesce(p.ask,'')='' and coalesce(o.cancel_info->'procs','[]'::jsonb) ? p.id $$;

-- 業者ページ：日程を変えて打診し直した分の、前の日程と金額。金額は、発注書を送ってある工程だけ（送っていなければ、業者は金額を見ていない）
create or replace function my_ask_prev(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object('s',p.ask_prev->>'s','e',p.ask_prev->>'e',
      'amt0',case when o.id is not null then (p.ask_prev->>'amt')::numeric end,'amt1',case when o.id is not null then p.amt end)),'{}'::jsonb)
  from vendors v join procs p on p.vendor_id=v.id left join orders o on o.id=p.order_id and coalesce(p.order_id,'')<>'' and o.vendor_id=v.id and o.st in ('送付済','承諾')
  where v.token=p_token and v.active and p.ask='打診中' and jsonb_typeof(p.ask_prev)='object' and p.ask_prev->>'who'=v.name $$;

-- 業者が書いた「行ける日」を整える：日付の形のものだけ・3つまで
create or replace function clean_days(p_days jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select nullif(coalesce((select jsonb_agg(x order by x) from (select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p_days)='array' then p_days else '[]'::jsonb end) x
    where x ~ '^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' order by x limit 3) t),'[]'::jsonb),'[]'::jsonb) $$;

-- 打診に「都合が悪い」：今までの返事に、行ける日とひとことを添える（どちらも任意）
create or replace function answer_ask_note(p_token text, p_proc text, p_note text, p_days jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  r := answer_ask(p_token,p_proc,false);
  if r like '辞退%' then update procs set ask_note=left(btrim(coalesce(p_note,'')),500), ask_days=clean_days(p_days) where id=p_proc; end if;
  return r;
end $$;

-- 発注書のページ：取り消されたか・相談を送ってあるか
create or replace function order_state(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('st',o.st,'cancelled_at',case when o.st='取り消し' then o.cancelled_at end,
      'talk',case when o.st='送付済' and o.talk is not null and (o.talk_done_at is null or o.talk_done_at<(o.talk->>'at')::timestamptz) then o.talk end)
  from orders o where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org) $$;
-- 承諾する前の相談（発注は「送付済」＝返事待ちのまま）
create or replace function order_talk(p_token text, p_note text, p_days jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update orders o set talk=jsonb_build_object('note',left(btrim(coalesce(p_note,'')),500),'days',coalesce(clean_days(p_days),'[]'::jsonb),'at',now())
    where o.token=p_token and o.st='送付済' and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
      and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active);
  return found;
end $$;
revoke execute on function clean_days(jsonb) from public, anon, authenticated;
revoke execute on function my_hidden_procs(text), my_cancels(text), ack_cancel(text,text), my_ask_prev(text), answer_ask_note(text,text,text,jsonb), order_state(text), order_talk(text,text,jsonb) from public;
grant execute on function my_hidden_procs(text), my_cancels(text), ack_cancel(text,text), my_ask_prev(text), answer_ask_note(text,text,text,jsonb), order_state(text), order_talk(text,text,jsonb) to anon, authenticated;
