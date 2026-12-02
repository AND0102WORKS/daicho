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
