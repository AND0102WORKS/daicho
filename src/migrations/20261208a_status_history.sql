-- 案件のステータス：最後に変えた人・日時・自動で変わった理由を案件に持つ。履歴（audit に残っている分）をスタッフも読めるようにする。足すだけ
alter table cases add column if not exists st_at timestamptz;          -- ステータスを最後に変えた日時（データベースが入れる）
alter table cases add column if not exists st_by text default '';      -- ステータスを最後に変えた人の名前（データベースが入れる）
alter table cases add column if not exists st_why text default '';     -- 自動で変わったときの理由（画面が入れる。手で変えたときは空）
create or replace function case_st_stamp() returns trigger language plpgsql security definer set search_path=public as $$
declare nm text;
begin
  if tg_op='INSERT' or new.st is distinct from old.st then
    select coalesce(nullif(trim(name),''),'') into nm from profiles where id=auth.uid();
    new.st_at := now(); new.st_by := coalesce(nm,'');
    if tg_op='UPDATE' and new.st_why is not distinct from old.st_why then new.st_why := ''; end if;   -- 理由が付いていなければ「手で」
    new.st_why := coalesce(new.st_why,'');
  else
    new.st_at := old.st_at; new.st_by := old.st_by; new.st_why := old.st_why;   -- ステータスが変わらないときは、前のまま（画面の古い値で上書きしない）
  end if;
  return new;
end $$;
drop trigger if exists st_stamp_cases on cases;
create trigger st_stamp_cases before insert or update on cases for each row execute function case_st_stamp();
revoke execute on function case_st_stamp() from public, anon, authenticated;
-- 1件の案件のステータスの履歴（新しい順）。案件を立てたときと、ステータスが変わったときだけ。名前は利用者の名前
create or replace function case_st_log(p_case text) returns jsonb language sql stable security definer set search_path=public as $$
  select case when my_role() not in ('hq','staff','viewer') or not exists (select 1 from cases c where c.id=p_case and (my_role()='hq' or c.org=my_org())) then '[]'::jsonb
  else coalesce((select jsonb_agg(jsonb_build_object('at',a.at,'who',coalesce(nullif(trim(p.name),''),''),'from',coalesce(a.before->>'st',''),'to',coalesce(a.after->>'st',''),
      'why',coalesce(a.after->>'st_why',''),'new',a.op='INSERT') order by a.at desc, a.id desc)
    from audit a left join profiles p on p.id=a.uid
    where a.tbl='cases' and a.row_id=p_case and (a.op='INSERT' or (a.op='UPDATE' and a.before->>'st' is distinct from a.after->>'st'))),'[]'::jsonb) end $$;
revoke execute on function case_st_log(text) from public, anon;
grant execute on function case_st_log(text) to authenticated;
-- 今までの案件に、最後に変えた人・日時を、履歴から入れる（履歴が無い案件は空のまま）。番号を入れるだけなので、変更履歴には残さない
alter table cases disable trigger audit_cases; alter table cases disable trigger st_stamp_cases; alter table cases disable trigger touch_cases;
update cases c set st_at=x.at, st_by=x.nm from (
  select distinct on (a.row_id) a.row_id, a.at, coalesce(nullif(trim(p.name),''),'') nm from audit a left join profiles p on p.id=a.uid
  where a.tbl='cases' and (a.op='INSERT' or (a.op='UPDATE' and a.before->>'st' is distinct from a.after->>'st')) order by a.row_id, a.at desc, a.id desc) x
where x.row_id=c.id and c.st_at is null;
alter table cases enable trigger audit_cases; alter table cases enable trigger st_stamp_cases; alter table cases enable trigger touch_cases;
