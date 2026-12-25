-- ワークス台帳 v4（旧称：Aチーム統合台帳） — Supabase (PostgreSQL) スキーマ
-- 方針：
--   * すべての表に org（所属：hq＝本部／fc_a..fc_d）。本部版では全行 'hq'。
--   * id は既存のテキスト id をそのまま使う（移行で C1302 / P00012 / L284-c8d などを維持）。
--   * JS 側の項目名と列名はできるだけ同じ。予約語だけ変える（case→case_id, order→order_id, end→end_date, date→start_date）。
--   * updated_at はトリガで自動。削除は物理削除（監査が要るものは audit に残す）。
--   * 権限は RLS：profiles.role が 'hq' なら全部、'fc' なら自分の org だけ。職人・業者は専用ビュー＋トークンで読む。

create extension if not exists pgcrypto;

-- ---------- 所属と利用者 ----------
create table if not exists orgs (
  id text primary key,            -- 'hq','fc_a','fc_b','fc_c','fc_d'
  name text not null,
  created_at timestamptz default now()
);
insert into orgs (id,name) values ('hq','本部') on conflict do nothing;

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  org text not null default 'hq' references orgs(id),
  role text not null default 'staff',   -- 'hq'（本部管理者：全 org を見る）／'staff'（自 org の読み書き）／'viewer'（自 org の閲覧）
  created_at timestamptz default now()
);

-- ---------- マスタ ----------
create table if not exists clients (            -- 依頼元
  id text primary key default ('CL'||substr(gen_random_uuid()::text,1,8)),
  org text not null default 'hq' references orgs(id),
  name text not null,
  full_name text default '',
  mail text default '',
  method text default '',         -- 請求書の様式：先方規定／弊社仕様
  close_day int default 31,       -- 締日
  site int default 30,            -- 支払サイト（日）
  note text default '',
  src text default '',
  updated_at timestamptz default now(),
  unique(org,name)
);

create table if not exists vendors (            -- 発注先（職人・業者・経費）。全社共通（org は作成元の記録）
  id text primary key default ('V'||substr(gen_random_uuid()::text,1,8)),
  org text not null default 'hq' references orgs(id),
  name text not null unique,
  full_name text default '',
  type text default '外注',        -- 外注／経費（昔の「専属」は外注として扱う。予定を管理する人は sched の印）
  def_kind text default '',       -- 既定の工程区分
  inv text default '',            -- インボイス登録番号
  bank text default '',
  close_day int default 30,
  site int default 30,
  phone text default '',
  email text default '',
  taxable boolean default true,   -- 課税事業者か（インボイス登録あり）。false＝免税事業者：発注は税抜金額のまま（消費税を足さない）
  token text unique default encode(gen_random_bytes(12),'hex'),  -- 職人ページ用の個人リンク
  active boolean default true,
  src text default '',
  updated_at timestamptz default now()
);

create table if not exists prices (             -- 単価表
  id text primary key,
  org text not null default 'hq' references orgs(id),
  name text not null,
  alias text default '',          -- 別名（／区切り）
  kind text default '',
  unit text default '式',
  price int default 0,            -- 下代（業者への発注単価）
  sell int default 0,             -- 販売単価（顧客へ）
  who text default '',            -- 既定の発注先
  client text default '',         -- 依頼元別単価（空＝共通）
  memo text default '',
  updated_at timestamptz default now()
);

-- ---------- 案件 ----------
create table if not exists cases (
  id text primary key,
  org text not null default 'hq' references orgs(id),
  client text default '',         -- 依頼元名（clients.name）
  prop text default '',           -- 物件名＋号室
  kind text default '',
  st text default '受注',          -- 受注／施工中／完工／請求済 …
  live boolean default true,      -- 運用中
  ord text default '未',           -- 発注：未／済
  ord_by text default '',         -- 'order'＝発注から自動／'' ＝手動
  sales int default 0,            -- 売上税抜
  add_amt int default 0,          -- 追加
  bill text default '',           -- 請求月 YYYY-MM
  kisan date,                     -- 起算日
  want date,                      -- 依頼元の完了希望日
  plan date,                      -- 弊社の完了予定日
  plan_manual boolean default false,
  done date,                      -- 完工日
  keyx text default '',           -- 鍵交換（'有'／''）
  warr text default '',           -- 設備保証（'有'／''）
  recv text default '',           -- 受注受付の受付ID（inbox.key）
  case_no text default '',        -- 案件番号
  src text default '',
  memo text default '',
  items text default '',
  report text default '',
  photo text default '',
  addr text default '',           -- 現場住所（職人ページ用）
  key_info text default '',       -- 鍵情報（キーボックスの場所・番号など。発注書に出す）
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table cases add column if not exists key_info text default '';
alter table cases add column if not exists madori text default '';     -- 間取り（1R／1K／1DK／1LDK／2K／2DK／2LDK／3K以上）。検査のボリュームに使う
alter table cases add column if not exists est_amt int default 0;        -- 見積金額（税抜）
alter table cases add column if not exists est_date date;                -- 見積の提出日
alter table cases add column if not exists est_file text default '';     -- 見積書のファイル（保存領域 reports の中の場所）
alter table clients add column if not exists est_mode text default '';   -- 見積の作り方：''／依頼元の画面で作る／台帳で作る
alter table vendors add column if not exists kinds text default '';    -- 担当できる区分（カンマ区切り。例：清掃,AW検査）。兼任できる。空なら既定の工程区分だけ
create index if not exists cases_org_live on cases(org,live);
create index if not exists cases_client on cases(client);
create index if not exists cases_done on cases(done);

create table if not exists procs (               -- 工程
  id text primary key,
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  kind text default '',
  who text default '',            -- 発注先名
  start_date date,
  end_date date,
  amt int default 0,              -- 発注金額（税抜。2026-11 から。それより前の外注には税込で入っているものがある）
  month text default '',          -- 支払月
  prog text default '',           -- 完了など
  order_id text default '',
  auto boolean default false,     -- 発注から自動生成
  memo text default '',
  updated_at timestamptz default now()
);
create index if not exists procs_case on procs(case_id);
create index if not exists procs_who_date on procs(who,start_date);

alter table procs add column if not exists ask text default '';      -- 日程の打診：''／打診中／受諾／辞退:業者名（断られたら工程の業者は空に戻る）
alter table procs add column if not exists ask_at timestamptz;          -- 打診・返事の日時
create table if not exists lines (               -- 明細
  id text primary key,
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  no int,                         -- 依頼元の行番号
  name text default '',
  spec text default '',           -- 場所
  qty numeric default 1,
  unit text default '式',
  sell int default 0,             -- 販売単価
  price int default 0,            -- 原価単価
  kind text default '',
  who text default '',
  memo text default '',
  cut boolean default false,      -- 依頼元が落とした行
  src text default '',            -- 'PO'＝依頼元の発注書から
  order_id text default '',
  updated_at timestamptz default now()
);
create index if not exists lines_case on lines(case_id);
alter table lines add column if not exists cost_qty numeric;            -- 原価の数量（発注書に出る）。空なら qty と同じ。受注は数量×単価、発注は一式…と変えられる
alter table lines add column if not exists cost_unit text default '';   -- 原価の単位。空なら unit と同じ

create table if not exists orders (              -- 発注
  id text primary key,
  org text not null default 'hq' references orgs(id),
  no text unique,                 -- AW-H0001
  case_id text not null references cases(id) on delete cascade,
  who text default '',
  kind text default '',
  start_date date,
  end_date date,
  due date,                       -- 回答期限
  naiyo text default '',
  memo text default '',
  st text default '下書き',         -- 下書き／送付済／承諾／完了／請求済
  sent timestamptz,
  accepted_at timestamptz,        -- 業者が承諾した日時
  accepted_by text default '',
  token text unique default encode(gen_random_bytes(12),'hex'),  -- 業者の承諾ページ用URL
  proc_id text default '',
  taxable boolean default true,   -- 発注した時点の発注先の課税区分。false＝消費税を足さない（免税事業者）
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table vendors add column if not exists taxable boolean default true;
alter table orders add column if not exists taxable boolean default true;
create index if not exists orders_case on orders(case_id);
create index if not exists orders_who on orders(who);

-- ---------- 入金・支払・休み・設定 ----------
create table if not exists receipts (            -- 入金 recv：依頼元×月
  org text not null default 'hq' references orgs(id),
  client text not null,
  month text not null,
  amount int default 0,
  updated_at timestamptz default now(),
  primary key(org,client,month)
);
create table if not exists payments (            -- 支払済 paid：発注先×月
  org text not null default 'hq' references orgs(id),
  who text not null,
  month text not null,
  amount int default 0,
  updated_at timestamptz default now(),
  primary key(org,who,month)
);
create table if not exists days_off (            -- 職人の休み
  org text not null default 'hq' references orgs(id),
  who text not null,
  month text not null,
  days int[] default '{}',
  primary key(org,who,month)
);
create table if not exists settings (            -- 計上基準など
  org text not null default 'hq' references orgs(id),
  key text not null,
  value jsonb,
  primary key(org,key)
);

-- ---------- 受注受付（定期タスク・GAS が書く） ----------
create table if not exists inbox (
  key text primary key,           -- 受付ID
  org text not null default 'hq' references orgs(id),
  case_no text default '',
  client text default '',
  order_no text default '',
  prop text default '',
  room text default '',
  prop_code text default '',
  recv_date date,
  net int default 0, tax int default 0, gross int default 0,
  estimate int default 0,
  plan date, move_in date, cancel date,
  memo text default '', items text default '', url text default '',
  po_lines jsonb,                 -- 依頼元の発注書の明細（配列）
  merged_case text default '',    -- 台帳に取り込んだ案件 id
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- ---------- 採番 ----------
create table if not exists counters (
  org text not null references orgs(id),
  name text not null,
  value bigint not null default 0,
  primary key(org,name)
);
insert into counters(org,name,value) values ('hq','order',0),('hq','case',0),('hq','proc',0),('hq','line',0),('hq','price',0)
  on conflict do nothing;

create or replace function next_no(p_org text, p_name text) returns bigint
language sql security definer as $$
  insert into counters(org,name,value) values (p_org,p_name,1)
  on conflict (org,name) do update set value = counters.value + 1
  returning value;
$$;

-- ---------- updated_at ----------
-- ---------- 完了報告と業者の請求（業者ページから） ----------
create table if not exists reports (            -- 完了報告：工程1つに1つ（出し直しは上書き）
  id text primary key default ('R'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  proc_id text not null unique,
  case_id text not null references cases(id) on delete cascade,
  who text default '',
  done_date date,
  note text default '',           -- 業者のコメント
  base int default 0,             -- 報告した時点の発注金額（税抜）
  extra int default 0,            -- 追加金額（税抜）。スタッフが承認すると工程の金額に足される
  extra_note text default '',     -- 追加の理由
  photos jsonb default '[]',      -- 保存領域 reports の中の場所の一覧
  st text default '報告済',        -- 報告済／承認／差し戻し
  reply text default '',          -- 差し戻しの理由
  approved_at timestamptz,
  invoice_id text default '',     -- 請求書・支払明細書に載ったら入る（二重請求を防ぐ）
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists invoices (           -- 業者の請求書（業者が発行）／支払明細書（会社が発行）：発注先×締め期間
  id text primary key default ('I'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  who text not null,
  kind text default '請求書',      -- 請求書／支払明細書
  month text default '',          -- 締めた月 '2026-11'
  period_from date,
  period_to date,
  items jsonb default '[]',       -- 載せた完了報告の写し（物件・区分・完了日・金額）
  subtotal int default 0,         -- 税抜
  tax int default 0,
  total int default 0,
  taxable boolean default true,   -- 発行した時点の発注先の課税区分
  inv text default '',            -- 発行した時点の登録番号（インボイス）
  st text default '発行',          -- 発行／確認済（業者が支払明細書を確認）／支払済
  issued_at timestamptz default now(),
  confirmed_at timestamptz,
  paid_date date,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists photos (             -- 写真台帳：案件ごと・区分ごと（現地調査／清掃／クロス貼替／リペア／その他／完了検査）。1枚1行
  id text primary key default ('F'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  proc_id text default '',        -- どの工程から入れたか
  who text default '',            -- 入れた人（発注先名。社員も発注先として登録して業者ページから入れる）
  cat text not null default 'その他',
  phase text default '',          -- 前／後／''（清掃・クロス貼替・リペアは施工前後を分ける）
  path text not null unique,      -- 保存領域 reports の中の場所
  created_at timestamptz default now()
);
create index if not exists photos_case on photos(case_id);
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['clients','vendors','prices','cases','procs','lines','orders','receipts','payments','inbox','reports','invoices'] loop
    execute format('drop trigger if exists touch_%1$s on %1$s; create trigger touch_%1$s before update on %1$s for each row execute function touch_updated_at();', t);
  end loop; end $$;

-- ---------- 監査（消した・直した記録。後で「誰がいつ」を追える） ----------
create table if not exists audit (
  id bigserial primary key,
  at timestamptz default now(),
  uid uuid default auth.uid(),
  tbl text, op text, row_id text, before jsonb, after jsonb
);
create or replace function audit_row() returns trigger language plpgsql security definer as $$
begin
  if tg_op='DELETE' then insert into audit(tbl,op,row_id,before) values (tg_table_name,tg_op,old.id,to_jsonb(old)); return old;
  elsif tg_op='UPDATE' then insert into audit(tbl,op,row_id,before,after) values (tg_table_name,tg_op,new.id,to_jsonb(old),to_jsonb(new)); return new;
  else insert into audit(tbl,op,row_id,after) values (tg_table_name,tg_op,new.id,to_jsonb(new)); return new; end if;
end $$;
do $$ declare t text; begin
  foreach t in array array['cases','procs','lines','orders'] loop
    execute format('drop trigger if exists audit_%1$s on %1$s; create trigger audit_%1$s after insert or update or delete on %1$s for each row execute function audit_row();', t);
  end loop; end $$;

-- ---------- 権限（RLS） ----------
create or replace function my_role() returns text language sql stable security definer as $$
  select coalesce((select role from profiles where id = auth.uid()), 'none') $$;
create or replace function my_org() returns text language sql stable security definer as $$
  select coalesce((select org from profiles where id = auth.uid()), '') $$;
-- 読める：本部管理者は全部、それ以外は自 org。書ける：本部管理者と staff（自 org）。
do $$ declare t text; begin
  foreach t in array array['clients','vendors','prices','cases','procs','lines','orders','receipts','payments','days_off','settings','inbox','reports','invoices','photos'] loop
    execute format('alter table %1$s enable row level security;', t);
    execute format('drop policy if exists sel_%1$s on %1$s; create policy sel_%1$s on %1$s for select using (my_role()=''hq'' or org=my_org());', t);
    execute format('drop policy if exists ins_%1$s on %1$s; create policy ins_%1$s on %1$s for insert with check (my_role()=''hq'' or (my_role()=''staff'' and org=my_org()));', t);
    execute format('drop policy if exists upd_%1$s on %1$s; create policy upd_%1$s on %1$s for update using (my_role()=''hq'' or (my_role()=''staff'' and org=my_org()));', t);
    execute format('drop policy if exists del_%1$s on %1$s; create policy del_%1$s on %1$s for delete using (my_role()=''hq'' or (my_role()=''staff'' and org=my_org()));', t);
  end loop; end $$;
alter table profiles enable row level security;
drop policy if exists sel_profiles on profiles; create policy sel_profiles on profiles for select using (id=auth.uid() or my_role()='hq');
drop policy if exists upd_profiles on profiles; create policy upd_profiles on profiles for update using (my_role()='hq');
alter table orgs enable row level security;
drop policy if exists sel_orgs on orgs; create policy sel_orgs on orgs for select using (true);
alter table counters enable row level security;   -- next_no() は security definer なので直接は触れない
alter table audit enable row level security;
drop policy if exists sel_audit on audit; create policy sel_audit on audit for select using (my_role()='hq');

-- 新規ユーザーに profile を自動で作る（役割は本部が後で直す）
create or replace function handle_new_user() returns trigger language plpgsql security definer as $$
begin insert into profiles(id,email,name) values (new.id,new.email,split_part(new.email,'@',1)) on conflict do nothing; return new; end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- ---------- 職人・業者向け（ログイン無し、トークンで） ----------
-- 職人：自分の工程（vendors.token で引く）。業者：発注1件（orders.token で引く）。anon から RPC だけ許す。
-- 鍵情報（key_info）も返す（職人が現場に入るのに要る）。戻り値の形を変えるので drop してから作る。
drop function if exists my_schedule(text,date,date);
create or replace function my_schedule(p_token text, p_from date, p_to date)
returns table(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
language sql security definer stable as $$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, c.client,
    -- 鍵情報は、その工程の業者にはいつでも見せる（2026-11-26 北村さんの指示。以前は作業日の3日前〜終了の翌日だけだった）。打診中の工程は下の条件で出ない
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'      -- 打診中は出さない（受けたら出る）
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from   -- 期間に少しでも掛かる工程（前の週から続く工程も出す）
  order by p.start_date, c.prop $$;
-- 業者ページの工程（今はこちらを使う）：my_schedule に、発注金額（amt・税抜）と完了報告（rep）を足したもの
create or replace function my_jobs(p_token text, p_from date, p_to date)
returns table(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text,
              amt int, rep jsonb)
language sql security definer stable as $$
  select s.*, coalesce(p.amt,0),
    (select jsonb_build_object('st',r.st,'reply',r.reply,'done_date',r.done_date,'note',r.note,'extra',r.extra,'extra_note',r.extra_note,
        'photos',r.photos,'billed',r.invoice_id<>'') from reports r where r.proc_id=s.proc_id)
  from my_schedule(p_token,p_from,p_to) s join procs p on p.id=s.proc_id $$;
-- 発注書 2ページ目の工程表用に、同じ案件の全工程（procs）と完了予定日（plan）も返す。鍵情報（key_info）も返す。
-- 他社の名前・金額は出さない（区分・日付・工事内容だけ）。mine＝この発注の工程。戻り値の形を変えるので drop してから作る。
-- 発注先が免税事業者なら消費税を足さない（taxable）も返す。
drop function if exists order_view(text);
create or replace function order_view(p_token text)
returns table(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamptz,
              prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
language sql security definer stable as $$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, c.client,
    (select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'price',l.price,'memo',l.memo) order by l.no) from lines l where l.order_id=o.id),
    c.plan,
    (select jsonb_agg(jsonb_build_object('kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'prog',p.prog,
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        -- 区分ごとの工事内容：その工程の発注の「内容」と、同じ区分の明細（場所＋名称。落とした行・数量0は除く）
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    c.key_info, coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;   -- 無効にした発注先への発注書は開けない
create or replace function order_accept(p_token text, p_by text) returns boolean
language sql security definer as $$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) returning true $$;   -- 無効にした発注先は承諾できない
create or replace function proc_done(p_token text, p_proc text, p_done boolean) returns boolean
language sql security definer as $$
  update procs p set prog = case when p_done then '完了' else '' end
  from vendors v where v.token=p_token and v.active and v.name=p.who and p.id=p_proc returning true $$;   -- 無効にした発注先のリンクでは変えられない
create or replace function my_vendor(p_token text) returns table(name text, type text)
language sql security definer stable as $$ select name, type from vendors where token=p_token and active $$;
-- 業者ページ（me.html）の「発注」一覧：その発注先への発注（送付済み以降。下書きは出さない）。金額は明細の合計（税抜）
create or replace function my_orders(p_token text)
returns table(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date,
              st text, accepted_at timestamptz, amount numeric, taxable boolean, sent timestamptz)
language sql security definer stable as $$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.who=v.name join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $$;
-- 業者ページのリンクを作り直す（リンクが漏れたとき）。台帳にログインしたスタッフだけ。古いリンクはすぐ使えなくなる
create or replace function reset_vendor_token(p_name text) returns text
language plpgsql security definer as $$
declare t text;
begin
  if my_role() not in ('hq','staff') then raise exception 'not allowed'; end if;
  t := substr(replace(gen_random_uuid()::text,'-',''),1,24);
  update vendors set token=t where name=p_name;
  return t;
end $$;
-- ---------- 業者ページ：日程の打診（工程を組む画面の予定表から） ----------
-- 業者ページ：自分への打診（返事待ち）。鍵情報・金額は出さない
create or replace function my_asks(p_token text)
returns table(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamptz)
language sql security definer stable as $$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中'
  order by p.start_date, c.prop $$;

-- 業者ページ：打診に返事。受ける→'受諾'。都合が悪い→工程の業者を空に戻し '辞退:業者名'
create or replace function answer_ask(p_token text, p_proc text, p_ok boolean)
returns text language plpgsql security definer as $$
declare nm text; r text;
begin
  select name into nm from vendors where token=p_token and active; if nm is null then return 'ng'; end if;
  update procs set ask=case when p_ok then '受諾' else '辞退:'||nm end,
                   who=case when p_ok then who else '' end, ask_at=now()
   where id=p_proc and who=nm and ask='打診中' returning ask into r;
  return coalesce(r,'ng');
end $$;

-- ---------- 業者ページ：工程に発注書をつなぐ（下書きの発注は工程に出さない） ----------
create or replace function my_job_orders(p_token text)
returns table(proc_id text, order_no text, order_token text, order_st text)
language sql security definer stable as $$
  select p.id, o.no, o.token, o.st
  from vendors v join procs p on p.who=v.name join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.who=v.name $$;   -- 発注書の宛先が自分のものだけ（工程の業者を付け替えても、前の業者宛ての発注書は出さない）
-- 打診に、その業者が受け持つ工事の内容（その区分の明細。検査は自社施工）を出す。金額は出さない
create or replace function my_ask_items(p_token text)
returns table(proc_id text, items jsonb)
language sql security definer stable as $$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0
        and l.kind = case when p.kind in ('AW検査','検査') then '自社施工' else p.kind end)
  from procs p join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中' $$;
-- 業者ページ：案件の詳細（打診のときも見られる）。鍵情報・金額・ほかの業者の名前は出さない。写真は Edge Function case-photos（src/functions/）が期限つきリンクを返す
create or replace function my_case_info(p_token text, p_proc text) returns jsonb
language sql security definer stable as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'ask',p.ask,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=c.id and not l.cut and l.qty>0
        and l.kind = case when p.kind in ('AW検査','検査') then '自社施工' else p.kind end),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',q.id=p.id) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from procs q where q.case_id=c.id),
    'photos',(select count(*) from photos f where f.case_id=c.id))
  from vendors v join procs p on p.who=v.name join cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.id=p_proc $$;
-- ---------- 業者ページ：検査の予定とボリューム ----------
-- 検査（AW検査）の工程ごとに：間取り（無ければ発注内容・明細の文字から推測）、自社施工の明細の行数、
-- 同じ現場の他の工程（区分・業者・完了報告の状態）、写真の枚数。業者ページで「大・中・小」と「検査に行ってよいか」を出す
create or replace function my_inspections(p_token text, p_from date, p_to date)
returns table(proc_id text, madori text, madori_guess boolean, self_lines int, works jsonb, photos int, cfg jsonb)
language sql security definer stable as $$
  select p.id,
    coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'')||' '||
      coalesce((select string_agg(l.name,' ') from lines l where l.case_id=c.id),'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    coalesce(c.madori,'')='',
    (select count(*)::int from lines l where l.case_id=c.id and l.kind='自社施工' and coalesce(l.qty,0)>0),
    (select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'who',q.who,'prog',q.prog,
        'report',(select r.st from reports r where r.proc_id=q.id)) order by q.start_date nulls last),'[]'::jsonb)
      from procs q where q.case_id=c.id and q.id<>p.id and q.kind not in ('AW検査','検査','現地調査')),
    (select count(*)::int from photos f where f.case_id=c.id),
    (select value from settings s where s.org=c.org and s.key='cfg')
  from vendors v join procs p on p.who=v.name join cases c on c.id=p.case_id
  where v.token=p_token and v.active and p.kind in ('AW検査','検査')
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $$;
-- ---------- 写真台帳 ----------
-- 業者ページから写真を登録（写真の本体は先に保存領域へ送ってある）。自分の工程の案件にだけ。場所は自分のリンクのフォルダだけ
create or replace function add_photos(p_token text, p_proc text, p_cat text, p_phase text, p_paths jsonb) returns int
language plpgsql security definer as $$
declare v vendors; p procs; n int;
begin
  select * into v from vendors where token=p_token and active; if not found then return 0; end if;
  select * into p from procs where id=p_proc and who=v.name; if not found then return 0; end if;
  insert into photos(org,case_id,proc_id,who,cat,phase,path)
  select p.org, p.case_id, p.id, v.name, coalesce(nullif(p_cat,''),'その他'), coalesce(p_phase,''), x
  from jsonb_array_elements_text(coalesce(p_paths,'[]'::jsonb)) x where x like p_token||'/%'
  on conflict (path) do nothing;
  get diagnostics n = row_count; return n;
end $$;
-- 業者ページ：その工程の案件で、自分が入れた写真
create or replace function my_photos(p_token text, p_proc text) returns table(id text, cat text, phase text, path text, created_at timestamptz)
language sql security definer stable as $$
  select f.id, f.cat, f.phase, f.path, f.created_at from vendors v join procs p on p.who=v.name and p.id=p_proc
    join photos f on f.case_id=p.case_id and f.who=v.name
  where v.token=p_token and v.active order by f.created_at $$;
-- 業者ページ：自分が入れた写真を外す（その工程の完了報告が承認される前だけ）。本体は画面から保存領域で消す
create or replace function del_my_photo(p_token text, p_id text) returns boolean
language sql security definer as $$
  delete from photos f using vendors v where v.token=p_token and v.active and f.who=v.name and f.id=p_id
    and not exists (select 1 from reports r where r.proc_id=f.proc_id and r.st='承認') returning true $$;
-- 台帳：案件の写真（スタッフだけ）
create or replace function case_photos(p_case text) returns table(id text, proc_id text, who text, cat text, phase text, path text, created_at timestamptz)
language sql security definer stable as $$
  select f.id, f.proc_id, f.who, f.cat, f.phase, f.path, f.created_at from photos f
  where f.case_id=p_case and my_role() in ('hq','staff','viewer') and (my_role()='hq' or f.org=my_org()) order by f.cat, f.phase, f.created_at $$;
-- 台帳（スタッフ）がパソコンから写真を入れる。場所は保存領域の staff/ の下。工程が無くても案件に入れられる
create or replace function staff_add_photos(p_case text, p_cat text, p_phase text, p_paths jsonb) returns int
language plpgsql security definer as $$
declare c cases; n int; who text;
begin
  if my_role() not in ('hq','staff') then return 0; end if;
  select * into c from cases where id=p_case; if not found then return 0; end if;
  if my_role()<>'hq' and c.org<>my_org() then return 0; end if;
  select coalesce(nullif(name,''),email,'スタッフ') into who from profiles where id=auth.uid();
  insert into photos(org,case_id,proc_id,who,cat,phase,path)
  select c.org, c.id, '', coalesce(who,'スタッフ'), coalesce(nullif(p_cat,''),'その他'), coalesce(p_phase,''), x
  from jsonb_array_elements_text(coalesce(p_paths,'[]'::jsonb)) x where x like 'staff/%'
  on conflict (path) do nothing;
  get diagnostics n = row_count; return n;
end $$;
-- 台帳（スタッフ）が写真を外す。外した写真の場所を返す（本体は画面から保存領域で消す）
create or replace function staff_del_photo(p_id text) returns text
language sql security definer as $$
  delete from photos f where f.id=p_id and my_role() in ('hq','staff') and (my_role()='hq' or f.org=my_org()) returning f.path $$;
-- ---------- 業者ページ：完了報告・請求 ----------
-- 業者ページのリンク（vendors.token）が有効か。写真の保存領域のきまり（anon が自分のフォルダにだけ置ける）で使う
create or replace function vendor_token_ok(p_token text) returns boolean
language sql security definer stable as $$ select exists(select 1 from vendors where token=p_token and active) $$;
-- 締め期間：締日（1〜27。28 以上は月末）で、その月に締める期間を返す。例：5日締めの 2026-11 → 10/6〜11/5
create or replace function close_period(p_month text, p_close int) returns table(pfrom date, pto date)
language sql immutable as $$
  with m as (select to_date(p_month||'-01','YYYY-MM-DD') d0)
  select case when coalesce(p_close,31)>=28 then d0 else ((d0 - interval '1 month')::date + least(p_close,27)) end,
         case when coalesce(p_close,31)>=28 then (d0 + interval '1 month' - interval '1 day')::date else d0 + (least(p_close,27)-1) end
  from m $$;
-- 完了報告を出す（出し直しは上書き）。承認済み・請求済みは出し直せない。出すと工程は「完了」
create or replace function submit_report(p_token text, p_proc text, p_done date, p_note text, p_extra int, p_extra_note text, p_photos jsonb)
returns boolean language plpgsql security definer as $$
declare v vendors; p procs;
begin
  select * into v from vendors where token=p_token and active; if not found then return false; end if;
  select * into p from procs where id=p_proc and who=v.name; if not found then return false; end if;
  if exists(select 1 from reports where proc_id=p_proc and (st='承認' or invoice_id<>'')) then return false; end if;
  insert into reports(org,proc_id,case_id,who,done_date,note,base,extra,extra_note,photos,st,reply)
  values(p.org,p.id,p.case_id,v.name,coalesce(p_done,(now() at time zone 'Asia/Tokyo')::date),coalesce(p_note,''),coalesce(p.amt,0),
         greatest(coalesce(p_extra,0),0),coalesce(p_extra_note,''),coalesce(p_photos,'[]'::jsonb),'報告済','')
  on conflict (proc_id) do update set done_date=excluded.done_date, note=excluded.note, base=excluded.base, extra=excluded.extra,
    extra_note=excluded.extra_note, photos=excluded.photos, st='報告済', reply='';
  update procs set prog='完了' where id=p.id;
  return true;
end $$;
-- 完了報告を取り消す（承認前だけ）。工程の「完了」も外す
create or replace function cancel_report(p_token text, p_proc text) returns boolean
language plpgsql security definer as $$
declare v vendors;
begin
  select * into v from vendors where token=p_token and active; if not found then return false; end if;
  if not exists(select 1 from procs where id=p_proc and who=v.name) then return false; end if;
  if exists(select 1 from reports where proc_id=p_proc and (st='承認' or invoice_id<>'')) then return false; end if;
  delete from reports where proc_id=p_proc;
  update procs set prog='' where id=p_proc;
  return true;
end $$;
-- 業者ページの「請求」：発注先の情報、完了報告（まだ請求書に載っていないもの）、請求書・支払明細書の一覧
create or replace function my_billing(p_token text) returns jsonb
language sql security definer stable as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id where r.who=v.name and r.invoice_id=''),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i where i.who=v.name))
  from vendors v where v.token=p_token and v.active $$;
-- 業者が請求書を発行する：締め期間内の「承認」済みで、まだ請求書に載っていない完了報告をまとめる。発行した ID を返す
create or replace function issue_invoice(p_token text, p_month text) returns text
language plpgsql security definer as $$
declare v vendors; pf date; pt date; its jsonb; sub int; tx int; nid text;
begin
  select * into v from vendors where token=p_token and active; if not found then raise exception 'link'; end if;
  select pfrom,pto into pf,pt from close_period(p_month,v.close_day);
  select coalesce(jsonb_agg(jsonb_build_object('report_id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
           'base',r.base,'extra',r.extra,'extra_note',r.extra_note) order by r.done_date),'[]'::jsonb), coalesce(sum(r.base+r.extra),0)
    into its, sub
    from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
    where r.who=v.name and r.st='承認' and r.invoice_id='' and r.done_date between pf and pt;
  if jsonb_array_length(its)=0 then raise exception 'empty'; end if;
  tx := case when coalesce(v.taxable,true) then round(sub*0.1) else 0 end;
  insert into invoices(org,who,kind,month,period_from,period_to,items,subtotal,tax,total,taxable,inv)
  values(v.org,v.name,'請求書',p_month,pf,pt,its,sub,tx,sub+tx,coalesce(v.taxable,true),coalesce(v.inv,'')) returning id into nid;
  update reports set invoice_id=nid where id in (select x->>'report_id' from jsonb_array_elements(its) x);
  return nid;
end $$;
-- 会社が出した支払明細書を、業者が「内容を確認した」にする
create or replace function confirm_statement(p_token text, p_id text) returns boolean
language sql security definer as $$
  update invoices i set st='確認済', confirmed_at=now() from vendors v
  where v.token=p_token and v.active and i.who=v.name and i.id=p_id and i.kind='支払明細書' and i.st='発行' returning true $$;
-- 写真の保存量（スタッフが台帳で見る）。無料枠は 1GB
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    execute $f$create or replace function photo_usage() returns jsonb language sql security definer stable set search_path = public as $b$
      select case when my_role() in ('hq','staff','viewer') then
        (select jsonb_build_object('bytes',coalesce(sum((metadata->>'size')::bigint),0),'files',count(*)) from storage.objects where bucket_id='reports')
      else '{}'::jsonb end $b$ $f$;
    execute 'revoke execute on function photo_usage() from public, anon';
    execute 'grant execute on function photo_usage() to authenticated';
  end if;
end $$;
-- 完了報告の写真：非公開の保存領域 reports。業者は自分のリンクの名前のフォルダにだけ置ける・見られる。スタッフは全部見られる
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    insert into storage.buckets(id,name,public) values ('reports','reports',false) on conflict (id) do nothing;
    if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='reports_vendor_insert') then
      execute $p$create policy reports_vendor_insert on storage.objects for insert to anon, authenticated
        with check (bucket_id='reports' and public.vendor_token_ok((storage.foldername(name))[1]))$p$; end if;
    -- 業者ページは保存領域を見ない・消さない（見る・外すは Edge Function case-photos を通す）。2026-12-16 に見る・消すの決まりは外した（下の段）
    if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='reports_staff_insert') then
      execute $p$create policy reports_staff_insert on storage.objects for insert to authenticated
        with check (bucket_id='reports' and (storage.foldername(name))[1]='staff' and public.my_role() in ('hq','staff'))$p$; end if;
    if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='reports_staff_delete') then
      execute $p$create policy reports_staff_delete on storage.objects for delete to authenticated
        using (bucket_id='reports' and public.my_role() in ('hq','staff'))$p$; end if;
    if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='reports_staff_select') then
      execute $p$create policy reports_staff_select on storage.objects for select to authenticated
        using (bucket_id='reports' and public.my_role() in ('hq','staff','viewer'))$p$; end if;
  end if;
