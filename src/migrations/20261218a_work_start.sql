-- 施工の開始日（工事に入る予定の日）。新しい案件の窓・案件ページで入れる。足すだけ
alter table cases add column if not exists work_start date;
