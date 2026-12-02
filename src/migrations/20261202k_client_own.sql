-- 顧客：自社（社内の仕事）の印。月次の「担当ごと」の件数・売上に数えない
alter table clients add column if not exists own boolean not null default false;