end $$;
grant execute on function my_schedule(text,date,date), order_view(text), order_accept(text,text), proc_done(text,text,boolean), my_vendor(text) to anon, authenticated;

-- ---------- Realtime（他の人の変更を画面に流す） ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    execute 'alter publication supabase_realtime add table cases, procs, lines, orders, vendors, clients, prices';
  end if;
exception when others then null; end $$;
do $$ begin   -- 後から足した表（上の add がすでに済んでいると、まとめて足すと失敗するので別に）
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    execute 'alter publication supabase_realtime add table reports, invoices';
  end if;
exception when others then null; end $$;

-- ---------- 仕上げ：security definer 関数の search_path 固定、anon に不要な実行権を外す ----------
do $$ declare f text; begin
  foreach f in array array['next_no(text,text)','my_role()','my_org()','audit_row()','handle_new_user()','my_schedule(text,date,date)','order_view(text)','order_accept(text,text)','proc_done(text,text,boolean)','my_vendor(text)','my_orders(text)','reset_vendor_token(text)','my_jobs(text,date,date)','my_inspections(text,date,date)','my_asks(text)','answer_ask(text,text,boolean)','my_job_orders(text)','my_ask_items(text)','my_case_info(text,text)','close_period(text,int)','add_photos(text,text,text,text,jsonb)','my_photos(text,text)','del_my_photo(text,text)','case_photos(text)','staff_add_photos(text,text,text,jsonb)','staff_del_photo(text)','vendor_token_ok(text)','submit_report(text,text,date,text,int,text,jsonb)','cancel_report(text,text)','my_billing(text)','issue_invoice(text,text)','confirm_statement(text,text)'] loop
    execute format('alter function %s set search_path = public', f);
  end loop; end $$;
revoke execute on function next_no(text,text) from anon;

-- ---------- 関数の実行権（Supabase は PUBLIC に既定で execute を与えるため明示的に外す） ----------
alter function touch_updated_at() set search_path = public;
revoke execute on function audit_row() from public, anon, authenticated;
revoke execute on function handle_new_user() from public, anon, authenticated;
revoke execute on function touch_updated_at() from public, anon, authenticated;
-- my_role() / my_org() は RLS のポリシーが呼ぶ。ログインしていない（anon）リクエストでも表に触るとポリシーが評価されるので、
-- anon にも実行権が要る（無いと「permission denied for function my_org」になる。ログイン切れの時に起きた）。
-- 返すのは 'none' と '' だけなので、anon が呼べても行は見えない。本番は 2026-11-18 の migration grant_my_org_role_to_anon で適用済み。
revoke execute on function my_role() from public;
revoke execute on function my_org() from public;
grant execute on function my_role(), my_org() to anon, authenticated;
revoke execute on function next_no(text,text) from public, anon;
grant execute on function next_no(text,text) to authenticated;
revoke execute on function my_schedule(text,date,date), order_view(text), order_accept(text,text), proc_done(text,text,boolean), my_vendor(text) from public;
grant execute on function my_schedule(text,date,date), order_view(text), order_accept(text,text), proc_done(text,text,boolean), my_vendor(text) to anon, authenticated;
revoke execute on function my_orders(text) from public;
grant execute on function my_orders(text) to anon, authenticated;
revoke execute on function add_photos(text,text,text,text,jsonb), my_photos(text,text), del_my_photo(text,text), case_photos(text) from public;
grant execute on function add_photos(text,text,text,text,jsonb), my_photos(text,text), del_my_photo(text,text) to anon, authenticated;
revoke execute on function case_photos(text) from anon;   -- Supabase は新しい関数を anon にも既定で許すので、スタッフ専用は明示的に外す
grant execute on function case_photos(text) to authenticated;
revoke execute on function staff_add_photos(text,text,text,jsonb), staff_del_photo(text) from public, anon;
grant execute on function staff_add_photos(text,text,text,jsonb), staff_del_photo(text) to authenticated;
revoke execute on function my_inspections(text,date,date) from public;
grant execute on function my_inspections(text,date,date) to anon, authenticated;
revoke execute on function my_jobs(text,date,date) from public;
grant execute on function my_jobs(text,date,date) to anon, authenticated;
revoke execute on function vendor_token_ok(text), submit_report(text,text,date,text,int,text,jsonb), cancel_report(text,text), my_billing(text), issue_invoice(text,text), confirm_statement(text,text) from public;
grant execute on function vendor_token_ok(text), submit_report(text,text,date,text,int,text,jsonb), cancel_report(text,text), my_billing(text), issue_invoice(text,text), confirm_statement(text,text) to anon, authenticated;
revoke execute on function reset_vendor_token(text) from public, anon;
grant execute on function reset_vendor_token(text) to authenticated;
drop policy if exists none_counters on counters; create policy none_counters on counters for select using (my_role()='hq');

-- ---------- ログイン前の役割プリセット（初回ログイン時に handle_new_user が参照） ----------
create table if not exists role_presets (
  email text primary key,
  name text default '',
  org text not null default 'hq' references orgs(id),
  role text not null default 'staff'
);
alter table role_presets enable row level security;
drop policy if exists sel_role_presets on role_presets; create policy sel_role_presets on role_presets for select using (my_role()='hq');
drop policy if exists all_role_presets on role_presets; create policy all_role_presets on role_presets for all using (my_role()='hq') with check (my_role()='hq');
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare p role_presets%rowtype;
begin
  select * into p from role_presets where lower(email)=lower(new.email);
  if not found then return new; end if;   -- 登録（role_presets）の無いメールアドレスは利用者にしない。profile が無ければ my_role()='none'・my_org()='' で何も見えない
  insert into profiles(id,email,name,org,role)
    values (new.id, new.email, coalesce(nullif(p.name,''), split_part(new.email,'@',1)), p.org, p.role)
  on conflict (id) do nothing;
  return new;
end $$;
-- 初回ログインの後で登録された人：ログイン時に台帳が呼ぶ。登録があれば profile を作る。無ければ何もしない
create or replace function ensure_profile() returns text language plpgsql security definer set search_path = public as $$
declare p role_presets%rowtype; em text := lower(coalesce(auth.jwt()->>'email',''));
begin
  if auth.uid() is null or em='' then return 'none'; end if;
  if exists (select 1 from profiles where id=auth.uid()) then return (select role from profiles where id=auth.uid()); end if;
  select * into p from role_presets where lower(email)=em;
  if not found then return 'none'; end if;
  insert into profiles(id,email,name,org,role) values (auth.uid(), em, coalesce(nullif(p.name,''), split_part(em,'@',1)), p.org, p.role) on conflict (id) do nothing;
  return p.role;
end $$;
revoke execute on function ensure_profile() from public, anon;
grant execute on function ensure_profile() to authenticated;
revoke execute on function handle_new_user() from public, anon, authenticated;

revoke execute on function my_asks(text), answer_ask(text,text,boolean) from public;
grant execute on function my_asks(text), answer_ask(text,text,boolean) to anon, authenticated;
revoke execute on function my_job_orders(text) from public;
grant execute on function my_job_orders(text) to anon, authenticated;
revoke execute on function my_ask_items(text) from public;
grant execute on function my_ask_items(text) to anon, authenticated;
revoke execute on function my_case_info(text,text) from public;
grant execute on function my_case_info(text,text) to anon, authenticated;

-- ====================================================================
-- 2026-11-26 業者・顧客を「番号」でつなぐ土台（第1・第2段階）。追加のみ。今ある列・データは変えない
--  ・名前の列（who／client）はそのまま残し、横に番号の列（vendor_id／client_id）を足す
--  ・保存のたびに、データベースが名前から番号を埋める（古い画面のままの人が保存しても番号が入る）
--  ・マスタで名前を変えたら、番号でつながっている行の名前もデータベースが一緒に変える
--    （完了報告・業者の請求書・写真・支払済み・入金の記録が、古い名前のまま取り残されない）
--  いまは名前が正。お金の集計を番号で読むように切り替えるのは次の段階

-- ---------- 1) 番号の列 ----------
alter table procs    add column if not exists vendor_id text;
alter table lines    add column if not exists vendor_id text;
alter table orders   add column if not exists vendor_id text;
alter table reports  add column if not exists vendor_id text;
alter table invoices add column if not exists vendor_id text;
alter table photos   add column if not exists vendor_id text;
alter table prices   add column if not exists vendor_id text;
alter table payments add column if not exists vendor_id text;
alter table days_off add column if not exists vendor_id text;
alter table cases    add column if not exists client_id text;
alter table prices   add column if not exists client_id text;
alter table receipts add column if not exists client_id text;
alter table inbox    add column if not exists client_id text;
-- 2026-12-04：依頼元から発注メールだけ届いた行（発注書はまだ）。人が先方の画面で発注書を保存して台帳に落とす
alter table inbox    add column if not exists mail_only boolean not null default false;
create index if not exists procs_vendor_id_idx   on procs(vendor_id);
create index if not exists orders_vendor_id_idx  on orders(vendor_id);
create index if not exists reports_vendor_id_idx on reports(vendor_id);
create index if not exists cases_client_id_idx   on cases(client_id);

-- ---------- 2) 保存のたびに、名前から番号を埋める ----------
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.who,'')='' then new.vendor_id := null;
  else new.vendor_id := (select v.id from vendors v where v.name=new.who and v.org=new.org limit 1); end if;
  return new;
