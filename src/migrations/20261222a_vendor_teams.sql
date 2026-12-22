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
-- 職人の休み（days_off。会社で1つ＝本部の行）：チームの人は、自分のチームで使える業者の分だけ読める・入れられる。よそのチームの職人の休みは読めない
create or replace function vendor_mine(p_who text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from vendors where name=p_who and (teams='*' or my_org()=any(string_to_array(teams,',')))) $$;
revoke execute on function vendor_mine(text) from public, anon;
grant execute on function vendor_mine(text) to authenticated;
drop policy if exists sel_days_off on days_off; create policy sel_days_off on days_off for select using (my_role()='hq' or org=my_org() or (my_role() in ('staff','viewer') and org='hq' and vendor_mine(who)));
drop policy if exists ins_days_off on days_off; create policy ins_days_off on days_off for insert with check (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_mine(who)))));
drop policy if exists upd_days_off on days_off; create policy upd_days_off on days_off for update using (my_role()='hq' or (my_role()='staff' and (org=my_org() or (org='hq' and vendor_mine(who)))));
-- いまある業者の最初の状態（2026-12-22 北村さん）：経費の業者は全チーム、ほかは A チームだけ。まだ何も付いていない行だけに入れる
update vendors set teams=case when type='経費' then '*' else 'fc_a' end where teams='' and exists(select 1 from orgs where id='fc_a');
