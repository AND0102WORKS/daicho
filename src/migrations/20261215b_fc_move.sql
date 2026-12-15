-- 2026-12-15 顧客ごとにチームを決める：顧客と、その顧客の案件・案件につながる記録（工程・明細・発注・完了報告・写真・ファイル・アフター対応・材料）・
--  顧客への請求書・入金の記録を、まとめて別のチームへ移す。本部の管理者だけ。p_dry=true は件数を数えるだけで何も変えない。足すだけ（関数を足す）
--  移す順：顧客 → 案件（案件の client_id は「同じチームの同じ名前の顧客」で付くので、顧客を先に移す）→ 案件につながる表
create or replace function org_case_tables() returns setof text language sql stable security definer set search_path = public as $$
  select c.table_name::text from information_schema.columns c
    join information_schema.columns k on k.table_schema=c.table_schema and k.table_name=c.table_name and k.column_name='case_id'
    join information_schema.tables tt on tt.table_schema=c.table_schema and tt.table_name=c.table_name and tt.table_type='BASE TABLE'
  where c.table_schema=current_schema() and c.column_name='org' and c.table_name<>'cases' order by 1 $$;
revoke execute on function org_case_tables() from public, anon;

create or replace function move_cases_org(p_ids text[], p_org text, p_dry boolean) returns int
language plpgsql security definer set search_path = public as $$
declare t text; n int; tot int := 0;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  for t in select * from org_case_tables() loop
    execute format('select count(*) from %I where case_id = any($1) and org<>$2', t) into n using p_ids, p_org;
    tot := tot + n;
    if not p_dry and n>0 then execute format('update %I set org=$2 where case_id = any($1) and org<>$2', t) using p_ids, p_org; end if;
  end loop;
  if not p_dry then update cases set org=p_org where id = any(p_ids) and org<>p_org; end if;
  return tot;
end $$;
revoke execute on function move_cases_org(text[],text,boolean) from public, anon;

-- 顧客1件を移す
create or replace function move_client_org(p_client text, p_org text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cl clients%rowtype; ids text[]; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  select * into cl from clients where id=p_client; if not found then raise exception 'その顧客は無い'; end if;
  if not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  if cl.org=p_org then return jsonb_build_object('cases',0,'live',0,'rows',0,'bills',0,'recv',0); end if;
  if exists(select 1 from clients where org=p_org and name=cl.name) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=cl.org and (client_id=cl.id or (coalesce(client_id,'')='' and client=cl.name));
  select count(*) into nb from bills where org=cl.org and (client_id=cl.id or client=cl.name);
  select count(*) into nr from receipts where org=cl.org and (client_id=cl.id or client=cl.name);
  if not p_dry then update clients set org=p_org where id=cl.id; end if;
  rows := move_cases_org(ids, p_org, p_dry);
  if not p_dry then
    update bills set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name);
    update receipts r set org=p_org where org=cl.org and (client_id=cl.id or client=cl.name)
      and not exists(select 1 from receipts x where x.org=p_org and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_client_org(text,text,boolean) from public, anon;
grant execute on function move_client_org(text,text,boolean) to authenticated;

-- ある所属（ふつうは本部）に入っている顧客と案件を、全部まとめて別のチームへ移す（登録の無い顧客名の案件も）
create or replace function move_org_all(p_from text, p_to text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids text[]; nc int; nb int; nr int; rows int;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが移せる'; end if;
  if p_from=p_to then raise exception '同じところへは移せない'; end if;
  if not exists(select 1 from orgs where id=p_to) then raise exception 'そのチームは無い'; end if;
  if exists(select 1 from clients a join clients b on b.name=a.name and b.org=p_to where a.org=p_from) then raise exception '移す先のチームに、同じ名前の顧客がいる'; end if;
  select coalesce(array_agg(id),'{}') into ids from cases where org=p_from;
  select count(*) into nc from clients where org=p_from;
  select count(*) into nb from bills where org=p_from;
  select count(*) into nr from receipts where org=p_from;
  if not p_dry then update clients set org=p_to where org=p_from; end if;
  rows := move_cases_org(ids, p_to, p_dry);
  if not p_dry then
    update bills set org=p_to where org=p_from;
    update receipts r set org=p_to where org=p_from and not exists(select 1 from receipts x where x.org=p_to and x.client=r.client and x.month=r.month);
  end if;
  return jsonb_build_object('clients',nc,'cases',coalesce(array_length(ids,1),0),'live',(select count(*) from cases where id=any(ids) and live),'rows',rows,'bills',nb,'recv',nr);
end $$;
revoke execute on function move_org_all(text,text,boolean) from public, anon;
grant execute on function move_org_all(text,text,boolean) to authenticated;