end $$;
create or replace function link_client_id() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.client,'')='' then new.client_id := null;
  else new.client_id := (select c.id from clients c where c.name=new.client and c.org=new.org limit 1); end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('drop trigger if exists link_vendor_%1$s on %1$s; create trigger link_vendor_%1$s before insert or update on %1$s for each row execute function link_vendor_id();', t);
  end loop;
  foreach t in array array['cases','prices','receipts','inbox'] loop
    execute format('drop trigger if exists link_client_%1$s on %1$s; create trigger link_client_%1$s before insert or update on %1$s for each row execute function link_client_id();', t);
  end loop; end $$;

-- ---------- 3) マスタの名前が変わったら、つながっている行を一緒に直す ----------
-- 先に「番号でつながっている行」の名前を新しい名前にそろえ、次に「新しい名前の行」に番号を入れる
-- （台帳は名前を変えるとき、工程などを先に新しい名前で保存し、そのあとマスタを保存する。その順でも番号が抜けないように）
create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if tg_op='UPDATE' and new.name is distinct from old.name then
    foreach t in array array['procs','lines','orders','reports','invoices','photos','prices'] loop
      execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
    end loop;
    foreach t in array array['payments','days_off'] loop   -- 名前が主キーに入っている表：同じ月の行が既にあれば、そのままにする
      begin execute format('update %I set who=$1 where vendor_id=$2 and who is distinct from $1', t) using new.name, new.id;
      exception when unique_violation then null; end;
    end loop;
  end if;
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('update %I set vendor_id=$2 where who=$1 and org=$3 and vendor_id is distinct from $2', t) using new.name, new.id, new.org;
  end loop;
  return null;
end $$;
create or replace function client_renamed() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if tg_op='UPDATE' and new.name is distinct from old.name then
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
drop trigger if exists vendor_renamed on vendors;
create trigger vendor_renamed after insert or update of name on vendors for each row execute function vendor_renamed();
drop trigger if exists client_renamed on clients;
create trigger client_renamed after insert or update of name on clients for each row execute function client_renamed();
revoke execute on function link_vendor_id(), link_client_id(), vendor_renamed(), client_renamed() from public, anon, authenticated;

-- ---------- 4) 今あるデータに番号を入れる ----------
-- 番号を入れるだけの書き換えなので、変更履歴（audit）には残さない
alter table cases disable trigger audit_cases; alter table procs disable trigger audit_procs;
alter table lines disable trigger audit_lines; alter table orders disable trigger audit_orders;
do $$ declare t text; begin
  foreach t in array array['procs','lines','orders','reports','invoices','photos','prices','payments','days_off'] loop
    execute format('update %1$s x set vendor_id=v.id from vendors v where v.name=x.who and v.org=x.org and x.vendor_id is distinct from v.id', t);
  end loop;
  foreach t in array array['cases','prices','receipts','inbox'] loop
    execute format('update %1$s x set client_id=c.id from clients c where c.name=x.client and c.org=x.org and x.client_id is distinct from c.id', t);
  end loop; end $$;
alter table cases enable trigger audit_cases; alter table procs enable trigger audit_procs;
alter table lines enable trigger audit_lines; alter table orders enable trigger audit_orders;

-- ====================================================================
-- 2026-11-26 試験運用の前の直し：発注書の鍵情報・下書きの発注書・承諾の取り消し（関数の置き換えとトリガの追加のみ）
-- 1) 発注書ページ（鍵情報は日付で絞らない：同日の 20261126c で戻した）
create or replace function order_view(p_token text)
returns table(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamptz,
              prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
language sql security definer stable set search_path = public as $$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, c.client,
    (select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'price',l.price,'memo',l.memo) order by l.no) from lines l where l.order_id=o.id),
    c.plan,
    (select jsonb_agg(jsonb_build_object('kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'prog',p.prog,
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    coalesce(c.key_info,''),   -- 鍵情報は日付で絞らない（2026-11-26 北村さんの指示）
    coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;
-- 2) 業者ページ：下書きの発注書のリンクは渡さない（送る前の発注書を、業者ページから開けないように）
create or replace function my_job_orders(p_token text)
returns table(proc_id text, order_no text, order_token text, order_st text)
language sql security definer stable set search_path = public as $$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.who=v.name join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.who=v.name $$;
-- 3) 発注の状態が 下書き・送付済 に戻ったら、承諾の記録を消す（承諾後に中身を変えたとき、台帳が 送付済 に戻す）
create or replace function order_unaccept() returns trigger language plpgsql set search_path = public as $$
begin
  if new.st in ('下書き','送付済') and old.st not in ('下書き','送付済') then new.accepted_at := null; new.accepted_by := ''; end if;
  return new;
end $$;
drop trigger if exists order_unaccept on orders;
create trigger order_unaccept before update on orders for each row execute function order_unaccept();
revoke execute on function order_unaccept() from public, anon, authenticated;

-- ====================================================================
-- 2026-11-26 協力業者のメニュー：連絡先の欄と、業者ページの招待・利用の記録（追加のみ）
alter table vendors add column if not exists contact text default '';        -- 担当者
alter table vendors add column if not exists addr text default '';           -- 住所
alter table vendors add column if not exists invited_at timestamptz;         -- 業者ページの案内を送った日時（台帳が入れる）
alter table vendors add column if not exists seen_at timestamptz;            -- 業者が業者ページを最後に開いた日時（DB が入れる）
alter table vendors add column if not exists first_seen_at timestamptz;      -- 最初に開いた日時
-- 業者ページを開いたときに呼ぶ。1時間に1回だけ書く（開くたびに書くと、台帳の画面が何度も描き直される）
create or replace function vendor_seen(p_token text) returns boolean language sql security definer set search_path = public as $$
  update vendors set first_seen_at=coalesce(first_seen_at,now()), seen_at=now()
   where token=p_token and active and (seen_at is null or seen_at<now()-interval '1 hour') returning true $$;
revoke execute on function vendor_seen(text) from public;
grant execute on function vendor_seen(text) to anon, authenticated;

-- ====================================================================
-- 2026-11-26 振込先は、経理の担当と管理者だけが見られる（北村さんの指示）
--  ・人ごとに「経理の印」（profiles.fin）。初回ログイン前の人は role_presets.fin
--  ・振込先は別の表 vendor_bank に置き、印のある人だけが読み書きできる（印が無ければ DB が1行も返さない）
--  ・今 vendors.bank に入っている振込先は vendor_bank に写し、vendors.bank は空にする（置き場所が変わるだけ。消さない）
alter table profiles     add column if not exists fin boolean not null default false;
alter table role_presets add column if not exists fin boolean not null default false;
create or replace function my_fin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select fin from profiles where id = auth.uid()), false) $$;
revoke execute on function my_fin() from public;
grant execute on function my_fin() to anon, authenticated;

create table if not exists vendor_bank (
  vendor_id text primary key references vendors(id) on delete cascade,
  org text not null default 'hq' references orgs(id),
  bank text not null default '',
  updated_at timestamptz default now()
);
alter table vendor_bank enable row level security;
drop policy if exists sel_vendor_bank on vendor_bank; create policy sel_vendor_bank on vendor_bank for select using (my_fin() and (my_role()='hq' or org=my_org()));
drop policy if exists ins_vendor_bank on vendor_bank; create policy ins_vendor_bank on vendor_bank for insert with check (my_fin() and (my_role()='hq' or (my_role()='staff' and org=my_org())));
drop policy if exists upd_vendor_bank on vendor_bank; create policy upd_vendor_bank on vendor_bank for update using (my_fin() and (my_role()='hq' or (my_role()='staff' and org=my_org())));
drop policy if exists del_vendor_bank on vendor_bank; create policy del_vendor_bank on vendor_bank for delete using (my_fin() and (my_role()='hq' or (my_role()='staff' and org=my_org())));
revoke all on vendor_bank from anon;
grant select, insert, update, delete on vendor_bank to authenticated;
drop trigger if exists touch_vendor_bank on vendor_bank;
create trigger touch_vendor_bank before update on vendor_bank for each row execute function touch_updated_at();

-- 今ある振込先を写す
insert into vendor_bank(vendor_id, org, bank) select id, org, bank from vendors where coalesce(bank,'')<>''
  on conflict (vendor_id) do update set bank=excluded.bank;
-- vendors.bank はいつも空にする（古い画面を開いたままの人が保存しても、振込先が vendors に戻らない）
create or replace function vendors_no_bank() returns trigger language plpgsql set search_path = public as $$
begin new.bank := ''; return new; end $$;
drop trigger if exists vendors_no_bank on vendors;
create trigger vendors_no_bank before insert or update on vendors for each row execute function vendors_no_bank();
revoke execute on function vendors_no_bank() from public, anon, authenticated;
update vendors set bank='' where coalesce(bank,'')<>'';

-- 初回ログインのとき、登録（role_presets）の印も写す
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare p role_presets%rowtype;
begin
  select * into p from role_presets where lower(email)=lower(new.email);
  if not found then return new; end if;
  insert into profiles(id,email,name,org,role,fin)
    values (new.id, new.email, coalesce(nullif(p.name,''), split_part(new.email,'@',1)), p.org, p.role, coalesce(p.fin,false))
  on conflict (id) do nothing;
  return new;
end $$;
create or replace function ensure_profile() returns text language plpgsql security definer set search_path = public as $$
declare p role_presets%rowtype; em text := lower(coalesce(auth.jwt()->>'email',''));
begin
  if auth.uid() is null or em='' then return 'none'; end if;
  if exists (select 1 from profiles where id=auth.uid()) then return (select role from profiles where id=auth.uid()); end if;
  select * into p from role_presets where lower(email)=em;
  if not found then return 'none'; end if;
  insert into profiles(id,email,name,org,role,fin) values (auth.uid(), em, coalesce(nullif(p.name,''), split_part(em,'@',1)), p.org, p.role, coalesce(p.fin,false)) on conflict (id) do nothing;
  return p.role;
end $$;

-- ====================================================================
-- 2026-11-27 顧客への請求書（台帳で作る）。作った時点の中身を写して固定する。番号は月ごとの連番（next_no の 'bill-YYYY-MM'）
create table if not exists bills (
  id text primary key default ('B'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  no text not null default '',       -- 請求書番号 R-2611-001
  client text not null,              -- 顧客の名前（作った時点）
  client_id text default '',
  month text default '',             -- 締め月 '2026-11'
  period_from date,
  period_to date,
  items jsonb default '[]',          -- 載せた案件の写し（case_id・完工日・物件・区分・税抜金額）
  subtotal int default 0,            -- 税抜
  tax int default 0,                 -- 請求書の合計に対して1回だけ計算
  total int default 0,
  issued_date date,
  due_date date,                     -- 入金予定日
  st text default '請求済',           -- 請求済／入金済／取消
  paid_date date,
  paid_amt int default 0,
  memo text default '',
  updated_at timestamptz default now()
);
create index if not exists bills_month on bills(org, month);
alter table bills enable row level security;
drop policy if exists sel_bills on bills; create policy sel_bills on bills for select using (my_role()='hq' or org=my_org());
drop policy if exists ins_bills on bills; create policy ins_bills on bills for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists upd_bills on bills; create policy upd_bills on bills for update using (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists del_bills on bills; create policy del_bills on bills for delete using (my_role()='hq' or (my_role()='staff' and org=my_org()));
revoke all on bills from anon;
grant select, insert, update, delete on bills to authenticated;
drop trigger if exists touch_bills on bills;
create trigger touch_bills before update on bills for each row execute function touch_updated_at();
drop trigger if exists audit_bills on bills;
create trigger audit_bills after insert or update or delete on bills for each row execute function audit_row();
do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='bills') then
    execute 'alter publication supabase_realtime add table bills';
  end if; end $$;

-- 2026-11-27 協力業者の支払日（業者ごと）：締めの月から pay_m か月後の pay_d 日（31＝月末）。空なら今までどおりサイトから決める
alter table vendors add column if not exists pay_m int;
alter table vendors add column if not exists pay_d int;

-- 2026-11-27 設定の「利用者」：管理者が、台帳を使える人・役割・振込先を見られる印を画面から変えられる
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid()) x from profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false) from role_presets r
        where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
create or replace function staff_user_save(p_email text, p_name text, p_role text, p_fin boolean) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email,''))); v_fin boolean := coalesce(p_fin,false) and p_role<>'none';
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  if em='' or position('@' in em)=0 then raise exception 'メールアドレスを入れてください'; end if;
  if p_role not in ('hq','staff','viewer','none') then raise exception '役割が正しくない'; end if;
  if exists (select 1 from profiles where id=auth.uid() and lower(email)=em) and p_role<>'hq' then raise exception '自分の役割は下げられない'; end if;
  update profiles set name=coalesce(nullif(trim(coalesce(p_name,'')),''),name), role=p_role, fin=v_fin where lower(email)=em;
  update role_presets set name=trim(coalesce(p_name,'')), role=p_role, fin=v_fin where lower(email)=em;
  if not found then insert into role_presets(email,name,org,role,fin) values (em,trim(coalesce(p_name,'')),my_org(),p_role,v_fin); end if;
  return 'ok';
end $$;
revoke execute on function staff_users() from public, anon;
revoke execute on function staff_user_save(text,text,text,boolean) from public, anon;
grant execute on function staff_users() to authenticated;
grant execute on function staff_user_save(text,text,text,boolean) to authenticated;

-- 2026-11-27 顧客のページ：担当者・電話・住所、入金日（締めの月から pay_m か月後の pay_d 日。空ならサイトの日数）、発注書の備考テンプレート
alter table clients add column if not exists contact text default '';
alter table clients add column if not exists phone text default '';
alter table clients add column if not exists addr text default '';
alter table clients add column if not exists pay_m int;
alter table clients add column if not exists pay_d int;
alter table clients add column if not exists tpls jsonb default '[]';   -- [{id,title,body,always}]
alter table clients add column if not exists read_rule jsonb;   -- 発注書の読み方：{cols:{見出しの文字:種類},note:指示メモ,at}。足すだけ

-- 2026-11-27 発注を業者に知らせる（携帯の通知・メール）
--  ・vendor_push：業者ページで「通知を受け取る」を押した端末。書き込みは業者のリンク（vendors.token）で確かめる関数だけ
--  ・notify_log：知らせた記録（送るのは Edge Function notify-order。鍵は Supabase 側の環境変数だけ）
create table if not exists vendor_push (
  id bigserial primary key,
  org text not null default 'hq' references orgs(id),
  vendor_id text not null references vendors(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null default '',
  auth text not null default '',
  ua text default '',
  created_at timestamptz default now()
);
create index if not exists vendor_push_vendor on vendor_push(vendor_id);
alter table vendor_push enable row level security;
drop policy if exists sel_vendor_push on vendor_push; create policy sel_vendor_push on vendor_push for select using (my_role()='hq' or org=my_org());
revoke all on vendor_push from anon, authenticated;
grant select (id, org, vendor_id, created_at) on vendor_push to authenticated;   -- 台帳は台数だけ見る（端末の宛先や鍵は見せない）

create or replace function push_subscribe(p_token text, p_endpoint text, p_p256dh text, p_auth text, p_ua text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v vendors%rowtype;
begin
  select * into v from vendors where token = p_token and active limit 1;
  if not found or coalesce(p_endpoint,'') !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh,'')='' or coalesce(p_auth,'')='' then return false; end if;
  insert into vendor_push(org, vendor_id, endpoint, p256dh, auth, ua) values (v.org, v.id, p_endpoint, p_p256dh, p_auth, left(coalesce(p_ua,''),200))
    on conflict (endpoint) do update set vendor_id=excluded.vendor_id, org=excluded.org, p256dh=excluded.p256dh, auth=excluded.auth, ua=excluded.ua;
  -- 1業者 10台まで（古い端末から外す）
  delete from vendor_push where vendor_id=v.id and id not in (select id from vendor_push where vendor_id=v.id order by created_at desc, id desc limit 10);
  return true;
end $$;
create or replace function push_unsubscribe(p_token text, p_endpoint text) returns boolean
language sql security definer set search_path = public as $$
  delete from vendor_push p using vendors v where v.token = p_token and p.vendor_id = v.id and p.endpoint = p_endpoint returning true $$;
revoke execute on function push_subscribe(text,text,text,text,text) from public;
revoke execute on function push_unsubscribe(text,text) from public;
grant execute on function push_subscribe(text,text,text,text,text) to anon, authenticated;
grant execute on function push_unsubscribe(text,text) to anon, authenticated;

create table if not exists notify_log (
  id bigserial primary key,
  org text not null default 'hq' references orgs(id),
  order_id text default '',
  vendor_id text default '',
  kind text not null,               -- push／mail
  ok boolean not null default false,
  detail text default '',
  at timestamptz default now()
);
create index if not exists notify_log_order on notify_log(order_id);
alter table notify_log enable row level security;
drop policy if exists sel_notify_log on notify_log; create policy sel_notify_log on notify_log for select using (my_role()='hq' or org=my_org());
revoke all on notify_log from anon, authenticated;
grant select on notify_log to authenticated;

-- 通知を送るための鍵の置き場（Edge Function が service_role で読む。画面・ログインした人・ログイン無しの人からは読めない）
create table if not exists app_secrets (name text primary key, value text not null default '', updated_at timestamptz default now());
alter table app_secrets enable row level security;   -- 方針（policy）を1つも置かない＝service_role 以外は読み書きできない
revoke all on app_secrets from anon, authenticated;

-- 2026-11-27 業者ページの請求：出した請求書に支払予定日を出すため、my_billing が業者の支払日の決まり（site・pay_m・pay_d）も返す
create or replace function my_billing(p_token text) returns jsonb
language sql security definer stable as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id where r.who=v.name and r.invoice_id=''),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i where i.who=v.name))
  from vendors v where v.token=p_token and v.active $$;

-- 2026-11-27 打診：知らせた記録に工程の id、業者ページの打診の内容から「名前も場所も空の明細」を外す
alter table notify_log add column if not exists proc_id text default '';
create or replace function my_ask_items(p_token text)
returns table(proc_id text, items jsonb)
language sql security definer stable as $$
  select p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit)) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=p.case_id and not l.cut and l.qty>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>''
        and l.kind = case when p.kind in ('AW検査','検査') then '自社施工' else p.kind end)
  from procs p join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中' $$;

-- 2026-11-29 「専属」の括りを無くし、「予定を管理する」の印に置き換える。追加のみ（区分 type の列・中身はそのまま残す）
--  sched＝true の人は、手配ボードにいつも出る・休みを入れられる。いま区分が「専属」の人には、最初から印を付ける
alter table vendors add column if not exists sched boolean default false;
update vendors set sched=true where type='専属' and sched is distinct from true;

-- 2026-11-29 追加の発注書：同じ案件に、依頼元から2枚目・3枚目の発注書が届いたとき、その案件にくっつける。追加のみ
--  recv＝最初の発注書（受注額を決める）。recv_add＝追加の発注書の番号（, 区切り）。金額は add_amt（追加受注）に足す
alter table cases add column if not exists recv_add text default '';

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

-- 2026-12-02 案件を立てる側：依頼元の一覧表・立会依頼から案件を立てるときに入れる項目。追加のみ
--  prop_code＝依頼元の物件コード（日本財託の「コード」。あとから届く発注書と、このコードでくっつける）
--  cancel_date＝解約日／out_date＝退去日（解約日と違うことがある）／meet_date・meet_time＝立会日・時刻
--  meet_kind＝立会の種類（室内確認＝無人で現地調査／立会委託＝退去者と同席して立会）
alter table cases add column if not exists prop_code text default '';
alter table cases add column if not exists cancel_date date;
alter table cases add column if not exists out_date date;
alter table cases add column if not exists meet_date date;
alter table cases add column if not exists meet_time text default '';
alter table cases add column if not exists meet_kind text default '';
create index if not exists cases_prop_code_idx on cases(prop_code) where prop_code<>'';

-- 2026-12-02 検査（AW検査）の発注書：金額は載せず、その現場の全体の工事（全部の明細）が分かるようにする（北村さんの指示）
--  order_view：発注の区分が「検査」の役目のときは、その案件の全部の明細を、単価なし（np=true）・区分つきで返す。ほかの発注は今までどおり
create or replace function order_view(p_token text)
returns table(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamptz,
              prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
language sql security definer stable set search_path = public as $$
  select o.no, o.who, o.kind, o.start_date, o.end_date, o.due, o.naiyo, o.memo, o.st, o.accepted_at, c.prop, c.addr, c.client,
    case when public.kind_role(o.org,o.kind)='insp' then
      (select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',l.qty,'unit',l.unit,'memo',l.memo,'kind',l.kind,'np',true) order by l.no, l.id)
         from lines l where l.case_id=o.case_id and not l.cut and coalesce(l.qty,0)>0 and btrim(coalesce(l.name,'')||coalesce(l.spec,''))<>'')
    else
      (select jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'price',l.price,'memo',l.memo) order by l.no) from lines l where l.order_id=o.id)
    end,
    c.plan,
    (select jsonb_agg(jsonb_build_object('kind',p.kind,'start_date',p.start_date,'end_date',p.end_date,'prog',p.prog,
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    coalesce(c.key_info,''),
    coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;

-- 2026-12-02b 検査の発注書：社内の検査＝金額なし／検査を外注するとき＝金額の明細つき（北村さんの指示）
--  order_view：検査の発注は、その発注に付いた明細（金額あり）に続けて、その現場のほかの明細を、単価なし（np=true）・区分と業者の名前つきで返す。
--  工程にも業者の名前を付ける（検査の人は、誰がどの工事をしたかを見て回るため）。ほかの発注書には、今までどおり他社の名前は出さない
create or replace function order_view(p_token text)
returns table(order_no text, who text, kind text, start_date date, end_date date, due date, naiyo text, memo text, st text, accepted_at timestamptz,
              prop text, addr text, client text, lines jsonb, plan date, procs jsonb, key_info text, taxable boolean)
language sql security definer stable set search_path = public as $$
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
        'who',case when public.kind_role(o.org,o.kind)='insp' then nullif(p.who,'') end,   -- ほかの業者の名前は、検査の発注書にだけ載せる（北村さんの指示）
        'mine',(p.order_id=o.id or p.id=o.proc_id),
        'naiyo',(select o2.naiyo from orders o2 where o2.id=p.order_id and p.order_id<>''),
        'items',(select jsonb_agg(trim(coalesce(l.spec,'')||' '||l.name) order by l.no, l.id) from lines l
                 where l.case_id=p.case_id and l.kind=p.kind and p.kind<>'' and not l.cut and l.qty>0)
      ) order by p.start_date nulls last, p.id) from procs p where p.case_id=o.case_id),
    coalesce(c.key_info,''),
    coalesce(o.taxable,true)
  from orders o join cases c on c.id=o.case_id where o.token=p_token
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;

