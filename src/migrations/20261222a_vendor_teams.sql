-- 2026-12-22 協力業者を、本部が付けたチームにだけ見せる（足すだけ）
--  vendors.teams：この業者を使えるチーム（orgs.id をカンマ区切り。例：fc_a,fc_b）。'*'＝全チーム。空＝本部だけに見える
--  12/2 の決まり（全チーム共通で、本部が止める業者だけ止める）から変えた（2026-12-22 北村さん）
alter table vendors add column if not exists teams text not null default '';
-- 自分のチームの工程・発注・明細に、もう入っている業者か。チームを外しても、これまでの記録の税・支払の表示が崩れないように読めるままにする
create or replace function vendor_used_by_me(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from procs where vendor_id=p_id and org=my_org()) or exists(select 1 from orders where vendor_id=p_id and org=my_org())
      or exists(select 1 from lines where vendor_id=p_id and org=my_org()) $$;
-- 単価表の業者の名前が、自分に見える業者か（空＝業者を決めていない単価、名簿に無い名前は見える）
create or replace function vendor_name_ok(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_who,'')='' or my_org()='hq'
      or not exists(select 1 from vendors where name=p_who)
      or exists(select 1 from vendors where name=p_who and (teams='*' or my_org()=any(string_to_array(teams,',')) or vendor_used_by_me(id))) $$;
revoke execute on function vendor_used_by_me(text), vendor_name_ok(text) from public, anon;
grant execute on function vendor_used_by_me(text), vendor_name_ok(text) to authenticated;
drop policy if exists sel_vendors on vendors; create policy sel_vendors on vendors for select using (my_role()='hq' or (my_role() in ('staff','viewer')
  and (my_org()='hq' or teams='*' or my_org()=any(string_to_array(teams,',')) or vendor_used_by_me(id))));
drop policy if exists sel_prices on prices; create policy sel_prices on prices for select using (my_role()='hq' or (my_role() in ('staff','viewer') and (org=my_org() or vendor_name_ok(who))));
-- 職人の休み（days_off。会社で1つ＝本部の行）：チームの人は、自分のチームで使える業者の分だけ読める。よそのチームの職人の休みは読めない
create or replace function vendor_mine(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from vendors where name=p_who and (teams='*' or my_org()=any(string_to_array(teams,',')))) $$;
revoke execute on function vendor_mine(text) from public, anon;
grant execute on function vendor_mine(text) to authenticated;
drop policy if exists sel_days_off on days_off; create policy sel_days_off on days_off for select using (my_role()='hq' or org=my_org() or (my_role() in ('staff','viewer') and org='hq' and vendor_mine(who)));
-- 予定を管理するチーム（2026-12-24 北村さん「協力業者1に対してチーム1」）：sched＝予定を管理する、sched_org＝そのチーム（空＝本部）。1人の職人に1つのチームだけ
alter table vendors add column if not exists sched_org text not null default '';
-- 休みを入れる・直すのは、その職人の予定を管理しているチームだけ
create or replace function vendor_sched_mine(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from vendors where name=p_who and sched and sched_org=my_org()) $$;
revoke execute on function vendor_sched_mine(text) from public, anon;
grant execute on function vendor_sched_mine(text) to authenticated;
drop policy if exists ins_days_off on days_off; create policy ins_days_off on days_off for insert with check (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_sched_mine(who)))));
drop policy if exists upd_days_off on days_off; create policy upd_days_off on days_off for update using (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_sched_mine(who)))));
-- チームが、予定を管理する職人を選ぶ・外す（業者の行はチームの人には直せないので、ここだけ関数で書く）。ほかのチームが管理している人は選べない
create or replace function vendor_sched_set(p_org text, p_add text[], p_del text[]) returns void
language plpgsql security definer set search_path = public as $$
declare x text;
begin
  if not coalesce(my_role()='hq' or (my_role()='staff' and my_org() in ('hq',p_org)),false) then raise exception '自分のチームの分だけ選べる'; end if;
  if p_org='hq' or not exists(select 1 from orgs where id=p_org) then raise exception 'そのチームは無い'; end if;
  perform 1 from vendors where id=any(coalesce(p_add,'{}')||coalesce(p_del,'{}')) order by id for update;
  select string_agg(name,'・') into x from vendors where id=any(coalesce(p_add,'{}')) and sched and sched_org<>p_org;
  if x is not null then raise exception '%は、ほかのチームが管理している', x; end if;
  select string_agg(name,'・') into x from vendors where id=any(coalesce(p_add,'{}')) and (active is false or not (teams='*' or p_org=any(string_to_array(teams,','))));
  if x is not null then raise exception '%は、このチームでは使えない', x; end if;
  update vendors set sched=true, sched_org=p_org where id=any(coalesce(p_add,'{}'));
  update vendors set sched=false, sched_org='' where id=any(coalesce(p_del,'{}')) and sched and sched_org=p_org;
end $$;
revoke execute on function vendor_sched_set(text,text[],text[]) from public, anon;
grant execute on function vendor_sched_set(text,text[],text[]) to authenticated;
-- いまある業者の最初の状態（2026-12-22 北村さん）：経費の業者は全チーム、ほかは A チームだけ。まだ何も付いていない行だけに入れる
update vendors set teams=case when type='経費' then '*' else 'fc_a' end where teams='' and exists(select 1 from orgs where id='fc_a');
-- いま「予定を管理する」印のある人は、A チームの管理で始める（2026-12-24 北村さん）
update vendors set sched_org='fc_a' where sched and sched_org='' and (teams='*' or 'fc_a'=any(string_to_array(teams,','))) and exists(select 1 from orgs where id='fc_a');
