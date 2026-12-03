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
