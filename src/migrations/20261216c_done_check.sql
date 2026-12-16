-- 完工にするときの確認（項目ごとにチェックした日・申し送りのメモ）。足すだけ
alter table cases add column if not exists done_check jsonb default '{}'::jsonb;
