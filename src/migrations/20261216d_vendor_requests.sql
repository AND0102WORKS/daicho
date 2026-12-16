-- 2026-12-16 業者の追加の申請（足すだけ）。協力業者の登録は本部の管理者が持つ。ほかの人は申請を出し、管理者が確かめて承認すると業者の名簿に入る
--  vendors.pay_by：''＝本部が払う（いつもの）／チームの id＝そのチームが払う（チーム専属の職人。本部の支払・精算の業者代に入れない）
alter table vendors add column if not exists pay_by text not null default '';
create table if not exists vendor_requests (
  id text primary key default ('VR'||substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  org text not null default 'hq' references orgs(id),
  name text not null,
  kind text default '',
  contact text default '',
  phone text default '',
  email text default '',
  note text default '',            -- 申請した人から本部へのひとこと
  by_name text default '',
  by_id uuid default auth.uid(),
  st text not null default '申請中',   -- 申請中／承認／差し戻し
  reply text default '',           -- 差し戻しの理由
  vendor_id text default '',       -- 承認して作った業者
  decided_by text default '',
  decided_at timestamptz,
  created_at timestamptz default now()
);
alter table vendor_requests enable row level security;
drop policy if exists sel_vendor_requests on vendor_requests; create policy sel_vendor_requests on vendor_requests for select using (my_role()='hq' or (my_role() in ('staff','viewer') and org=my_org()));
drop policy if exists ins_vendor_requests on vendor_requests; create policy ins_vendor_requests on vendor_requests for insert with check (my_role()='hq' or (my_role()='staff' and org=my_org() and st='申請中' and coalesce(vendor_id,'')=''));
drop policy if exists upd_vendor_requests on vendor_requests; create policy upd_vendor_requests on vendor_requests for update using (my_role()='hq');
drop policy if exists del_vendor_requests on vendor_requests; create policy del_vendor_requests on vendor_requests for delete using (my_role()='hq' or (my_role()='staff' and org=my_org() and st<>'承認'));
revoke all on vendor_requests from anon, public;
grant select, insert, update, delete on vendor_requests to authenticated;
