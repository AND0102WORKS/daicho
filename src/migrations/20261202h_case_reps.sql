-- 案件：営業担当（室内確認・立会を行った人）と、施工管理（業者手配を行った人）。名前で持つ（一覧は settings の reps）
alter table cases add column if not exists sales_rep text default '';
alter table cases add column if not exists site_mgr text default '';
-- 発注書ページ：この現場の担当（営業担当・施工管理）の名前。order_view の返す形は変えずに、別の関数で足す
create or replace function order_staff(p_token text) returns jsonb
language sql security definer stable set search_path=public as $$
  select jsonb_build_object('rep',coalesce(c.sales_rep,''),'mgr',coalesce(c.site_mgr,'')) from orders o join cases c on c.id=o.case_id where o.token=p_token $$;
revoke execute on function order_staff(text) from public;
grant execute on function order_staff(text) to anon, authenticated;
