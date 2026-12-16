-- 2026-12-16 守りの見直し（src/schema.sql の末尾と同じ）
--  ① 利用を止めた人（役割 none など）には所属を返さない。所属が同じでも読めないように（データは変えない）
create or replace function public.my_org() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select org from public.profiles where id = auth.uid() and role in ('hq','staff','viewer')), '') $$;
--  ② 業者ページは写真の保存領域を直接は見ない・消さない（自分の写真を見る・外すは Edge Function case-photos を通す）。上げる（足す）だけはそのまま
--     先に case-photos（外す {del} を足した版）と業者ページ（docs/me.html）を本番に入れてから適用する
drop policy if exists reports_vendor_select on storage.objects;
drop policy if exists reports_vendor_delete on storage.objects;