-- 単価表：販売単価（顧客へ）の列。price は下代（業者への発注単価）
alter table prices add column if not exists sell int default 0;

-- 明細：実行予算の単価（見積のときに決めた原価）。空なら price と同じ。price は実際原価（業者への発注単価）
alter table lines add column if not exists budget int;

-- ---------- 案件のファイル（見積書・依頼元の発注書・図面・資料）。1案件に何個でも ----------
-- 置き場は保存領域 reports の staff/<案件>/files/。読み書きは下の関数からだけ（表を直接は触らせない）。
-- フォルダ（kind）ごとに、業者に見えるかどうかが決まる：図面・現場資料＝見える。見積書・依頼元の発注書・その他＝社内だけ。
-- share はその写し。フォルダは設定で足す・消す・名前を変えられる（下の file_folder_share が、見えるかどうかを決める）。
create table if not exists case_files (
  id text primary key default ('CF'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  kind text not null default 'その他',
  name text not null default '',
  path text not null unique,
  size bigint default 0,
  mime text default '',
  share boolean not null default false,
  who text default '',
  created_at timestamptz default now()
);
create index if not exists case_files_case on case_files(case_id);
alter table case_files enable row level security;
-- ---------- フォルダ（ファイル）と写真の区分を、設定で足す・消す・名前を変える ----------
-- settings の file_folders＝[{n,share}]（share＝業者・職人に見えるフォルダ）、photo_cats＝[{n,ph,k}]（ph＝施工前・施工後を分ける、k＝台帳が中で使う役目）
-- そのフォルダが、業者・職人に見えるか。設定が無ければ 図面・現場資料 だけ
create or replace function file_folder_share(p_org text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select case when exists(select 1 from settings s where s.org=p_org and s.key='file_folders' and jsonb_typeof(s.value)='array')
    then coalesce((select bool_or(coalesce((x->>'share')::boolean,false)) from settings s, jsonb_array_elements(s.value) x where s.org=p_org and s.key='file_folders' and x->>'n'=p_kind),false)
    else p_kind in ('図面','現場資料') end $$;
-- スタッフ：案件のファイルの一覧
create or replace function case_files(p_case text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share,'who',f.who,'created_at',f.created_at) order by f.created_at),'[]'::jsonb)
  from case_files f where f.case_id=p_case and my_role() in ('hq','staff','viewer') and (my_role()='hq' or f.org=my_org()) $$;
-- スタッフ：ファイルを足す（本体は先に保存領域に置く）。足した行の id を返す
create or replace function staff_add_file(p_case text, p_kind text, p_name text, p_path text, p_size bigint, p_share boolean, p_mime text) returns text
language plpgsql security definer set search_path=public as $$
declare c cases; w text; k text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into c from cases where id=p_case; if not found then return null; end if;
  if my_role()<>'hq' and c.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/'||p_case||'/files/%' then return null; end if;
  k := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from profiles where id=auth.uid();
  insert into case_files(org,case_id,kind,name,path,size,mime,share,who)
  values(c.org,c.id,k,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),
         file_folder_share(c.org,k),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダ（種類）で決まる
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
-- スタッフ：種類・名前・業者に見せるか を直す
create or replace function staff_set_file(p_id text, p_kind text, p_name text, p_share boolean) returns boolean
language plpgsql security definer set search_path=public as $$
declare k text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update case_files f set kind=k, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200),
         share=file_folder_share(f.org,k)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
-- スタッフ：ファイルを外す。外したファイルの場所を返す（本体は画面から保存領域で消す）
create or replace function staff_del_file(p_id text) returns text
language sql security definer set search_path=public as $$
  delete from case_files f where f.id=p_id and my_role() in ('hq','staff') and (my_role()='hq' or f.org=my_org()) returning f.path $$;
-- 業者ページ：その工程の案件の、「業者に見せる」ファイルの一覧。場所（path）は返さない（本体は Edge Function case-photos を通して渡す）
create or replace function my_case_files(p_token text, p_proc text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join procs p on p.who=v.name and p.id=p_proc join case_files f on f.case_id=p.case_id and f.share
  where v.token=p_token and v.active $$;
revoke execute on function case_files(text), staff_add_file(text,text,text,text,bigint,boolean,text), staff_set_file(text,text,text,boolean), staff_del_file(text) from public, anon;
grant execute on function case_files(text), staff_add_file(text,text,text,text,bigint,boolean,text), staff_set_file(text,text,text,boolean), staff_del_file(text) to authenticated;
revoke execute on function my_case_files(text,text) from public;
grant execute on function my_case_files(text,text) to anon, authenticated;

-- 管理者：フォルダの一覧を保存する。名前を変えたフォルダのファイルも一緒に変え、見えるかどうかを付け直す
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  update case_files f set kind=p_renames->>f.kind where f.org=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update case_files f set share=file_folder_share(f.org,f.kind) where f.org=o and f.share is distinct from file_folder_share(f.org,f.kind);
  get diagnostics n = row_count; return n;
end $$;
-- 管理者：写真の区分の一覧を保存する。名前を変えた区分の写真も一緒に変える
create or replace function staff_save_photo_cats(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'photo_cats',p_list) on conflict (org,key) do update set value=excluded.value;
  update photos f set cat=p_renames->>f.cat where f.org=o and jsonb_typeof(p_renames)='object' and p_renames ? f.cat;
  get diagnostics n = row_count; return n;
end $$;
-- 業者ページ：写真の区分の一覧（設定が無ければ null → 画面の既定）
create or replace function my_photo_cats(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select (select s.value from settings s where s.org=v.org and s.key='photo_cats' and jsonb_typeof(s.value)='array') from vendors v where v.token=p_token and v.active $$;
revoke execute on function file_folder_share(text,text), staff_save_folders(jsonb,jsonb), staff_save_photo_cats(jsonb,jsonb) from public, anon;
grant execute on function file_folder_share(text,text), staff_save_folders(jsonb,jsonb), staff_save_photo_cats(jsonb,jsonb) to authenticated;
revoke execute on function my_photo_cats(text) from public;
grant execute on function my_photo_cats(text) to anon, authenticated;

-- 案件：営業担当（室内確認・立会を行った人）と、施工管理（業者手配を行った人）。名前で持つ（選べる名前は、利用者の名前＝staff_names）
alter table cases add column if not exists sales_rep text default '';
alter table cases add column if not exists site_mgr text default '';
-- 発注書ページ：この現場の担当（営業担当・施工管理）の名前。order_view の返す形は変えずに、別の関数で足す
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,'')) from orders o join cases c on c.id=o.case_id where o.token=p_token $$;
revoke execute on function order_staff(text) from public;
grant execute on function order_staff(text) to anon, authenticated;
-- 営業担当・施工管理に選べる名前＝利用者の名前（停止の人は除く）。まだログインしていない登録済みの人も入れる
create or replace function staff_names() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role() not in ('hq','staff','viewer') then '[]'::jsonb else coalesce((select jsonb_agg(n order by n) from (
      select distinct trim(x.name) n from (
        select p.name, p.org, p.role from profiles p
        union all select r.name, r.org, r.role from role_presets r where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) x
      where trim(coalesce(x.name,''))<>'' and x.role in ('hq','staff','viewer') and (my_role()='hq' or x.org=my_org())) q),'[]'::jsonb) end $$;
revoke execute on function staff_names() from public, anon;
grant execute on function staff_names() to authenticated;
-- 案件：事故・苦情の記録（[{d,k,t,by}]）。月次の「担当ごと」で件数を数える
alter table cases add column if not exists troubles jsonb default '[]'::jsonb;
-- 完工にするときの確認（項目ごとにチェックした日・申し送りのメモ）。項目の一覧は settings の done_checks（2026-12-16）
alter table cases add column if not exists done_check jsonb default '{}'::jsonb;
-- 施工の開始日（工事に入る予定の日。新しい案件の窓で入れる。工程を組むときの目安。完工予定は今までどおり最後の工程の日）（2026-12-18）
alter table cases add column if not exists work_start date;

-- ---------- アフター対応（手直し・入居中修繕）。先延ばしにしないための一覧 ----------
-- 手直し＝元の案件にぶら下げる（case_id＝元の案件。費用は元の案件の原価に乗る）。入居中修繕＝新しい案件を立てて、それにぶら下げる。
-- recv_date＝依頼元から連絡の来た日、contact_date＝こちらから最初に連絡した日（1日以内が目安）、due_date＝期限、done_date＝対応済みの日
create table if not exists afters (
  id text primary key default ('AF'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  kind text not null default '手直し',
  note text default '',
  recv_date date,
  contact_date date,
  due_date date,
  st text not null default '受付',     -- 受付／1次連絡済み／現地確認済み／見積提出・承認待ち／日程調整中／日程調整済み／部材の入荷待ち／対応中／対応済み／報告済み／保留（連絡が取れない）／見送り（案件のステータスとは別）
  done_date date,
  rep text default '',
  by text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists afters_case on afters(case_id);
alter table afters enable row level security;
drop policy if exists sel_afters on afters; create policy sel_afters on afters for select using (my_role()='hq' or org=my_org());
drop policy if exists ins_afters on afters; create policy ins_afters on afters for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists upd_afters on afters; create policy upd_afters on afters for update using (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists del_afters on afters; create policy del_afters on afters for delete using (my_role()='hq' or (my_role()='staff' and org=my_org()));
revoke all on afters from anon;
grant select, insert, update, delete on afters to authenticated;
drop trigger if exists touch_afters on afters;
create trigger touch_afters before update on afters for each row execute function touch_updated_at();
do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='afters') then
    execute 'alter publication supabase_realtime add table afters';
  end if; end $$;

-- 顧客：自社（社内の仕事）の印。月次の「担当ごと」の件数・売上に数えない
alter table clients add column if not exists own boolean not null default false;

-- アフター対応：ステータスを変えた日（「待ち」のまま長いものを知らせるため）
alter table afters add column if not exists st_at date;
-- 発注書（業者のページ）：担当の名前と、アフター対応の発注かどうか。
-- アフター対応の発注＝入居中修繕の案件の発注、または、手直しの連絡が来た日よりあとに作った発注（見送りは除く）
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,''),
    'after',exists(select 1 from afters a where a.case_id=o.case_id
       and coalesce((select x->>'k' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x where s.org=o.org and s.key='after_sts' and x->>'n'=a.st limit 1), case when a.st='見送り' then 'drop' else '' end)<>'drop'
       and (a.kind='入居中修繕' or a.recv_date is null or a.recv_date <= (o.created_at at time zone 'Asia/Tokyo')::date)))
  from orders o join cases c on c.id=o.case_id where o.token=p_token $$;
revoke execute on function order_staff(text) from public;
grant execute on function order_staff(text) to anon, authenticated;

-- 材料・経費（Amazon・モノタロウなどで買う物、立て替え）：明細の項目の子明細。発注書は出さない。案件の原価に入る。
-- line_id＝親の明細（空＝案件に直接付く）。budget＝見積のときの予定の単価（実行予算）、price＝実際に注文した単価（税抜）。
-- ext_key＝注文履歴の表から取り込んだときの目印（同じ注文を2回入れないため）
create table if not exists mats (
  id text primary key default ('MT'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  line_id text not null default '',
  name text default '',
  shop text default '',
  qty numeric not null default 1,
  unit text default '個',
  budget numeric not null default 0,
  price numeric not null default 0,
  bought_date date,
  memo text default '',
  ext_key text default '',
  by text default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists mats_case on mats(case_id);
alter table mats enable row level security;
drop policy if exists sel_mats on mats; create policy sel_mats on mats for select using (my_role()='hq' or org=my_org());
drop policy if exists ins_mats on mats; create policy ins_mats on mats for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists upd_mats on mats; create policy upd_mats on mats for update using (my_role()='hq' or (my_role()='staff' and org=my_org()));
drop policy if exists del_mats on mats; create policy del_mats on mats for delete using (my_role()='hq' or (my_role()='staff' and org=my_org()));
revoke all on mats from anon;
grant select, insert, update, delete on mats to authenticated;
drop trigger if exists touch_mats on mats;
create trigger touch_mats before update on mats for each row execute function touch_updated_at();
do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='mats') then
    execute 'alter publication supabase_realtime add table mats';
  end if; end $$;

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

-- 業者ページのプロフィール（右上の名前を押す）：このページが自分のものか確かめられるよう、自分の登録の内容を返す。見るだけ
-- 口座（bank）は返さない
create or replace function my_profile(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('name',v.name,'full',v.full_name,'type',v.type,'contact',v.contact,'phone',v.phone,'email',v.email,'addr',v.addr,
    'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,'whole',coalesce(v.bill_whole,false))
  from vendors v where v.token=p_token and v.active $$;
revoke execute on function my_profile(text) from public;
grant execute on function my_profile(text) to anon, authenticated;

-- ===== 2026-12-08 業者ページに出す始まりの日（migration 20261208b_vendor_from） =====
-- 業者ページに出す「始まりの日」（テスト運用・使い始めの日）：設定 settings の key='vendor_from'（値は "YYYY-MM-DD"）
-- この日より前の工程・発注・完了報告・請求書・打診は、業者ページと発注書のページに出さない。台帳のデータは消さない・変えない
-- 設定が無ければ今までどおり全部出す
create or replace function vendor_from(p_org text) returns date
language sql stable set search_path=public as $$
  select coalesce((select nullif(value#>>'{}','')::date from settings where org=p_org and key='vendor_from'), '-infinity'::date) $$;

create or replace function my_schedule(p_token text, p_from date, p_to date)
returns table(proc_id text, case_id text, prop text, addr text, kind text, start_date date, end_date date, prog text, memo text, client text, key_info text)
language sql stable security definer set search_path=public as $$
  select p.id, c.id, c.prop, c.addr, p.kind, p.start_date, p.end_date, p.prog, p.memo, c.client,
    coalesce(c.key_info,'')
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and coalesce(p.ask,'')<>'打診中'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from
    and coalesce(p.end_date,p.start_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $$;

create or replace function my_asks(p_token text)
returns table(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamptz)
language sql stable security definer set search_path=public as $$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中'
    and coalesce(p.ask_at::date, p.start_date, current_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $$;

create or replace function my_orders(p_token text)
returns table(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamptz, amount numeric, taxable boolean, sent timestamptz)
language sql stable security definer set search_path=public as $$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.who=v.name join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
    and o.created_at::date>=public.vendor_from(o.org)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $$;

create or replace function my_job_orders(p_token text)
returns table(proc_id text, order_no text, order_token text, order_st text)
language sql stable security definer set search_path=public as $$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.who=v.name join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.who=v.name and o.created_at::date>=public.vendor_from(o.org) $$;

create or replace function my_billing(p_token text) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.who=v.name and r.invoice_id='' and r.created_at::date>=public.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i
              where i.who=v.name and i.issued_at::date>=public.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $$;

-- 発注書のページ（業者用）・承諾：始まりの日より前に作った発注は開けない（見つからない、と出る）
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
  from orders o join cases c on c.id=o.case_id where o.token=p_token and o.created_at::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;

create or replace function order_accept(p_token text, p_by text) returns boolean
language sql security definer set search_path=public as $$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and o.created_at::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) returning true $$;

-- 業者の請求：始まりの日より前の完了報告は選べない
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
      and r.created_at::date>=public.vendor_from(r.org);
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

-- ===== 2026-12-08 使い始めの日を日本の日付で比べる（migration 20261208c_vendor_from_jst） =====
-- 使い始めの日の比べ方を日本の日付にする（作った日時は世界標準の時刻で入っているので、朝9時前に作った発注が前の日の扱いになっていた）
create or replace function my_asks(p_token text)
returns table(proc_id text, prop text, addr text, client text, kind text, start_date date, end_date date, asked_at timestamptz)
language sql stable security definer set search_path=public as $$
  select p.id, c.prop, c.addr, c.client, p.kind, p.start_date, p.end_date, p.ask_at
  from procs p join cases c on c.id=p.case_id join vendors v on v.name=p.who
  where v.token=p_token and v.active and p.ask='打診中'
    and coalesce((p.ask_at at time zone 'Asia/Tokyo')::date, p.start_date, current_date)>=public.vendor_from(p.org)
  order by p.start_date, c.prop $$;

create or replace function my_orders(p_token text)
returns table(order_no text, order_token text, prop text, client text, kind text, start_date date, end_date date, due date, st text, accepted_at timestamptz, amount numeric, taxable boolean, sent timestamptz)
language sql stable security definer set search_path=public as $$
  select o.no, o.token, c.prop, c.client, o.kind, o.start_date, o.end_date, o.due, o.st, o.accepted_at,
    coalesce((select sum(round(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0))) from lines l where l.order_id=o.id),0),
    coalesce(o.taxable,true), o.sent
  from vendors v join orders o on o.who=v.name join cases c on c.id=o.case_id
  where v.token=p_token and v.active and o.st in ('送付済','承諾','完了','請求済')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
  order by case o.st when '送付済' then 0 when '承諾' then 1 else 2 end, o.start_date nulls last, o.no $$;

create or replace function my_job_orders(p_token text)
returns table(proc_id text, order_no text, order_token text, order_st text)
language sql stable security definer set search_path=public as $$
  select p.id, o.no, case when o.st='下書き' then null else o.token end, o.st
  from vendors v join procs p on p.who=v.name join orders o on o.id=p.order_id and p.order_id<>''
  where v.token=p_token and v.active and o.who=v.name and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org) $$;

create or replace function my_billing(p_token text) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'vendor', jsonb_build_object('name',v.name,'full',v.full_name,'inv',v.inv,'taxable',coalesce(v.taxable,true),'close',v.close_day,'site',v.site,'pay_m',v.pay_m,'pay_d',v.pay_d,
                'whole',coalesce(v.bill_whole,false)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'proc_id',r.proc_id,'prop',c.prop,'kind',p.kind,'done_date',r.done_date,
                'base',r.base,'extra',r.extra,'extra_note',r.extra_note,'st',r.st,'reply',r.reply) order by r.done_date),'[]'::jsonb)
              from reports r join procs p on p.id=r.proc_id join cases c on c.id=r.case_id
              where r.who=v.name and r.invoice_id='' and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org)),
    'invoices', (select coalesce(jsonb_agg(to_jsonb(i)-'org' order by i.issued_at desc),'[]'::jsonb) from invoices i
              where i.who=v.name and (i.issued_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(i.org)))
  from vendors v where v.token=p_token and v.active $$;

-- 発注書のページ（業者用）・承諾：始まりの日より前に作った発注は開けない（見つからない、と出る）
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
  from orders o join cases c on c.id=o.case_id where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) $$;

create or replace function order_accept(p_token text, p_by text) returns boolean
language sql security definer set search_path=public as $$
  update orders o set st='承諾', accepted_at=now(), accepted_by=coalesce(p_by,'') where o.token=p_token and o.st in ('送付済','下書き')
    and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.name=o.who and not v.active) returning true $$;

-- 業者の請求：始まりの日より前の完了報告は選べない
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
      and (r.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(r.org);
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

-- 案件のステータス：最後に変えた人・日時・自動で変わった理由を案件に持つ。履歴（audit に残っている分）をスタッフも読めるようにする。足すだけ
alter table cases add column if not exists st_at timestamptz;          -- ステータスを最後に変えた日時（データベースが入れる）
alter table cases add column if not exists st_by text default '';      -- ステータスを最後に変えた人の名前（データベースが入れる）
alter table cases add column if not exists st_why text default '';     -- 自動で変わったときの理由（画面が入れる。手で変えたときは空）
create or replace function case_st_stamp() returns trigger language plpgsql security definer set search_path=public as $$
declare nm text;
begin
  if tg_op='INSERT' or new.st is distinct from old.st then
    select coalesce(nullif(trim(name),''),'') into nm from profiles where id=auth.uid();
    new.st_at := now(); new.st_by := coalesce(nm,'');
    if tg_op='UPDATE' and new.st_why is not distinct from old.st_why then new.st_why := ''; end if;   -- 理由が付いていなければ「手で」
    new.st_why := coalesce(new.st_why,'');
  else
    new.st_at := old.st_at; new.st_by := old.st_by; new.st_why := old.st_why;   -- ステータスが変わらないときは、前のまま（画面の古い値で上書きしない）
  end if;
  return new;
end $$;
drop trigger if exists st_stamp_cases on cases;
create trigger st_stamp_cases before insert or update on cases for each row execute function case_st_stamp();
revoke execute on function case_st_stamp() from public, anon, authenticated;
-- 1件の案件のステータスの履歴（新しい順）。案件を立てたときと、ステータスが変わったときだけ。名前は利用者の名前
create or replace function case_st_log(p_case text) returns jsonb language sql stable security definer set search_path=public as $$
  select case when my_role() not in ('hq','staff','viewer') or not exists (select 1 from cases c where c.id=p_case and (my_role()='hq' or c.org=my_org())) then '[]'::jsonb
  else coalesce((select jsonb_agg(jsonb_build_object('at',a.at,'who',coalesce(nullif(trim(p.name),''),''),'from',coalesce(a.before->>'st',''),'to',coalesce(a.after->>'st',''),
      'why',coalesce(a.after->>'st_why',''),'new',a.op='INSERT') order by a.at desc, a.id desc)
    from audit a left join profiles p on p.id=a.uid
    where a.tbl='cases' and a.row_id=p_case and (a.op='INSERT' or (a.op='UPDATE' and a.before->>'st' is distinct from a.after->>'st'))),'[]'::jsonb) end $$;
revoke execute on function case_st_log(text) from public, anon;
grant execute on function case_st_log(text) to authenticated;
-- 今までの案件に、最後に変えた人・日時を、履歴から入れる（履歴が無い案件は空のまま）。番号を入れるだけなので、変更履歴には残さない
alter table cases disable trigger audit_cases; alter table cases disable trigger st_stamp_cases; alter table cases disable trigger touch_cases;
update cases c set st_at=x.at, st_by=x.nm from (
  select distinct on (a.row_id) a.row_id, a.at, coalesce(nullif(trim(p.name),''),'') nm from audit a left join profiles p on p.id=a.uid
  where a.tbl='cases' and (a.op='INSERT' or (a.op='UPDATE' and a.before->>'st' is distinct from a.after->>'st')) order by a.row_id, a.at desc, a.id desc) x
where x.row_id=c.id and c.st_at is null;
alter table cases enable trigger audit_cases; alter table cases enable trigger st_stamp_cases; alter table cases enable trigger touch_cases;

-- 2026-12-08 設定の「利用者」：台帳への招待（案内を送った日を覚えて「招待済み」と出す）。足すだけ
alter table role_presets add column if not exists invited_at timestamptz;
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid(),
        'invited',(select r.invited_at from role_presets r where lower(r.email)=lower(p.email))) x from profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false,'invited',r.invited_at) from role_presets r
        where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
