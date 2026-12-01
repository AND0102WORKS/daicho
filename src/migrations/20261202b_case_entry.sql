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
