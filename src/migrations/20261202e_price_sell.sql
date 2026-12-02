-- 単価表：販売単価（顧客へ）の列を足す。price は下代（業者への発注単価）のまま
alter table prices add column if not exists sell int default 0;