-- 案内を送った（コピー・メール・LINE のどれかを押した）日を入れる。管理者だけ
create or replace function staff_user_invited(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email,'')));
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  update role_presets set invited_at=now() where lower(email)=em;
  if not found then raise exception 'この人はまだ利用者に登録されていない'; end if;
  return 'ok';
end $$;
revoke execute on function staff_user_invited(text) from public, anon;
grant execute on function staff_user_invited(text) to authenticated;

-- 2026-12-15 フランチャイズの仕切りの土台：本部＋チーム（A〜D）。足すだけ（表・列・行を消さない、型を変えない）
--  ・orgs（所属）にチームの情報を足す：種類（本部／直営／別会社）・本部の取り分の率・代表・並び順・色・使うか
--  ・チームの人（role=staff、org=チーム）は自分のチームの案件・顧客だけ。業者と単価表は全チーム共通で読める。業者を足す・直すのは本部だけ
--  ・設定（statuses・kinds など）はチームに無ければ本部のものを使う（org_of）
alter table orgs add column if not exists kind text default '直営';     -- 本部／直営／別会社
alter table orgs add column if not exists rate numeric default 0;       -- 本部の取り分（%）
alter table orgs add column if not exists rep text default '';          -- 代表
alter table orgs add column if not exists sort int default 0;           -- 並び順
alter table orgs add column if not exists color text default '';        -- 切り替えの印の色
alter table orgs add column if not exists active boolean default true;  -- 使うか（止めたチームは切り替えに出ない）
update orgs set kind='本部' where id='hq' and kind='直営';
insert into orgs(id,name,kind,rate,sort,color) values
  ('fc_a','Aチーム','直営',0,1,'#3B6EA8'),('fc_b','Bチーム','別会社',10,2,'#5B8C5A'),
  ('fc_c','Cチーム','別会社',10,3,'#A0763A'),('fc_d','Dチーム','別会社',10,4,'#7A5C99')
on conflict (id) do nothing;
drop policy if exists ins_orgs on orgs; create policy ins_orgs on orgs for insert with check (my_role()='hq');
drop policy if exists upd_orgs on orgs; create policy upd_orgs on orgs for update using (my_role()='hq');
grant select, insert, update on orgs to authenticated;

-- 業者・単価表：全チームで共通に読む。業者を足す・直す・消すのは本部だけ。単価表はチームが自分の分を足せる
drop policy if exists sel_vendors on vendors; create policy sel_vendors on vendors for select using (my_role() in ('hq','staff','viewer'));
drop policy if exists ins_vendors on vendors; create policy ins_vendors on vendors for insert with check (my_role()='hq');
drop policy if exists upd_vendors on vendors; create policy upd_vendors on vendors for update using (my_role()='hq');
drop policy if exists del_vendors on vendors; create policy del_vendors on vendors for delete using (my_role()='hq');
drop policy if exists sel_prices on prices; create policy sel_prices on prices for select using (my_role() in ('hq','staff','viewer'));
-- 設定：チームの人は本部の設定も読める（チームに無い設定は本部のものを使う）
drop policy if exists sel_settings on settings; create policy sel_settings on settings for select using (my_role()='hq' or org=my_org() or (org='hq' and my_role() in ('staff','viewer')));

-- その設定を持っている所属：チームに無ければ本部
create or replace function org_of(p_org text, p_key text) returns text
language sql stable security definer set search_path = public as $$
  select case when exists(select 1 from settings where org=p_org and key=p_key) then p_org else 'hq' end $$;
revoke execute on function org_of(text,text) from public;
grant execute on function org_of(text,text) to anon, authenticated;

-- チームの設定が無いときは本部の設定を見る（職種の役目・検査の点数・ファイルのフォルダ・アフター対応のステータス）
create or replace function kind_role(p_org text, p_kind text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(x->>'k','') from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'n'=p_kind limit 1),
    case p_kind when 'AW検査' then 'insp' when '検査' then 'insp' when '自社施工' then 'own' when '現地調査' then 'survey' when '清掃' then 'clean' when '鍵交換' then 'key' else '' end) $$;
create or replace function kind_name(p_org text, p_role text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x->>'n' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x
      where s.org=org_of(p_org,'kinds') and s.key='kinds' and x->>'k'=p_role limit 1),
    case p_role when 'insp' then 'AW検査' when 'own' then '自社施工' when 'survey' then '現地調査' when 'clean' then '清掃' when 'key' then '鍵交換' else '' end) $$;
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
    (select value from public.settings s where s.org=public.org_of(c.org,'cfg') and s.key='cfg')
  from public.vendors v join public.procs p on p.who=v.name join public.cases c on c.id=p.case_id
  where v.token=p_token and v.active and public.kind_role(p.org,p.kind)='insp'
    and p.start_date<=p_to and coalesce(p.end_date,p.start_date)>=p_from $$;
create or replace function file_folder_share(p_org text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select case when exists(select 1 from settings s where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and jsonb_typeof(s.value)='array')
    then coalesce((select bool_or(coalesce((x->>'share')::boolean,false)) from settings s, jsonb_array_elements(s.value) x where s.org=org_of(p_org,'file_folders') and s.key='file_folders' and x->>'n'=p_kind),false)
    else p_kind in ('図面','現場資料') end $$;
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,''),
    'after',exists(select 1 from afters a where a.case_id=o.case_id
       and coalesce((select x->>'k' from settings s, jsonb_array_elements(case when jsonb_typeof(s.value)='array' then s.value else '[]'::jsonb end) x where s.org=org_of(o.org,'after_sts') and s.key='after_sts' and x->>'n'=a.st limit 1), case when a.st='見送り' then 'drop' else '' end)<>'drop'
       and (a.kind='入居中修繕' or a.recv_date is null or a.recv_date <= (o.created_at at time zone 'Asia/Tokyo')::date)))
  from orders o join cases c on c.id=o.case_id where o.token=p_token $$;

-- 利用者：所属（チーム）も返す・所属を決めて保存する（本部の管理者だけ）。管理者（hq）は本部の所属にする
create or replace function staff_users() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role()<>'hq' then '[]'::jsonb else coalesce((select jsonb_agg(x order by (x->>'in') desc, x->>'email') from (
      select jsonb_build_object('email',lower(p.email),'name',p.name,'role',p.role,'fin',p.fin,'in',true,'me',p.id=auth.uid(),'org',p.org,
        'invited',(select r.invited_at from role_presets r where lower(r.email)=lower(p.email))) x from profiles p
      union all
      select jsonb_build_object('email',lower(r.email),'name',r.name,'role',r.role,'fin',r.fin,'in',false,'me',false,'org',r.org,'invited',r.invited_at) from role_presets r
        where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) q),'[]'::jsonb) end $$;
create or replace function staff_user_save_org(p_email text, p_name text, p_role text, p_fin boolean, p_org text) returns text
language plpgsql security definer set search_path = public as $$
declare em text := lower(trim(coalesce(p_email,''))); v_org text := case when p_role='hq' then 'hq' else coalesce(nullif(p_org,''),'hq') end;
begin
  if my_role()<>'hq' then raise exception '管理者だけが変えられる'; end if;
  if not exists (select 1 from orgs where id=v_org) then raise exception 'そのチームは無い'; end if;
  perform staff_user_save(p_email,p_name,p_role,p_fin);
  update profiles set org=v_org where lower(email)=em;
  update role_presets set org=v_org where lower(email)=em;
  return 'ok';
end $$;
revoke execute on function staff_users() from public, anon;
revoke execute on function staff_user_save_org(text,text,text,boolean,text) from public, anon;
grant execute on function staff_users() to authenticated;
grant execute on function staff_user_save_org(text,text,text,boolean,text) to authenticated;

-- 業者は全チーム共通（名前は会社で1つ）：チームの工程・発注にも業者の番号を付ける（所属で絞らない）
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.who,'')='' then new.vendor_id := null;
  else new.vendor_id := (select v.id from vendors v where v.name=new.who limit 1); end if;
  return new;
end $$;
create or replace function vendor_renamed() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if tg_op='UPDATE' and new.name is distinct from old.name then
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

-- 2026-12-15 顧客ごとにチームを決める：顧客と、その顧客の案件・案件につながる記録（工程・明細・発注・完了報告・写真・ファイル・アフター対応・材料）・
--  顧客への請求書・入金の記録を、まとめて別のチームへ移す。本部の管理者だけ。p_dry=true は件数を数えるだけで何も変えない。足すだけ（関数を足す）
--  移す順：顧客 → 案件（案件の client_id は「同じチームの同じ名前の顧客」で付くので、顧客を先に移す）→ 案件につながる表
create or replace function org_case_tables() returns setof text language sql stable security definer set search_path = public as $$
  select c.table_name::text from information_schema.columns c
    join information_schema.columns k on k.table_schema=c.table_schema and k.table_name=c.table_name and k.column_name='case_id'
    join information_schema.tables tt on tt.table_schema=c.table_schema and tt.table_name=c.table_name and tt.table_type='BASE TABLE'
  where c.table_schema=current_schema() and c.column_name='org' and c.table_name<>'cases' order by 1 $$;
revoke execute on function org_case_tables() from public, anon;

create or replace function move_cases_org(p_ids text[], p_org text, p_dry boolean) returns int
language plpgsql security definer set search_path = public as $$
declare t text; n int; tot int := 0;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  for t in select * from org_case_tables() loop
    execute format('select count(*) from %I where case_id = any($1) and org<>$2', t) into n using p_ids, p_org;
    tot := tot + n;
    if not p_dry and n>0 then execute format('update %I set org=$2 where case_id = any($1) and org<>$2', t) using p_ids, p_org; end if;
  end loop;
  if not p_dry then update cases set org=p_org where id = any(p_ids) and org<>p_org; end if;
  return tot;
end $$;
revoke execute on function move_cases_org(text[],text,boolean) from public, anon;

-- 顧客1件を移す
create or replace function move_client_org(p_client text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl clients%rowtype; ids text[]; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into cl from clients where id=p_client; if not found then raise exception 'その顧客は無い'; end if;
  if not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  if cl.org=p_org then return jsonb_build_object('cases',0,'live',0,'rows',0,'bills',0,'recv',0); end if;
  if exists(select 1 from clients where org=p_org and name=cl.name) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=cl.org and (client_id=cl.id or (coalesce(client_id,'')='' and client=cl.name));
  select count(*) into nb from bills where org=cl.org and (client_id=cl.id or client=cl.name);
  select count(*) into nr from receipts where org=cl.org and (client_id=cl.id or client=cl.name);
  if not p_dry then update clients set org=p_org where id=cl.id; end if;
  rows := move_cases_org(ids, p_org, p_dry);
  if not p_dry then
    update bills set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name);
    update receipts r set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name)
      and not exists(select 1 from receipts x where x.org=p_org and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_client_org(text,text,boolean) from public, anon;
grant execute on function move_client_org(text,text,boolean) to authenticated;

-- ある所属（ふつうは本部）に入っている顧客と案件を、全部まとめて別のチームへ移す（登録の無い顧客名の案件も）
create or replace function move_org_all(p_from text, p_to text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids text[]; nc int; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if p_from=p_to then raise exception '同じところへは移せない'; end if;
  if not exists(select 1 from orgs where id=p_to) then raise exception 'そのチームは無い'; end if;
  if exists(select 1 from clients a join clients b on b.name=a.name and b.org=p_to where a.org=p_from) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=p_from;
  select count(*) into nc from clients where org=p_from;
  select count(*) into nb from bills where org=p_from;
  select count(*) into nr from receipts where org=p_from;
  if not p_dry then update clients set org=p_to where org=p_from; end if;
  rows := move_cases_org(ids, p_to, p_dry);
  if not p_dry then
    update bills set org=p_to where org=p_from;
    update receipts r set org=p_to where org=p_from and not exists(select 1 from receipts x where x.org=p_to and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('clients',nc,'cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_org_all(text,text,boolean) from public, anon;
grant execute on function move_org_all(text,text,boolean) to authenticated;

-- 2026-12-16 守りの見直し
--  ① 利用を止めた人（役割 none など）には所属を返さない。所属が同じでも読めないように（データは変えない）
create or replace function my_org() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select org from profiles where id = auth.uid() and role in ('hq','staff','viewer')), '') $$;
--  ② 業者ページは写真の保存領域を直接は見ない・消さない（自分の写真を見る・外すは Edge Function case-photos を通す）。上げる（足す）だけはそのまま
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    drop policy if exists reports_vendor_select on storage.objects;
    drop policy if exists reports_vendor_delete on storage.objects;
  end if; end $$;

-- 2026-12-16 案件のメンバー（見るだけ）：発注していない業者にも、案件の住所・作業の内容・写真・「業者に見せる」ファイルを見せる。
--  鍵情報と金額は出さない。写真を入れる・完了報告は出さない。足すだけ（表と関数を足す）
--  表は直接触らせない（RLS を有効にして決まりを置かない）。読み書きは下の関数からだけ
create table if not exists case_members (
  id text primary key default ('CM'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  case_id text not null references cases(id) on delete cascade,
  vendor_id text not null,
  who text default '',            -- 足した人（利用者の名前）
  created_at timestamptz default now(),
  unique (case_id, vendor_id)
);
create index if not exists case_members_vendor_idx on case_members(vendor_id);
alter table case_members enable row level security;

-- 台帳：その案件のメンバー（足した業者）
create or replace function staff_case_members(p_case text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when my_role() not in ('hq','staff','viewer') then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('vendor_id',m.vendor_id,'name',coalesce(v.name,''),'who',m.who,'at',m.created_at) order by m.created_at)
    from case_members m join cases c on c.id=m.case_id left join vendors v on v.id=m.vendor_id
    where m.case_id=p_case and (my_role()='hq' or c.org=my_org())),'[]'::jsonb) end $$;
-- 台帳：メンバーに足す・外す（管理者・スタッフ）
create or replace function staff_set_case_member(p_case text, p_vendor text, p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare co text; nm text;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  select org into co from cases where id=p_case and (my_role()='hq' or org=my_org()); if co is null then return false; end if;
  if p_on then
    if not exists (select 1 from vendors where id=p_vendor and active) then return false; end if;
    select name into nm from profiles where id=auth.uid();
    insert into case_members(org,case_id,vendor_id,who) values (co,p_case,p_vendor,coalesce(nm,'')) on conflict (case_id,vendor_id) do nothing;
  else
    delete from case_members where case_id=p_case and vendor_id=p_vendor;
  end if;
  return true;
end $$;
-- 業者ページ：メンバーとして見られる現場（その業者の工程がある案件は除く。工程のほうに出るため）
create or replace function my_member_cases(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('case_id',c.id,'prop',c.prop,'addr',c.addr,'done',c.done,
      'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog) order by q.start_date nulls last, q.id),'[]'::jsonb) from procs q where q.case_id=c.id))
    order by c.done nulls first, m.created_at desc),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and not exists (select 1 from procs p where p.case_id=c.id and p.who=v.name) $$;
-- 業者ページ：メンバーとして見る案件の詳細（鍵情報・金額は出さない）。作業の内容は全部の区分
create or replace function my_member_info(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('prop',c.prop,'addr',c.addr,'client',c.client,
    'madori',coalesce(nullif(c.madori,''), substring(coalesce(c.memo,'')||' '||coalesce(c.items,'')||' '||coalesce(c.prop,'') from '([1-4](?:SLDK|LDK|DK|K|R))')),
    'plan',c.plan,'member',true,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',l.name,'spec',l.spec,'qty',coalesce(l.cost_qty,l.qty),'unit',coalesce(nullif(l.cost_unit,''),l.unit),'memo',l.memo,'kind',l.kind) order by l.no, l.id),'[]'::jsonb)
       from lines l where l.case_id=c.id and not l.cut and l.qty>0),
    'procs',(select coalesce(jsonb_agg(jsonb_build_object('kind',q.kind,'start_date',q.start_date,'end_date',q.end_date,'prog',q.prog,'mine',false) order by q.start_date nulls last, q.id),'[]'::jsonb)
       from procs q where q.case_id=c.id),
    'photos',(select count(*) from photos f where f.case_id=c.id))
  from vendors v join case_members m on m.vendor_id=v.id join cases c on c.id=m.case_id
  where v.token=p_token and v.active and m.case_id=p_case $$;
-- 業者ページ：メンバーとして見る案件の「業者に見せる」ファイル
create or replace function my_member_files(p_token text, p_case text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from vendors v join case_members m on m.vendor_id=v.id join case_files f on f.case_id=m.case_id and f.share
  where v.token=p_token and v.active and m.case_id=p_case $$;
revoke execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) from public, anon;
grant execute on function staff_case_members(text), staff_set_case_member(text,text,boolean) to authenticated;
revoke execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) from public;
grant execute on function my_member_cases(text), my_member_info(text,text), my_member_files(text,text) to anon, authenticated;
-- 2026-12-10 案件ごとのフォルダ（ファイルのタブで、その案件だけのフォルダを作る）。足すだけ
-- cases.folders＝[{n,share}]（その案件だけのフォルダ。share＝業者・職人に見える）。全部の案件のフォルダは今までどおり settings の file_folders
alter table cases add column if not exists folders jsonb;
-- そのファイルが業者・職人に見えるか：案件のフォルダにその名前があれば、それで決める。無ければ全部の案件のフォルダ（設定）で決める
create or replace function case_folder_share(p_case text, p_kind text) returns boolean
language sql security definer stable set search_path=public as $$
  select coalesce(
    (select bool_or(coalesce((x->>'share')::boolean,false)) from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x
      where c.id=p_case and jsonb_typeof(c.folders)='array' and x->>'n'=p_kind),
    (select file_folder_share(c.org,p_kind) from cases c where c.id=p_case),
    false) $$;
-- スタッフ：案件のフォルダを保存する。名前を変えたフォルダのファイルも一緒に変え、見えるかどうかを付け直す。直した数を返す（だめなら -1）
create or replace function staff_save_case_folders(p_case text, p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare c cases; n int;
begin
  if my_role() not in ('hq','staff') or jsonb_typeof(p_list)<>'array' then return -1; end if;
  select * into c from cases where id=p_case; if not found then return -1; end if;
  if my_role()<>'hq' and c.org<>my_org() then return -1; end if;
  update cases set folders=p_list where id=p_case;
  update case_files f set kind=p_renames->>f.kind where f.case_id=p_case and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update case_files f set share=case_folder_share(f.case_id,f.kind) where f.case_id=p_case and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function case_folder_share(text,text), staff_save_case_folders(text,jsonb,jsonb) from public, anon;
grant execute on function staff_save_case_folders(text,jsonb,jsonb) to authenticated;
-- ファイルを足す・直す・全部の案件のフォルダを保存するときも、案件のフォルダを見て決める
create or replace function staff_add_file(p_case text, p_kind text, p_name text, p_path text, p_size bigint, p_share boolean, p_mime text) returns text
language plpgsql security definer set search_path=public as $$
declare c cases; w text; k text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into c from cases where id=p_case; if not found then return null; end if;
  if my_role()<>'hq' and c.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/'||p_case||'/files/%' then return null; end if;
  k := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from profiles where id=auth.uid();
  insert into case_files(org,case_id,kind,name,path,size,mime,share,who)
  values(c.org,c.id,k,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),
         case_folder_share(c.id,k),coalesce(w,'スタッフ'))   -- 業者に見えるかどうかは、フォルダで決まる
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
create or replace function staff_set_file(p_id text, p_kind text, p_name text, p_share boolean) returns boolean
language plpgsql security definer set search_path=public as $$
declare k text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update case_files f set kind=k, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200),
         share=case_folder_share(f.case_id,k)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  -- 対象は、この設定を使っているチームの案件のファイル（チームの設定が無いチームは本部の設定を使う）
  -- 名前を変えたのは全部の案件のフォルダ。同じ名前の「案件だけのフォルダ」のファイルは動かさない
  update case_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind
     and not exists(select 1 from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x where c.id=f.case_id and jsonb_typeof(c.folders)='array' and x->>'n'=f.kind);
  update case_files f set share=case_folder_share(f.case_id,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count; return n;
end $$;
-- 2026-12-16 金額の計算をデータベース側の1か所に置く（足すだけ：見るだけの表＝view を2つ）。精算書・集計はここの数字を使う
--  決まり：売上＝売上＋追加受注（税抜）／原価＝工程の発注金額の合計＋注文済みの材料・経費（数量×単価）／粗利＝売上−原価
--  下書きの発注書（まだ業者に出していない）の分は原価に入れず、予定（cost_plan）に出す。発注書の無い工程の発注金額は原価に入れる（昔からの案件）
--  計上する月：完工の月（完工日、無ければ完了予定日）と、請求の月。security_invoker＝見る人の行ごとの決まり（チーム）がそのまま効く
create or replace view case_money with (security_invoker = true) as
select c.id, c.org, c.client, c.client_id, c.prop, c.st, c.live,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0))::bigint as sales,
  coalesce(p.amt,0)::bigint as cost_order,
  coalesce(m.amt,0)::bigint as cost_mat,
  (coalesce(p.amt,0)+coalesce(m.amt,0))::bigint as cost,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0)-coalesce(p.amt,0)-coalesce(m.amt,0))::bigint as gross,
  c.done, c.plan,
  coalesce(to_char(coalesce(c.done,c.plan),'YYYY-MM'),'') as month_done,
  coalesce(c.bill,'') as month_bill,
  coalesce(p.plan,0)::bigint as cost_plan
