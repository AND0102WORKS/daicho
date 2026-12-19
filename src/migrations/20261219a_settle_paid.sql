-- 2026-12-19 精算書に「振込済み」の印（足すだけ）
--  ・締めた月にだけ付けられる（金額が動かないように）。印がある間は、締めを取り消せない
--  ・本部の管理者だけが付ける・外す。チームの人は見るだけ
alter table team_settles add column if not exists paid_date date;
alter table team_settles add column if not exists paid_by text default '';

create or replace function team_settle_paid(p_org text, p_month text, p_date date) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが付けられる'; end if;
  update team_settles set paid_date=p_date, paid_by=case when p_date is null then '' else coalesce((select name from profiles where id=auth.uid()),'') end
    where org=p_org and month=p_month;
  if not found then raise exception '先にこの月を締めてください'; end if;
  return true;
end $$;
revoke execute on function team_settle_paid(text,text,date) from public, anon;
grant execute on function team_settle_paid(text,text,date) to authenticated;

create or replace function team_settle_close(p_org text, p_month text, p_open boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j jsonb;
begin
  if my_role()<>'hq' then raise exception '本部の管理者だけが締められる'; end if;
  if p_open then
    if exists(select 1 from team_settles where org=p_org and month=p_month and paid_date is not null) then raise exception '振込済みの印を先に取り消してください'; end if;
    delete from team_settles where org=p_org and month=p_month; return null; end if;
  select data into j from team_settles where org=p_org and month=p_month; if found then return j; end if;
  j := team_settle(p_org,p_month);
  insert into team_settles(org,month,data,closed_by) values (p_org,p_month,j,coalesce((select name from profiles where id=auth.uid()),''));
  return j;
end $$;

create or replace function team_settle_view(p_org text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t team_settles%rowtype;
begin
  if not (my_role()='hq' or (my_role() in ('staff','viewer') and my_org()=p_org)) then raise exception '自分のチームの精算書だけ見られる'; end if;
  select * into t from team_settles where org=p_org and month=p_month;
  if found then return jsonb_build_object('closed',true,'closed_by',t.closed_by,'closed_at',t.closed_at,'paid_date',t.paid_date,'paid_by',coalesce(t.paid_by,''),'data',t.data); end if;
  return jsonb_build_object('closed',false,'data',team_settle(p_org,p_month));
end $$;
