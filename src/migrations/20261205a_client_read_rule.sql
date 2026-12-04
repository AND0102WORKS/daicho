-- 依頼元ごとの発注書の読み方（読む列と指示メモ）。足すだけ
alter table clients add column if not exists read_rule jsonb;
