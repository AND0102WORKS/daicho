-- 明細：実行予算の単価（見積のときに決めた原価）。空なら price（実際原価）と同じ
alter table lines add column if not exists budget int;
