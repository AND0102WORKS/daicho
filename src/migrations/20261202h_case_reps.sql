-- 案件：営業担当（室内確認・立会を行った人）と、施工管理（業者手配を行った人）。名前で持つ（一覧は settings の reps）
alter table cases add column if not exists sales_rep text default '';
alter table cases add column if not exists site_mgr text default '';