from cases c
left join lateral (select sum(coalesce(pr.amt,0)) filter (where o.id is null) as amt, sum(coalesce(pr.amt,0)) filter (where o.id is not null) as plan
    from procs pr left join orders o on o.id=pr.order_id and coalesce(pr.order_id,'')<>'' and o.st='下書き' where pr.case_id=c.id) p on true
left join lateral (select sum(floor(coalesce(qty,0)*coalesce(price,0)+0.5)) as amt from mats where case_id=c.id and bought_date is not null) m on true;
revoke all on case_money from anon, public;   -- ログインしていない人には出さない
grant select on case_money to authenticated;

-- 点検：発注に載っている明細の合計（＋承認済みの完了報告の追加金額）と、工程に入っている発注金額が合っているか。合わない行だけ出る（ふつうは0行）
create or replace view order_money_check with (security_invoker = true) as
select p.id as proc_id, p.org, p.case_id, p.order_id, p.who, coalesce(p.amt,0)::bigint as amt, x.calc::bigint as calc
from procs p
join lateral (select
    (select sum(floor(coalesce(l.cost_qty,l.qty,0)*coalesce(l.price,0)+0.5)) from lines l where l.order_id=p.order_id)
    + coalesce((select sum(coalesce(r.extra,0)) from reports r where r.proc_id=p.id and r.st='承認'),0) as calc) x on true
where coalesce(p.order_id,'')<>'' and x.calc is not null and x.calc<>coalesce(p.amt,0);
revoke all on order_money_check from anon, public;   -- ログインしていない人には出さない
grant select on order_money_check to authenticated;

-- 2026-12-16 業者の追加の申請（足すだけ）。協力業者の登録は本部の管理者が持つ。ほかの人は申請を出し、管理者が確かめて承認すると業者の名簿に入る
--  vendors.pay_by：''＝本部が払う（いつもの）／チームの id＝そのチームが払う（チーム専属の職人。本部の支払・精算の業者代に入れない）
alter table vendors add column if not exists pay_by text not null default '';
create table if not exists vendor_requests (
  id text primary key default ('VR'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  name text not null,
  kind text default '',
  contact text default '',
  phone text default '',
  email text default '',
  note text default '',            -- 申請した人から本部へのひとこと
  by_name text default '',
  by_id uuid default auth.uid(),
  st text not null default '申請中',   -- 申請中／承認／差し戻し
  reply text default '',           -- 差し戻しの理由
  vendor_id text default '',       -- 承認して作った業者
  decided_by text default '',
  decided_at timestamptz,
  created_at timestamptz default now()
);
alter table vendor_requests enable row level security;
drop policy if exists sel_vendor_requests on vendor_requests; create policy sel_vendor_requests on vendor_requests for select using (my_role()='hq' or (my_role() in ('staff','viewer') and org=my_org()));
drop policy if exists ins_vendor_requests on vendor_requests; create policy ins_vendor_requests on vendor_requests for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org() and st='申請中' and coalesce(vendor_id,'')=''));
drop policy if exists upd_vendor_requests on vendor_requests; create policy upd_vendor_requests on vendor_requests for update using (my_role()='hq');
drop policy if exists del_vendor_requests on vendor_requests; create policy del_vendor_requests on vendor_requests for delete using (my_role()='hq' or (my_role()='staff' and org=my_org() and st<>'承認'));
revoke all on vendor_requests from anon, public;
grant select, insert, update, delete on vendor_requests to authenticated;
-- ====================================================================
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

-- ---------- 発注元の会社の名前と、どのチームからの発注か（2026-12-18） ----------
-- 発注書のページ（order.html）：その発注書の発注元
create or replace function order_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'addr', coalesce((select s.value->>'addr' from settings s where s.org='hq' and s.key='co'),''),
    'tel',  coalesce((select s.value->>'tel'  from settings s where s.org='hq' and s.key='co'),''),
    'team', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then g.name end,
    'rep',  case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 and coalesce(g.kind,'')<>'本部' then nullif(g.rep,'') end)
  from orders o join orgs g on g.id=o.org
  where o.token=p_token and (o.created_at at time zone 'Asia/Tokyo')::date>=public.vendor_from(o.org)
    and not exists (select 1 from vendors v where v.id=o.vendor_id and not v.active)
$$;
revoke execute on function order_issuer(text) from public;
grant execute on function order_issuer(text) to anon, authenticated;

-- 業者ページ（me.html）：会社の名前と、発注書ごとのチームの名前 {name, teams:{発注書のトークン: チーム名}}
create or replace function my_issuer(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when v.id is null then null else jsonb_build_object(
    'name', coalesce((select s.value->>'name' from settings s where s.org='hq' and s.key='co'),''),
    'teams', case when (select count(*) from orgs x where x.active and coalesce(x.kind,'')<>'本部')>1 then
      coalesce((select jsonb_object_agg(o.token, g.name) from orders o join orgs g on g.id=o.org
        where o.vendor_id=v.id and coalesce(g.kind,'')<>'本部' and o.st in ('送付済','承諾','完了','請求済')),'{}'::jsonb)
      else '{}'::jsonb end) end
  from (select id from vendors where token=p_token and active) v
$$;
revoke execute on function my_issuer(text) from public;
grant execute on function my_issuer(text) to anon, authenticated;

-- ---------- 顧客（管理会社）ごとの共通ファイル（2026-12-18）。足すだけ（表1つ・関数6つ） ----------
-- 顧客のページの「ファイル」のタブに置く。フォルダは案件のファイルと同じ一覧（設定 → ファイル・写真）で、
-- 業者・職人に見えるかどうかもフォルダで決まる（file_folder_share）。見えるフォルダのファイルは、その顧客の全部の案件で、
-- 業者ページの案件の詳細に出る。置き場は保存領域 reports の staff/client/<顧客 id>/files/。本体は Edge Function case-photos を通して渡す。
create table if not exists client_files (
  id text primary key default ('KF'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  client_id text not null references clients(id) on delete cascade,
  kind text not null default 'その他',
  name text not null default '',
  path text not null unique,
  size bigint default 0,
  mime text default '',
  share boolean not null default false,
  who text default '',
  created_at timestamptz default now()
);
create index if not exists client_files_client on client_files(client_id);
alter table client_files enable row level security;   -- 表は直接触らせない（下の関数からだけ）

-- スタッフ：顧客の共通ファイルの一覧
create or replace function client_files_list(p_client text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share,'who',f.who,'created_at',f.created_at) order by f.created_at),'[]'::jsonb)
  from client_files f where f.client_id=p_client and my_role() in ('hq','staff','viewer') and (my_role()='hq' or f.org=my_org()) $$;
-- スタッフ：足す（本体は先に保存領域に置く）。足した行の id を返す
create or replace function staff_add_client_file(p_client text, p_kind text, p_name text, p_path text, p_size bigint, p_mime text) returns text
language plpgsql security definer set search_path=public as $$
declare k clients; w text; kd text; nid text;
begin
  if my_role() not in ('hq','staff') then return null; end if;
  select * into k from clients where id=p_client; if not found then return null; end if;
  if my_role()<>'hq' and k.org<>my_org() then return null; end if;
  if p_path is null or p_path not like 'staff/client/'||p_client||'/files/%' then return null; end if;
  kd := coalesce(nullif(p_kind,''),'その他');
  select coalesce(nullif(name,''),email,'スタッフ') into w from profiles where id=auth.uid();
  insert into client_files(org,client_id,kind,name,path,size,mime,share,who)
  values(k.org,k.id,kd,left(coalesce(nullif(p_name,''),'（名前なし）'),200),p_path,coalesce(p_size,0),coalesce(p_mime,''),file_folder_share(org_of(k.org,'file_folders'),kd),coalesce(w,'スタッフ'))
  on conflict (path) do nothing returning id into nid;
  return nid;
end $$;
-- スタッフ：フォルダ・名前を直す（見えるかどうかはフォルダで付け直す）
create or replace function staff_set_client_file(p_id text, p_kind text, p_name text) returns boolean
language plpgsql security definer set search_path=public as $$
declare kd text := coalesce(nullif(p_kind,''),'その他'); n int;
begin
  if my_role() not in ('hq','staff') then return false; end if;
  update client_files f set kind=kd, name=left(coalesce(nullif(p_name,''),'（名前なし）'),200), share=file_folder_share(org_of(f.org,'file_folders'),kd)
   where f.id=p_id and (my_role()='hq' or f.org=my_org());
  get diagnostics n = row_count; return n>0;
end $$;
-- スタッフ：外す。外したファイルの場所を返す（本体は画面から保存領域で消す）
create or replace function staff_del_client_file(p_id text) returns text
language sql security definer set search_path=public as $$
  delete from client_files f where f.id=p_id and my_role() in ('hq','staff') and (my_role()='hq' or f.org=my_org()) returning f.path $$;
-- スタッフ：案件のファイルのタブに「顧客の共通ファイル」として並べる（その案件の顧客の分）
create or replace function case_client_files(p_case text) returns jsonb
language sql security definer stable set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'path',f.path,'size',f.size,'mime',f.mime,'share',f.share) order by f.created_at),'[]'::jsonb)
  from cases c join client_files f on f.client_id=c.client_id
  where c.id=p_case and my_role() in ('hq','staff','viewer') and (my_role()='hq' or c.org=my_org()) $$;
-- 業者ページ：その工程（または "M:<案件 id>"＝メンバーとして見る案件）の顧客の、業者に見せる共通ファイル。場所（path）は返さない
create or replace function my_client_files(p_token text, p_ref text) returns jsonb
language sql security definer stable set search_path=public as $$
  with v as (select id from vendors where token=p_token and active),
  c as (
    select p.case_id from v join procs p on p.vendor_id=v.id and p.id=p_ref where p_ref not like 'M:%'
    union
    select m.case_id from v join case_members m on m.vendor_id=v.id and m.case_id=substr(p_ref,3) where p_ref like 'M:%')
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'name',f.name,'size',f.size,'mime',f.mime) order by f.created_at),'[]'::jsonb)
  from c join cases cs on cs.id=c.case_id join client_files f on f.client_id=cs.client_id and f.share $$;
revoke execute on function client_files_list(text), staff_add_client_file(text,text,text,text,bigint,text), staff_set_client_file(text,text,text), staff_del_client_file(text), case_client_files(text) from public, anon;
grant execute on function client_files_list(text), staff_add_client_file(text,text,text,text,bigint,text), staff_set_client_file(text,text,text), staff_del_client_file(text), case_client_files(text) to authenticated;
revoke execute on function my_client_files(text,text) from public;
grant execute on function my_client_files(text,text) to anon, authenticated;

-- 管理者：フォルダの一覧を保存する（設定 → ファイル・写真）。名前を変えたフォルダは、顧客の共通ファイルも一緒に変え、見えるかどうかを付け直す
--（今までの案件のファイルの分はそのまま。顧客の共通ファイルの2行を足しただけ）
create or replace function staff_save_folders(p_list jsonb, p_renames jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare o text := my_org(); n int;
begin
  if my_role()<>'hq' or jsonb_typeof(p_list)<>'array' then return -1; end if;
  insert into settings(org,key,value) values(o,'file_folders',p_list) on conflict (org,key) do update set value=excluded.value;
  update case_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind
     and not exists(select 1 from cases c, jsonb_array_elements(case when jsonb_typeof(c.folders)='array' then c.folders else '[]'::jsonb end) x where c.id=f.case_id and jsonb_typeof(c.folders)='array' and x->>'n'=f.kind);
  update case_files f set share=case_folder_share(f.case_id,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from case_folder_share(f.case_id,f.kind);
  get diagnostics n = row_count;
  update client_files f set kind=p_renames->>f.kind where org_of(f.org,'file_folders')=o and jsonb_typeof(p_renames)='object' and p_renames ? f.kind;
  update client_files f set share=file_folder_share(o,f.kind) where org_of(f.org,'file_folders')=o and f.share is distinct from file_folder_share(o,f.kind);
  return n;
end $$;

-- 2026-12-16 チームどうしの発注（足すだけ）。あるチームの案件の明細を、ほかのチームに頼む。
--  頼む側：ふつうの発注（orders）に to_org（頼んだチーム）が入る。金額は今までどおり工程の発注金額＝この案件の原価
--  受ける側：頼まれたチームの台帳に案件が1件できる（from_order＝元の発注、from_org＝頼んだチーム）。依頼元は頼んだチームの名前。
--            元の顧客の名前・顧客への販売価格・ほかの行は写さない。受ける側の販売単価＝頼む側の原価の単価
alter table orders add column if not exists to_org text default '';
alter table cases add column if not exists from_order text default '';
alter table cases add column if not exists from_org text default '';
create index if not exists cases_from_order on cases(from_order) where coalesce(from_order,'')<>'';

create or replace function team_order_send(p_order text) returns text
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; c cases%rowtype; nid text; amt bigint; fname text;
begin
  if my_role() not in ('hq','staff') then raise exception '台帳を書ける人だけが頼める'; end if;
  select * into o from orders where id=p_order; if not found then raise exception 'その発注は無い'; end if;
  if my_role()<>'hq' and o.org<>my_org() then raise exception '自分のチームの発注だけ頼める'; end if;
  if coalesce(o.to_org,'')='' or o.to_org=o.org then raise exception '頼むチームが決まっていない'; end if;
  if not exists(select 1 from orgs where id=o.to_org and coalesce(active,true)) then raise exception 'そのチームは無い（または止まっている）'; end if;
  select id into nid from cases where from_order=o.id limit 1;
  if nid is not null then return nid; end if;   -- もう頼んである（2回押しても案件は増やさない）
  select * into c from cases where id=o.case_id; if not found then raise exception '元の案件が無い'; end if;
  select name into fname from orgs where id=o.org;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  nid := 'CT'||substr(replace(gen_random_uuid()::text,'-',''),1,10);
  insert into cases(id,org,client,prop,kind,st,live,ord,sales,kisan,want,plan,addr,key_info,madori,keyx,warr,memo,src,from_order,from_org)
    values (nid,o.to_org,coalesce(fname,''),c.prop,c.kind,'受注',true,'未',amt,o.start_date,coalesce(o.end_date,o.start_date),coalesce(o.end_date,o.start_date),
            c.addr,c.key_info,c.madori,c.keyx,c.warr,coalesce(o.memo,''),'チームから',o.id,o.org);
  insert into lines(id,org,case_id,no,name,spec,qty,unit,sell,price,kind,memo,src)
    select 'LT'||substr(replace(gen_random_uuid()::text,'-',''),1,12), o.to_org, nid, row_number() over (order by l.no nulls last, l.id),
           l.name, l.spec, coalesce(l.cost_qty,l.qty), coalesce(nullif(l.cost_unit,''),l.unit), coalesce(l.price,0), 0, coalesce(o.kind,l.kind), '', 'チームから'
    from lines l where l.order_id=o.id and not coalesce(l.cut,false);
  return nid;
end $$;
revoke execute on function team_order_send(text) from public, anon;
grant execute on function team_order_send(text) to authenticated;

-- 受けたチームが完工にしたら、頼んだ側の発注を「完了」にする（完工を取り消したら「送付済」に戻す）
create or replace function team_order_done() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.from_order,'')='' then return new; end if;
  if new.done is not null and old.done is null then
    update orders set st='完了' where id=new.from_order and st<>'完了';
    update procs set prog='完了' where order_id=new.from_order and coalesce(prog,'')<>'完了';
  elsif new.done is null and old.done is not null then
    update orders set st='送付済' where id=new.from_order and st='完了';
    update procs set prog='' where order_id=new.from_order and prog='完了';
  end if;
  return new;
end $$;
drop trigger if exists team_order_done_t on cases;
create trigger team_order_done_t after update of done on cases for each row execute function team_order_done();

-- 2026-12-17 月末の精算書（足すだけ）。チームごと・月ごとに、本部とチームのあいだでやり取りする額を、データベースの1か所で計算する。
--  数える月＝案件を完工にした月（cases.done）。金額は税抜。
--  ① 自分の顧客の売上（チームから頼まれた案件は入れない）  ② 本部から頼まれた仕事  ③ ほかのチームから頼まれた仕事
--  ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）  ⑤ 本部が代わりに払った業者代（下書きの発注・チームに頼んだ分・チームが払う業者は入れない）
--  ⑥ 本部の取り分＝①×チームの率（orgs.rate）。 差し引き＝①＋②＋③−④−⑤−⑥
--  頼んだ／頼まれた仕事の金額は、どちらの側でも「頼んだ側の発注金額」を使う（片方だけ直しても食い違わない）
create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  -- ① 自分の顧客の売上
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'client',x.client,'prop',x.prop,'done',x.done,'amt',x.amt) order by x.done,x.id),'[]'), coalesce(sum(x.amt),0)
    into a, s1 from (select cs.id,cs.client,cs.prop,cs.done,(coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint amt from cases cs
      where cs.org=p_org and coalesce(cs.from_order,'')='' and to_char(cs.done,'YYYY-MM')=p_month) x;
  -- ②③ 頼まれた仕事（金額は頼んだ側の発注金額）
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org='hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org='hq'),0),
         coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org<>'hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org<>'hq'),0)
    into b, s2, c, s3 from (select cs.id,cs.from_org,cs.prop,cs.done,od.no,coalesce(od.kind,'') naiyo,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from cases cs join orders od on od.id=cs.from_order
      where cs.org=p_org and coalesce(cs.from_order,'')<>'' and to_char(cs.done,'YYYY-MM')=p_month) x;
  -- ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）
  select coalesce(jsonb_agg(jsonb_build_object('to',x.to_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.no),'[]'), coalesce(sum(x.amt),0)
    into d, s4 from (select od.to_org,od.no,mine.prop,coalesce(od.kind,'') naiyo,rc.done,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
      where od.org=p_org and coalesce(od.to_org,'')<>'' and to_char(rc.done,'YYYY-MM')=p_month) x;
  -- ⑤ 本部が代わりに払った業者代／参考：チームが払う業者への発注
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by=''),'[]'),
         coalesce(sum(x.amt) filter (where x.pay_by=''),0),
         coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by<>''),'[]')
    into e, s5, r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt,coalesce(v.pay_by,'') pay_by
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        left join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',s1+s2+s3-s4-s5-s6);
end $$;
revoke execute on function team_settle(text,text) from public, anon;
grant execute on function team_settle(text,text) to authenticated;

-- 月の締め：本部の管理者が「この月を締める」を押したときの控え。締めたあとは、案件を直しても精算書の数字は変わらない
create table if not exists team_settles (
  org text not null references orgs(id),
  month text not null,
  data jsonb not null,
  closed_by text default '',
  closed_at timestamptz default now(),
  primary key (org, month)
);
alter table team_settles enable row level security;
drop policy if exists sel_team_settles on team_settles; create policy sel_team_settles on team_settles for select using (my_role()='hq' or (my_role() in ('staff','viewer') and org=my_org()));
revoke all on team_settles from anon, public;
grant select on team_settles to authenticated;
create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;
revoke execute on function team_settle_close(text,text,boolean) from public, anon;
grant execute on function team_settle_close(text,text,boolean) to authenticated;

-- 画面が読む口：締めてあれば控え、まだなら今の計算
create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;
revoke execute on function team_settle_view(text,text) from public, anon;
grant execute on function team_settle_view(text,text) to authenticated;

-- ===== 2026-12-18 請求書を支払に使う口座ごとに分ける（migration 20261218a_pay_acct） =====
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

-- ====================================================================
-- 2026-12-19 業者・顧客を番号でつなぐ 3段目の 3-2：支払済み・休みの予定・入金の記録。関数の置き換えだけ（表・データは変えない）
--  この3つの表は「名前と月」が行の見出し。名前を変える前の画面のままの人が、前の名前で金額（休みの日）を入れたとき、
--  今の名前の行に入るようにする（前の名前の行に金額が取り残されて、支払・入金の画面から見えなくなるのを防ぐ）。
--  金額 0・休みなしの書き込みは直さない：古い版の画面は、名前を変えたあと前の名前の行を 0 で片付けるので、直すと今の行の金額が消える
create or replace function link_vendor_id() returns trigger language plpgsql security definer set search_path = public as $$
declare vid text; vnm text; keep boolean := false;
begin
  if coalesce(new.who,'')='' then new.vendor_id := null; return new; end if;
  select v.id into vid from vendors v where v.name=new.who limit 1;
  if vid is null then   -- 今の名前に無い：前の名前なら、その業者の番号を付けて、名前を今の名前に直す
    if tg_table_name='payments' then keep := coalesce((to_jsonb(new)->>'amount')::numeric,0)=0;
    elsif tg_table_name='days_off' then keep := coalesce(jsonb_array_length(to_jsonb(new)->'days'),0)=0 and coalesce(jsonb_array_length(to_jsonb(new)->'req'),0)=0;
    end if;
    if not keep then
      select v.id, v.name into vid, vnm from vendor_names a join vendors v on v.id=a.vendor_id where a.name=new.who limit 1;
      if vid is not null then new.who := vnm; end if;
    end if;
  end if;
  new.vendor_id := vid;
  return new;
