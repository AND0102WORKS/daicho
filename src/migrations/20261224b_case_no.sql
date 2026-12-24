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
