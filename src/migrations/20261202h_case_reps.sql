-- 案件：営業担当（室内確認・立会を行った人）と、施工管理（業者手配を行った人）。名前で持つ（選べる名前は、利用者の名前＝staff_names）
alter table cases add column if not exists sales_rep text default '';
alter table cases add column if not exists site_mgr text default '';
-- 発注書ページ：この現場の担当（営業担当・施工管理）の名前。order_view の返す形は変えずに、別の関数で足す
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,'')) from orders o join cases c on c.id=o.case_id where o.token=p_token $$;
revoke execute on function order_staff(text) from public;
grant execute on function order_staff(text) to anon, authenticated;
-- 営業担当・施工管理に選べる名前＝利用者の名前（停止の人は除く）。まだログインしていない登録済みの人も入れる
create or replace function staff_names() returns jsonb language sql stable security definer set search_path = public as $$
  select case when my_role() not in ('hq','staff','viewer') then '[]'::jsonb else coalesce((select jsonb_agg(n order by n) from (
      select distinct trim(x.name) n from (
        select p.name, p.org, p.role from profiles p
        union all select r.name, r.org, r.role from role_presets r where not exists (select 1 from profiles p where lower(p.email)=lower(r.email))) x
      where trim(coalesce(x.name,''))<>'' and x.role in ('hq','staff','viewer') and (my_role()='hq' or x.org=my_org())) q),'[]'::jsonb) end $$;
revoke execute on function staff_names() from public, anon;
grant execute on function staff_names() to authenticated;
-- 案件：事故・苦情の記録（[{d,k,t,by}]）。月次の「担当ごと」で件数を数える
alter table cases add column if not exists troubles jsonb default '[]'::jsonb;