end $$;
create or replace function link_client_id() returns trigger language plpgsql security definer set search_path = public as $$
declare cid text; cnm text;
begin
  if coalesce(new.client,'')='' then new.client_id := null; return new; end if;
  select c.id into cid from clients c where c.name=new.client and c.org=new.org limit 1;
  if cid is null and not (tg_table_name='receipts' and coalesce((to_jsonb(new)->>'amount')::numeric,0)=0) then
    select c.id, c.name into cid, cnm from client_names a join clients c on c.id=a.client_id where a.name=new.client and c.org=new.org limit 1;
    if cid is not null then new.client := cnm; end if;
  end if;
  new.client_id := cid;
  return new;
end $$;
revoke execute on function link_vendor_id(), link_client_id() from public, anon, authenticated;

-- ===== 2026-12-19 精算書に振込済みの印（migration 20261219a_settle_paid） =====
-- 2026-12-19 精算書に「振込済み」の印（足すだけ）
--  ・締めた月にだけ付けられる（金額が動かないように）。印がある間は、締めを取り消せない
--  ・本部の管理者だけが付ける・外す。チームの人は見るだけ
alter table team_settles add column if not exists paid_date date;
alter table team_settles add column if not exists paid_by text default '';

create or replace function team_settle_paid(p_org text, p_month text, p_date date) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが付けられる'; end if;
  update team_settles set paid_date=p_date, paid_by=case when p_date is null then '' else coalesce((select name from profiles where id=auth.uid()),'') end
    where org=p_org and month=p_month;
  if not found then raise exception '先にこの月を締めてください'; end if;
  return true;
end $$;
revoke execute on function team_settle_paid(text,text,date) from public, anon;
grant execute on function team_settle_paid(text,text,date) to authenticated;

create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then
    if exists(select 1 from team_settles where org=p_org and month=p_month and paid_date is not null) then raise exception '振込済みの印を先に取り消してください'; end if;
    delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;

create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'paid_date',t.paid_date,'paid_by',coalesce(t.paid_by,''),'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;

-- 2026-12-22 協力業者を、本部が付けたチームにだけ見せる（足すだけ）
--  vendors.teams：この業者を使えるチーム（orgs.id をカンマ区切り。例：fc_a,fc_b）。'*'＝全チーム。空＝本部だけに見える
--  12/2 の決まり（全チーム共通で、本部が止める業者だけ止める）から変えた（2026-12-22 北村さん）
alter table vendors add column if not exists teams text not null default '';
-- 自分のチームの工程・発注・明細に、もう入っている業者か。チームを外しても、これまでの記録の税・支払の表示が崩れないように読めるままにする
create or replace function vendor_used_by_me(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from procs where vendor_id=p_id and org=my_org()) or exists(select 1 from orders where vendor_id=p_id and org=my_org())
      or exists(select 1 from lines where vendor_id=p_id and org=my_org()) $$;
-- 単価表の業者の名前が、自分に見える業者か（空＝業者を決めていない単価、名簿に無い名前は見える）
create or replace function vendor_name_ok(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_who,'')='' or my_org()='hq'
      or not exists(select 1 from vendors where name=p_who)
      or exists(select 1 from vendors where name=p_who and (teams='*' or my_org()=any(string_to_array(teams,',')) or vendor_used_by_me(id))) $$;
revoke execute on function vendor_used_by_me(text), vendor_name_ok(text) from public, anon;
grant execute on function vendor_used_by_me(text), vendor_name_ok(text) to authenticated;
drop policy if exists sel_vendors on vendors; create policy sel_vendors on vendors for select using (my_role()='hq' or (my_role() in ('staff','viewer')
  and (my_org()='hq' or teams='*' or my_org()=any(string_to_array(teams,',')) or vendor_used_by_me(id))));
drop policy if exists sel_prices on prices; create policy sel_prices on prices for select using (my_role()='hq' or (my_role() in ('staff','viewer') and (org=my_org() or vendor_name_ok(who))));
-- 職人の休み（days_off。会社で1つ＝本部の行）：チームの人は、自分のチームで使える業者の分だけ読める。よそのチームの職人の休みは読めない
create or replace function vendor_mine(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from vendors where name=p_who and (teams='*' or my_org()=any(string_to_array(teams,',')))) $$;
revoke execute on function vendor_mine(text) from public, anon;
grant execute on function vendor_mine(text) to authenticated;
drop policy if exists sel_days_off on days_off; create policy sel_days_off on days_off for select using (my_role()='hq' or org=my_org() or (my_role() in ('staff','viewer') and org='hq' and vendor_mine(who)));
-- 予定を管理するチーム（2026-12-24 北村さん「協力業者1に対してチーム1」）：sched＝予定を管理する、sched_org＝そのチーム（空＝本部）。1人の職人に1つのチームだけ
alter table vendors add column if not exists sched_org text not null default '';
-- 休みを入れる・直すのは、その職人の予定を管理しているチームだけ
create or replace function vendor_sched_mine(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from vendors where name=p_who and sched and sched_org=my_org()) $$;
revoke execute on function vendor_sched_mine(text) from public, anon;
grant execute on function vendor_sched_mine(text) to authenticated;
drop policy if exists ins_days_off on days_off; create policy ins_days_off on days_off for insert with check (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_sched_mine(who)))));
drop policy if exists upd_days_off on days_off; create policy upd_days_off on days_off for update using (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_sched_mine(who)))));
-- チームが、予定を管理する職人を選ぶ・外す（業者の行はチームの人には直せないので、ここだけ関数で書く）。ほかのチームが管理している人は選べない
create or replace function vendor_sched_set(p_org text, p_add text[], p_del text[]) returns void
language plpgsql security definer set search_path = public as $$
declare x text;
begin
  if not coalesce(my_role()='hq' or (my_role()='staff' and my_org() in ('hq',p_org)),false) then raise exception '自分のチームの分だけ選べる'; end if;
  if p_org='hq' or not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  perform 1 from vendors where id=any(coalesce(p_add,'{}')||coalesce(p_del,'{}')) order by id for update;
  select string_agg(name,'・') into x from vendors where id=any(coalesce(p_add,'{}')) and sched and sched_org<>p_org;
  if x is not null then raise exception '%は、ほかのチームが管理している', x; end if;
  select string_agg(name,'・') into x from vendors where id=any(coalesce(p_add,'{}')) and (active is false or not (teams='*' or p_org=any(string_to_array(teams,','))));
  if x is not null then raise exception '%は、このチームでは使えない', x; end if;
  update vendors set sched=true, sched_org=p_org where id=any(coalesce(p_add,'{}'));
  update vendors set sched=false, sched_org='' where id=any(coalesce(p_del,'{}')) and sched and sched_org=p_org;
end $$;
revoke execute on function vendor_sched_set(text,text[],text[]) from public, anon;
grant execute on function vendor_sched_set(text,text[],text[]) to authenticated;
-- 2026-12-22 使い始めの日を、精算にも効かせる（関数の差し替えだけ。データは変えない）
--  ① 使い始めの日（設定 vendor_from）は、チームに設定が無ければ本部の設定を使う。
--     案件をチームへ移したあと、チームの行では「設定なし＝全部出す」になっていた
--  ② 精算書（team_settle）は、使い始めの日より前に作った案件を数えない（台帳の画面で隠しているのと同じ）。締めた月の控えはそのまま
create or replace function vendor_from(p_org text) returns date
language sql stable set search_path=public as $$
  select coalesce((select nullif(value#>>'{}','')::date from settings where org=p_org and key='vendor_from'),
                  (select nullif(value#>>'{}','')::date from settings where org='hq' and key='vendor_from'), '-infinity'::date) $$;
create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint;
  vf date := vendor_from(p_org);   -- 使い始めの日：これより前に作った案件は数えない（台帳の画面で隠しているのと同じ）
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  -- ① 自分の顧客の売上
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'client',x.client,'prop',x.prop,'done',x.done,'amt',x.amt) order by x.done,x.id),'[]'), coalesce(sum(x.amt),0)
    into a, s1 from (select cs.id,cs.client,cs.prop,cs.done,(coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint amt from cases cs
      where cs.org=p_org and coalesce(cs.from_order,'')='' and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ②③ 頼まれた仕事（金額は頼んだ側の発注金額）
  select coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org='hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org='hq'),0),
         coalesce(jsonb_agg(jsonb_build_object('case',x.id,'from',x.from_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.id) filter (where x.from_org<>'hq'),'[]'),
         coalesce(sum(x.amt) filter (where x.from_org<>'hq'),0)
    into b, s2, c, s3 from (select cs.id,cs.from_org,cs.prop,cs.done,od.no,coalesce(od.kind,'') naiyo,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from cases cs join orders od on od.id=cs.from_order
      where cs.org=p_org and coalesce(cs.from_order,'')<>'' and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ④ ほかのチームに頼んだ仕事（受けたチームが完工にした月）
  select coalesce(jsonb_agg(jsonb_build_object('to',x.to_org,'no',x.no,'prop',x.prop,'naiyo',x.naiyo,'done',x.done,'amt',x.amt) order by x.done,x.no),'[]'), coalesce(sum(x.amt),0)
    into d, s4 from (select od.to_org,od.no,mine.prop,coalesce(od.kind,'') naiyo,rc.done,
        coalesce((select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=od.id),0)::bigint amt
      from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
      where od.org=p_org and coalesce(od.to_org,'')<>'' and to_char(rc.done,'YYYY-MM')=p_month and (mine.created_at at time zone 'Asia/Tokyo')::date>=vf) x;
  -- ⑤ 本部が代わりに払った業者代／参考：チームが払う業者への発注
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by=''),'[]'),
         coalesce(sum(x.amt) filter (where x.pay_by=''),0),
         coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who) filter (where x.pay_by<>''),'[]')
    into e, s5, r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt,coalesce(v.pay_by,'') pay_by
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        left join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',s1+s2+s3-s4-s5-s6);
end $$;

-- ====================================================================
-- 2026-12-23 業者の請求書・支払明細書を、会社の側で取り消す（支払済みになる前だけ）。関数と、変更の記録（audit）を付ける仕組みを足すだけ（表は変えない）
-- 載っていた完了報告を「まだ請求していない」に戻してから、請求書の行を消す。消した中身は変更の記録（audit）に残る
create or replace function cancel_invoice(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare i invoices%rowtype; k int;
begin
  if not coalesce(my_role()='hq' or (my_role()='staff' and my_org()='hq'),false) then raise exception '本部の人だけが取り消せる'; end if;
  select * into i from invoices where id=p_id for update;
  if not found then raise exception 'この請求書は、もう無い'; end if;
  if i.st='支払済' then raise exception '支払済みのものは取り消せない'; end if;
  update reports set invoice_id='' where invoice_id=p_id; get diagnostics k = row_count;
  delete from invoices where id=p_id;
  return k;
end $$;
revoke execute on function cancel_invoice(text) from public, anon;
grant execute on function cancel_invoice(text) to authenticated;
-- 請求書・支払明細書の変更（支払済み・取り消し・削除）を、だれが・いつ、と一緒に記録に残す
drop trigger if exists audit_invoices on invoices;
create trigger audit_invoices after insert or update or delete on invoices for each row execute function audit_row();

-- ====================================================================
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

-- ====================================================================
-- 2026-12-24 チーム（本部＋A〜D）で使い始める前の直し。足すだけ（列・表・関数・トリガー・行ごとの決まり。消さない・型は変えない）
--  先に 20261222a_vendor_teams.sql と 20261223b_cancel_keep.sql を適用しておく
--  1) 本部の人（管理者と、本部の所属のスタッフ・閲覧だけの人）は全チームを読める。本部のスタッフは全チームを書ける
--  2) 所属（org）は「移す」の関数だけが変える。古い画面からの保存で、案件だけ前のチームへ戻らない
--  3) チームどうしの発注：決めた金額を控える・金額が変わった／追加／受けられない／取り消し を相手に伝える・頼まれた印を守る・消せない
--  4) 精算書：締めた分を控えて、二重に数えない。締めた月に入らなかった分は、次の締めていない月に「前の月の分」として出す
--  5) 「チームが払う」業者の請求書は、そのチームの分にする（本部の支払・振込に出さない）
--  6) チームの人が、自分のチームの完了報告が請求済み・支払済みかを読める
--  7) 写真・ファイルの保存領域を、チームごとに仕切る
--  8) 案件1件を別のチームへ移す

-- ---------- 1) 本部の人 ----------
create or replace function is_hq() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role()='hq' or (my_role()='staff' and my_org()='hq'), false) $$;
create or replace function sees_all() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role()='hq' or (my_role() in ('staff','viewer') and my_org()='hq'), false) $$;
revoke execute on function is_hq(), sees_all() from public, anon;
grant execute on function is_hq(), sees_all() to authenticated;
do $$ declare t text; begin
  foreach t in array array['cases','procs','lines','orders','clients','receipts','reports','invoices','bills','afters','mats','photos','payments','inbox'] loop
    execute format('drop policy if exists sel_%1$s on %1$I; create policy sel_%1$s on %1$I for select using (sees_all() or org=my_org())', t);
    execute format('drop policy if exists ins_%1$s on %1$I; create policy ins_%1$s on %1$I for insert with check (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
    execute format('drop policy if exists upd_%1$s on %1$I; create policy upd_%1$s on %1$I for update using (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
    execute format('drop policy if exists del_%1$s on %1$I; create policy del_%1$s on %1$I for delete using (is_hq() or (my_role()=''staff'' and org=my_org()))', t);
  end loop;
  foreach t in array array['notify_log','vendor_push'] loop
    execute format('drop policy if exists sel_%1$s on %1$I; create policy sel_%1$s on %1$I for select using (sees_all() or org=my_org())', t);
  end loop;
end $$;

-- ---------- 2) 所属は「移す」の関数だけが変える ----------
-- 台帳の画面からの保存（ログインしている人）では、行の所属を変えない。顧客を別のチームへ移したあと、古い画面のまま直しても、案件だけ前のチームへ戻らない
create or replace function team_sys() returns boolean language sql stable as $$ select coalesce(current_setting('app.team_sys', true),'')='1' $$;
create or replace function org_keep() returns trigger language plpgsql set search_path = public as $$
begin
  if new.org is distinct from old.org and auth.uid() is not null and not team_sys() then new.org := old.org; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['cases','procs','lines','orders','clients','reports','invoices','bills','afters','mats','photos'] loop
    execute format('drop trigger if exists org_keep on %1$I; create trigger org_keep before update on %1$I for each row execute function org_keep()', t);
  end loop;
end $$;
create or replace function move_cases_org(p_ids text[], p_org text, p_dry boolean) returns int
language plpgsql security definer set search_path = public as $$
declare t text; n int; tot int := 0;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if not p_dry then perform set_config('app.team_sys','1',true); end if;
  for t in select * from org_case_tables() loop
    execute format('select count(*) from %I where case_id = any($1) and org<>$2', t) into n using p_ids, p_org;
    tot := tot + n;
    if not p_dry and n>0 then execute format('update %I set org=$2 where case_id = any($1) and org<>$2', t) using p_ids, p_org; end if;
  end loop;
  if not p_dry then update cases set org=p_org where id = any(p_ids) and org<>p_org; perform set_config('app.team_sys','',true); end if;
  return tot;
end $$;
create or replace function move_client_org(p_client text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl clients%rowtype; ids text[]; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into cl from clients where id=p_client; if not found then raise exception 'その顧客は無い'; end if;
  if not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  if cl.org=p_org then return jsonb_build_object('cases',0,'live',0,'rows',0,'bills',0,'recv',0); end if;
  if exists(select 1 from clients where org=p_org and name=cl.name) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=cl.org and (client_id=cl.id or (coalesce(client_id,'')='' and client=cl.name));
  select count(*) into nb from bills where org=cl.org and (client_id=cl.id or client=cl.name);
  select count(*) into nr from receipts where org=cl.org and (client_id=cl.id or client=cl.name);
  if not p_dry then perform set_config('app.team_sys','1',true); update clients set org=p_org where id=cl.id; end if;
  rows := move_cases_org(ids, p_org, p_dry);
  if not p_dry then
    perform set_config('app.team_sys','1',true);
    update bills set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name);
    update receipts r set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name)
      and not exists(select 1 from receipts x where x.org=p_org and x.client=r.client and x.month=r.month);
    perform set_config('app.team_sys','',true);
  end if;
  return jsonb_build_object('cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
create or replace function move_org_all(p_from text, p_to text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids text[]; nc int; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if p_from=p_to then raise exception '同じところへは移せない'; end if;
  if not exists(select 1 from orgs where id=p_to) then raise exception 'そのチームは無い'; end if;
  if exists(select 1 from clients a join clients b on b.name=a.name and b.org=p_to where a.org=p_from) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=p_from;
  select count(*) into nc from clients where org=p_from;
  select count(*) into nb from bills where org=p_from;
  select count(*) into nr from receipts where org=p_from;
  if not p_dry then perform set_config('app.team_sys','1',true); update clients set org=p_to where org=p_from; end if;
  rows := move_cases_org(ids, p_to, p_dry);
  if not p_dry then
    perform set_config('app.team_sys','1',true);
    update bills set org=p_to where org=p_from;
    update receipts r set org=p_to where org=p_from and not exists(select 1 from receipts x where x.org=p_to and x.client=r.client and x.month=r.month);
    perform set_config('app.team_sys','',true);
  end if;
  return jsonb_build_object('clients',nc,'cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;

-- ---------- 8) 案件1件を別のチームへ移す（本部の管理者だけ。間違えて本部や別のチームに立てた案件を直す） ----------
--  チームどうしの発注がある案件・請求書に載せた案件・締めた精算に入った案件は移さない。顧客の登録は移さない（移す先に同じ名前の顧客がいれば、そこにつながる）
create or replace function move_case_org(p_case text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cases%rowtype; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into c from cases where id=p_case; if not found then raise exception 'その案件は無い'; end if;
  if not exists(select 1 from orgs where id=p_org and coalesce(active,true)) then raise exception 'そのチームは無い'; end if;
  if c.org=p_org then raise exception 'もうそのチームに入っている'; end if;
  if coalesce(c.from_order,'')<>'' then raise exception 'ほかのチームから頼まれた案件は移せない'; end if;
  if exists(select 1 from orders o where o.case_id=c.id and coalesce(o.to_org,'')<>'' and o.st<>'取り消し') then raise exception 'ほかのチームに頼んである案件は移せない'; end if;
  if exists(select 1 from bills b, jsonb_array_elements(case when jsonb_typeof(b.items)='array' then b.items else '[]'::jsonb end) x where b.org=c.org and x->>'case_id'=c.id) then raise exception '請求書に載せた案件は移せない（顧客ごと移してください）'; end if;
  if exists(select 1 from team_settle_marks k where (k.kind='own' and k.ref=c.id) or (k.kind='vendor' and k.ref in (select id from procs where case_id=c.id))) then raise exception '締めた精算書に入っている案件は移せない'; end if;
  rows := move_cases_org(array[c.id], p_org, p_dry);
  return jsonb_build_object('rows',rows,'client_there',exists(select 1 from clients where org=p_org and name=c.client));
end $$;
revoke execute on function move_case_org(text,text,boolean) from public, anon;
grant execute on function move_case_org(text,text,boolean) to authenticated;

-- ---------- 3) チームどうしの発注 ----------
alter table orders add column if not exists team_amt bigint;                      -- 頼んだときの金額（税抜）。受けたチームが「金額の変更を確かめた」ときに、今の金額に直る。空＝昔の分（工程の発注金額を使う）
alter table orders add column if not exists team_add bigint not null default 0;   -- 受けたチームの追加のうち、頼んだ側が認めた額（税抜）
alter table orders add column if not exists team_note jsonb;                      -- 受けたチームの「受けられない」の返事 {at, by, note}
-- 精算で使う金額＝決めた金額＋認めた追加
create or replace function team_order_amt(p_order text) returns bigint language sql stable security definer set search_path = public as $$
  select (coalesce(o.team_amt,(select sum(coalesce(pr.amt,0)) from procs pr where pr.order_id=o.id),0)+coalesce(o.team_add,0))::bigint from orders o where o.id=p_order $$;
revoke execute on function team_order_amt(text) from public, anon, authenticated;

create or replace function team_order_send(p_order text) returns text
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; c cases%rowtype; nid text; amt bigint; fname text;
begin
  if my_role() not in ('hq','staff') then raise exception '台帳を書ける人だけが頼める'; end if;
  select * into o from orders where id=p_order; if not found then raise exception 'その発注は無い'; end if;
  if not is_hq() and o.org<>my_org() then raise exception '自分のチームの発注だけ頼める'; end if;
  if coalesce(o.to_org,'')='' or o.to_org=o.org then raise exception '頼むチームが決まっていない'; end if;
  if not exists(select 1 from orgs where id=o.to_org and coalesce(active,true)) then raise exception 'そのチームは無い（または止まっている）'; end if;
  select id into nid from cases where from_order=o.id limit 1;
  if nid is not null then return nid; end if;   -- もう頼んである（2回押しても案件は増やさない）
  select * into c from cases where id=o.case_id; if not found then raise exception '元の案件が無い'; end if;
  select name into fname from orgs where id=o.org;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  nid := 'N'||next_case_no()||'-t'||substr(replace(gen_random_uuid()::text,'-',''),1,6);   -- ほかの案件と同じ並びの番号（案件No が出る）
  perform set_config('app.team_sys','1',true);
  insert into cases(id,org,client,prop,kind,st,live,ord,sales,work_start,want,plan,addr,key_info,madori,keyx,warr,memo,src,from_order,from_org)
    values (nid,o.to_org,coalesce(fname,''),c.prop,c.kind,'受注',true,'未',amt,o.start_date,coalesce(o.end_date,o.start_date),coalesce(o.end_date,o.start_date),
            c.addr,c.key_info,c.madori,c.keyx,c.warr,coalesce(o.memo,''),'チームから',o.id,o.org);
  perform set_config('app.team_sys','',true);
  insert into lines(id,org,case_id,no,name,spec,qty,unit,sell,price,kind,memo,src)
    select 'LT'||substr(replace(gen_random_uuid()::text,'-',''),1,12), o.to_org, nid, row_number() over (order by l.no nulls last, l.id),
           l.name, l.spec, coalesce(l.cost_qty,l.qty), coalesce(nullif(l.cost_unit,''),l.unit), coalesce(l.price,0), 0, coalesce(o.kind,l.kind), '', 'チームから'
    from lines l where l.order_id=o.id and not coalesce(l.cut,false);
  update orders set team_amt=amt, team_note=null where id=o.id;
  return nid;
end $$;

-- 頼まれた印（どの発注から・どのチームから）と、頼まれた案件の売上は、台帳の画面からは変えられない（本部の人だけ直せる）。売上は「金額の変更を確かめた」で変わる
create or replace function case_team_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() or auth.uid() is null or is_hq() then return new; end if;
  if tg_op='INSERT' then new.from_order := ''; new.from_org := ''; return new; end if;
  new.from_order := old.from_order; new.from_org := old.from_org;
  if coalesce(old.from_order,'')<>'' then new.sales := old.sales; end if;
  return new;
end $$;
drop trigger if exists case_team_guard on cases;
create trigger case_team_guard before insert or update on cases for each row execute function case_team_guard();

-- チームどうしの発注がつながっている案件・発注は消せない（片方だけ消えると、精算から金額が消える）。頼んだ側が発注を取り消す（印で残る）と、受けた側は案件を消せる
create or replace function case_team_del() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() then return old; end if;
  if coalesce(old.from_order,'')<>'' and exists(select 1 from orders o where o.id=old.from_order and o.st<>'取り消し') then
    raise exception 'ほかのチームから頼まれた案件は消せない（頼んだチームが発注を取り消すと、消せるようになる）'; end if;
  if exists(select 1 from orders o join cases rc on rc.from_order=o.id where o.case_id=old.id and coalesce(o.to_org,'')<>'' and o.st<>'取り消し') then
    raise exception 'ほかのチームに頼んである案件は消せない（先に、頼んだ発注を取り消す）'; end if;
  return old;
end $$;
drop trigger if exists case_team_del on cases;
create trigger case_team_del before delete on cases for each row execute function case_team_del();
create or replace function order_team_del() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if team_sys() or coalesce(old.to_org,'')='' or old.st='取り消し' then return old; end if;
  if exists(select 1 from cases rc where rc.from_order=old.id) then raise exception 'ほかのチームに頼んだ発注は消せない（取り消すと、印を付けて残る）'; end if;
  return old;
end $$;
drop trigger if exists order_team_del on orders;
create trigger order_team_del before delete on orders for each row execute function order_team_del();
revoke execute on function org_keep(), case_team_guard(), case_team_del(), order_team_del() from public, anon, authenticated;

-- つながりの今の状態（頼んだ側・受けた側の両方が読む）：金額が変わった／追加の申請／受けられない／取り消し
create or replace function team_links(p_org text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('order',o.id,'no',o.no,'org',o.org,'to',o.to_org,'st',o.st,'cancelled_at',o.cancelled_at,'case',o.case_id,
        'rcase',rc.id,'rdone',rc.done,'now',x.now,'amt',coalesce(o.team_amt,x.now),'add',coalesce(o.team_add,0),'add_req',coalesce(rc.add_amt,0),'decl',o.team_note))
    from orders o left join cases rc on rc.from_order=o.id
      cross join lateral (select coalesce(sum(coalesce(pr.amt,0)),0)::bigint now from procs pr where pr.order_id=o.id) x
    where coalesce(o.to_org,'')<>'' and ((p_org='*' and sees_all()) or o.org=p_org or o.to_org=p_org)),'[]'::jsonb) end $$;
-- 受けたチーム：頼んだ側が変えた金額を確かめて受ける（決めた金額と、自分の案件の売上が、今の金額になる）
create or replace function team_order_agree(p_order text) returns bigint
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; amt bigint;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.to_org),false) then raise exception '受けたチームの人だけが確かめられる'; end if;
  if o.st='取り消し' then raise exception 'この発注は取り消されている'; end if;
  select coalesce(sum(coalesce(pr.amt,0)),0) into amt from procs pr where pr.order_id=o.id;
  update orders set team_amt=amt where id=o.id;
  perform set_config('app.team_sys','1',true);
  update cases set sales=amt where from_order=o.id;
  perform set_config('app.team_sys','',true);
  return amt;
end $$;
-- 頼んだチーム：受けたチームの追加を認める（精算と、自分の案件の原価に入る）
create or replace function team_order_add_ok(p_order text) returns bigint
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; a bigint;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.org),false) then raise exception '頼んだチームの人だけが認められる'; end if;
  if o.st='取り消し' then raise exception 'この発注は取り消されている'; end if;
  select coalesce(rc.add_amt,0) into a from cases rc where rc.from_order=o.id; if not found then raise exception '受けたチームの案件が無い'; end if;
  update orders set team_add=a where id=o.id;
  return a;
end $$;
-- 受けたチーム：受けられないと返事をする（p_on=false で取り下げる）。発注は取り消さない。頼んだ側が見て、取り消すか決める
create or replace function team_order_decline(p_order text, p_note text, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where id=p_order and coalesce(to_org,'')<>''; if not found then raise exception 'その発注は無い'; end if;
  if not coalesce(is_hq() or (my_role()='staff' and my_org()=o.to_org),false) then raise exception '受けたチームの人だけが返事できる'; end if;
  if exists(select 1 from cases rc where rc.from_order=o.id and rc.done is not null) then raise exception '完工にした案件は、受けられないにできない'; end if;
  update orders set team_note=case when p_on then jsonb_build_object('at',now(),'by',me_name(),'note',left(btrim(coalesce(p_note,'')),300)) end where id=o.id;
  return true;
end $$;
revoke execute on function team_links(text), team_order_agree(text), team_order_add_ok(text), team_order_decline(text,text,boolean) from public, anon;
grant execute on function team_links(text), team_order_agree(text), team_order_add_ok(text), team_order_decline(text,text,boolean) to authenticated;

-- 頼んだ側の案件の原価：認めた追加も入れる（計算は今までどおり case_money の1か所）
create or replace view case_money with (security_invoker = true) as
select c.id, c.org, c.client, c.client_id, c.prop, c.st, c.live,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0))::bigint as sales,
  (coalesce(p.amt,0)+coalesce(ta.amt,0))::bigint as cost_order,
  coalesce(m.amt,0)::bigint as cost_mat,
  (coalesce(p.amt,0)+coalesce(ta.amt,0)+coalesce(m.amt,0))::bigint as cost,
  (coalesce(c.sales,0)+coalesce(c.add_amt,0)-coalesce(p.amt,0)-coalesce(ta.amt,0)-coalesce(m.amt,0))::bigint as gross,
  c.done, c.plan,
  coalesce(to_char(coalesce(c.done,c.plan),'YYYY-MM'),'') as month_done,
  coalesce(c.bill,'') as month_bill,
  coalesce(p.plan,0)::bigint as cost_plan
from cases c
left join lateral (select sum(coalesce(pr.amt,0)) filter (where o.id is null) as amt, sum(coalesce(pr.amt,0)) filter (where o.id is not null) as plan
    from procs pr left join orders o on o.id=pr.order_id and coalesce(pr.order_id,'')<>'' and o.st='下書き' where pr.case_id=c.id) p on true
left join lateral (select sum(coalesce(o2.team_add,0)) as amt from orders o2 where o2.case_id=c.id and coalesce(o2.to_org,'')<>'' and o2.st<>'取り消し') ta on true
left join lateral (select sum(floor(coalesce(qty,0)*coalesce(price,0)+0.5)) as amt from mats where case_id=c.id and bought_date is not null) m on true;
revoke all on case_money from anon, public;
grant select on case_money to authenticated;

-- ---------- 4) 精算書 ----------
-- 締めたときに「どの案件・発注・工程を、いくらで数えたか」を控える。一度数えた分は、完了日を直しても・顧客を別のチームへ移しても、もう一度数えない
create table if not exists team_settle_marks (
  org text not null, month text not null, kind text not null, ref text not null, amt bigint not null default 0,
  primary key (org, month, kind, ref));
alter table team_settle_marks add column if not exists created_at timestamptz not null default now();
create index if not exists team_settle_marks_ref on team_settle_marks(kind, ref);
alter table team_settle_marks enable row level security;
revoke all on team_settle_marks from anon, public, authenticated;
-- その月から数えて、まだ締めていない最初の月
create or replace function settle_month(p_org text, p_month text) returns text language plpgsql stable security definer set search_path = public as $$
declare m text := p_month; i int := 0;
begin
  while i<120 and exists(select 1 from team_settles where org=p_org and month=m) loop
    m := to_char(to_date(m||'-01','YYYY-MM-DD')+interval '1 month','YYYY-MM'); i := i+1;
  end loop;
  return m;
end $$;
-- 数える元（チームの全部の月）。kind：own＝自分の顧客の売上／from＝頼まれた仕事／to＝頼んだ仕事／vendor＝本部が払う業者代。nat＝完工にした月
create or replace function team_settle_items(p_org text) returns table(kind text, ref text, nat text, amt bigint, info jsonb)
language sql stable security definer set search_path = public as $$
  select 'own', cs.id, to_char(cs.done,'YYYY-MM'), (coalesce(cs.sales,0)+coalesce(cs.add_amt,0))::bigint,
         jsonb_build_object('case',cs.id,'client',cs.client,'prop',cs.prop,'done',cs.done)
    from cases cs where cs.org=p_org and coalesce(cs.from_order,'')='' and cs.done is not null and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'from', cs.id, to_char(cs.done,'YYYY-MM'), team_order_amt(od.id),
         jsonb_build_object('case',cs.id,'from',cs.from_org,'no',od.no,'prop',cs.prop,'naiyo',coalesce(od.kind,''),'done',cs.done)
    from cases cs join orders od on od.id=cs.from_order
    where cs.org=p_org and coalesce(cs.from_order,'')<>'' and cs.done is not null and od.st<>'取り消し' and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'to', od.id, to_char(rc.done,'YYYY-MM'), team_order_amt(od.id),
         jsonb_build_object('to',od.to_org,'no',od.no,'prop',mine.prop,'naiyo',coalesce(od.kind,''),'done',rc.done)
    from orders od join cases mine on mine.id=od.case_id join cases rc on rc.from_order=od.id
    where od.org=p_org and coalesce(od.to_org,'')<>'' and od.st<>'取り消し' and rc.done is not null and (mine.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org)
  union all
  select 'vendor', pr.id, to_char(cs.done,'YYYY-MM'), coalesce(pr.amt,0)::bigint,
         jsonb_build_object('who',pr.who,'no',coalesce(od.no,''),'prop',cs.prop,'kind',pr.kind,'done',cs.done,'nt',not coalesce(od.taxable,v.taxable,true))
    from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
      left join lateral (select v2.pay_by, v2.taxable from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on true
    where cs.org=p_org and cs.done is not null and (cs.created_at at time zone 'Asia/Tokyo')::date>=vendor_from(p_org) and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
      and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='' and coalesce(v.pay_by,'')='' $$;
-- その月の精算書に載せる行。まだ数えていない分＝完工にした月（その月を締めてあれば、次の締めていない月に「前の月の分」late）。
-- 数えたあとで金額が変わった分＝差額だけを、次の締めていない月に（締めたあとの直し adj）。ほかのチームの精算でもう数えた分は載せない
create or replace function team_settle_rows(p_org text, p_month text) returns table(kind text, ref text, amt bigint, info jsonb)
language sql stable security definer set search_path = public as $$
  select i.kind, i.ref, (i.amt-coalesce(m.amt,0))::bigint,
         i.info || jsonb_build_object('ref',i.ref,'amt',i.amt-coalesce(m.amt,0)) ||
           case when m.n is not null then jsonb_build_object('adj',true,'was',m.last) when i.nat<p_month then jsonb_build_object('late',true) else '{}'::jsonb end
  from team_settle_items(p_org) i
    left join lateral (select sum(k.amt) amt, max(k.month) last, count(*) n from team_settle_marks k where k.org=p_org and k.kind=i.kind and k.ref=i.ref having count(*)>0) m on true
  where i.nat<=p_month
    and (m.n is not null or not exists(select 1 from team_settle_marks k2 where k2.org<>p_org and k2.kind=i.kind and k2.ref=i.ref))
    and (m.n is null or i.amt<>m.amt)
    and settle_month(p_org, greatest(i.nat, coalesce(m.last,i.nat)))=p_month $$;
revoke execute on function settle_month(text,text), team_settle_items(text), team_settle_rows(text,text) from public, anon, authenticated;

create or replace function team_settle(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o orgs%rowtype; a jsonb; b jsonb; c jsonb; d jsonb; e jsonb; r jsonb; m jsonb;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; s6 bigint; s5nt bigint; tot bigint; tax bigint;
  vf date := vendor_from(p_org);
begin
  if not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into o from orgs where id=p_org; if not found then raise exception 'そのチームは無い'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception '月の形が違う'; end if;
  select coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='own'),'[]'), coalesce(sum(x.amt) filter (where x.kind='own'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='from' and x.info->>'from'='hq'),'[]'), coalesce(sum(x.amt) filter (where x.kind='from' and x.info->>'from'='hq'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.ref) filter (where x.kind='from' and x.info->>'from'<>'hq'),'[]'), coalesce(sum(x.amt) filter (where x.kind='from' and x.info->>'from'<>'hq'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.info->>'no') filter (where x.kind='to'),'[]'), coalesce(sum(x.amt) filter (where x.kind='to'),0),
         coalesce(jsonb_agg(x.info order by x.info->>'done', x.info->>'no', x.info->>'who') filter (where x.kind='vendor'),'[]'), coalesce(sum(x.amt) filter (where x.kind='vendor'),0),
         coalesce(sum(x.amt) filter (where x.kind='vendor' and coalesce((x.info->>'nt')::boolean,false)),0)
    into a, s1, b, s2, c, s3, d, s4, e, s5, s5nt from team_settle_rows(p_org,p_month) x;
  -- 参考：チームが払う業者への発注（差し引きには入れない）
  select coalesce(jsonb_agg(jsonb_build_object('who',x.who,'no',x.no,'prop',x.prop,'kind',x.kind,'done',x.done,'amt',x.amt) order by x.done,x.no,x.who),'[]')
    into r from (select pr.who,coalesce(od.no,'') no,cs.prop,pr.kind,cs.done,coalesce(pr.amt,0)::bigint amt
      from procs pr join cases cs on cs.id=pr.case_id left join orders od on od.id=pr.order_id and coalesce(pr.order_id,'')<>''
        join lateral (select v2.pay_by from vendors v2 where v2.id=pr.vendor_id or (coalesce(pr.vendor_id,'')='' and v2.name=pr.who) limit 1) v on coalesce(v.pay_by,'')<>''
      where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and coalesce(pr.who,'')<>'' and coalesce(pr.amt,0)<>0
        and coalesce(od.st,'')<>'下書き' and coalesce(od.to_org,'')='') x;
  -- 参考：注文済みの材料・経費（だれが払ったかは台帳に無いので、差し引きには入れない）
  select jsonb_build_object('n',count(*),'amt',coalesce(sum(floor(coalesce(mt.qty,0)*coalesce(mt.price,0)+0.5)),0)::bigint) into m
    from mats mt join cases cs on cs.id=mt.case_id where cs.org=p_org and to_char(cs.done,'YYYY-MM')=p_month and (cs.created_at at time zone 'Asia/Tokyo')::date>=vf and mt.bought_date is not null;
  s6 := round(s1*coalesce(o.rate,0)/100.0);
  tot := s1+s2+s3-s4-s5-s6;
  -- 消費税（10%）：①〜⑥は税抜。本部が免税の業者（インボイス登録の無い職人）に払った分 s5nt には、消費税を付けて払っていないので掛けない
  tax := round((tot+s5nt)*0.1);
  return jsonb_build_object('org',p_org,'month',p_month,'rate',coalesce(o.rate,0),
    'own',a,'from_hq',b,'from_team',c,'to_team',d,'vendor',e,'team_paid',r,'mats',m,
    's1',s1,'s2',s2,'s3',s3,'s4',s4,'s5',s5,'s6',s6,'total',tot,'s5nt',s5nt,'tax',tax,'pay',tot+tax);
end $$;
create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then
    if exists(select 1 from team_settles where org=p_org and month=p_month and paid_date is not null) then raise exception '振込済みの印を先に取り消してください'; end if;
    if exists(select 1 from team_settles where org=p_org and month>p_month) then raise exception 'あとの月を締めてあります。あとの月の締めを先に取り消してください'; end if;
    delete from team_settle_marks where org=p_org and month=p_month;
    delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settle_marks(org,month,kind,ref,amt) select p_org,p_month,x.kind,x.ref,x.amt from team_settle_rows(p_org,p_month) x on conflict do nothing;
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;
create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'paid_date',t.paid_date,'paid_by',coalesce(t.paid_by,''),'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;
drop policy if exists sel_team_settles on team_settles; create policy sel_team_settles on team_settles for select using (sees_all() or (my_role() in ('staff','viewer') and org=my_org()));

-- ---------- 5) 「チームが払う」業者の請求書・支払明細書は、そのチームの分にする ----------
create or replace function invoice_payby() returns trigger language plpgsql security definer set search_path = public as $$
declare pb text;
begin
  select coalesce(v.pay_by,'') into pb from vendors v where v.name=new.who order by v.active desc nulls last limit 1;
  if coalesce(pb,'')<>'' and exists(select 1 from orgs where id=pb) then new.org := pb; end if;
  return new;
end $$;
drop trigger if exists invoice_payby on invoices;
create trigger invoice_payby before insert on invoices for each row execute function invoice_payby();
revoke execute on function invoice_payby() from public, anon, authenticated;

-- ---------- 6) チームの人が読む：自分のチームの完了報告が、請求済みか・支払済みか（請求書そのものは本部の分なので読めない） ----------
create or replace function team_pay_state(p_org text) returns jsonb language sql stable security definer set search_path = public as $$
  select case when not coalesce(sees_all() or (my_role() in ('staff','viewer') and my_org()=p_org),false) then '{}'::jsonb else coalesce((
    select jsonb_object_agg(r.id, jsonb_build_object('id',i.id,'kind',i.kind,'st',i.st,'month',i.month,'paid',i.paid_date))
    from reports r join invoices i on i.id=r.invoice_id where r.org=p_org and coalesce(r.invoice_id,'')<>'' and i.st<>'取り消し'),'{}'::jsonb) end $$;
revoke execute on function team_pay_state(text) from public, anon;
grant execute on function team_pay_state(text) to authenticated;

-- ---------- 7) 写真・ファイルの保存領域：チームの人は、自分のチームの案件・顧客の分だけ ----------
--  置き場所の形：staff/<案件の番号>/…、staff/client/<顧客の番号>/…、<業者のリンク>/…（業者が上げた写真。写真台帳 photos に載っている）
create or replace function storage_mine(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select case
    when split_part(p_name,'/',1)='staff' and split_part(p_name,'/',2)='client'
      then exists(select 1 from clients c where c.id=split_part(p_name,'/',3) and c.org=my_org()) or not exists(select 1 from clients c where c.id=split_part(p_name,'/',3))
    when split_part(p_name,'/',1)='staff'
      then exists(select 1 from cases c where c.id=split_part(p_name,'/',2) and c.org=my_org()) or not exists(select 1 from cases c where c.id=split_part(p_name,'/',2))
    else exists(select 1 from photos p where p.path=p_name and p.org=my_org()) end $$;
revoke execute on function storage_mine(text) from public, anon;
grant execute on function storage_mine(text) to authenticated;
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    drop policy if exists reports_staff_select on storage.objects;
    create policy reports_staff_select on storage.objects for select to authenticated
      using (bucket_id='reports' and (public.sees_all() or (public.my_role() in ('staff','viewer') and public.storage_mine(name))));
    drop policy if exists reports_staff_delete on storage.objects;
    create policy reports_staff_delete on storage.objects for delete to authenticated
      using (bucket_id='reports' and (public.is_hq() or (public.my_role()='staff' and public.storage_mine(name))));
  end if;
end $$;
-- 2026-12-24 支払予定日が土日のときの決まり（設定の事業者情報 co.payHol：空＝そのまま／prev＝前の平日／next＝次の平日）を、業者ページにも渡す（足すだけ）
create or replace function my_pay_rule(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hol',coalesce((select s.value->>'payHol' from settings s where s.org='hq' and s.key='co'),''))
  from vendors v where v.token=p_token and v.active $$;
revoke execute on function my_pay_rule(text) from public;
grant execute on function my_pay_rule(text) to anon, authenticated;

-- 2026-12-24 案件の番号を、会社全体で1つの並びにする（足すだけ）。
-- 今までは画面が「今見えている案件の一番大きい番号＋1」で決めていたので、チームが違うと同じ番号（案件No AW-○○）になることがあった。
-- p_n 個まとめて取り、最後の番号を返す（取った番号は 返り値−p_n+1 〜 返り値）。今ある案件の一番大きい番号より必ず先に進む（古い画面で立てた案件があっても重ならない）
create or replace function next_case_no(p_n int default 1) returns bigint
language plpgsql security definer set search_path = public as $$
declare base bigint; v bigint; n int := greatest(1,least(coalesce(p_n,1),200));
begin
  if my_role() not in ('hq','staff') then raise exception '台帳を書ける人だけが番号を取れる'; end if;
  select coalesce(max((substring(id from '^[CRN]([0-9]{1,9})'))::bigint),0) into base from cases where id ~ '^[CRN][0-9]';
  insert into counters(org,name,value) values ('hq','case',base+n)
    on conflict (org,name) do update set value = greatest(counters.value,base)+n
    returning value into v;
  return v;
end $$;
revoke execute on function next_case_no(int) from public, anon;
grant execute on function next_case_no(int) to authenticated;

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
